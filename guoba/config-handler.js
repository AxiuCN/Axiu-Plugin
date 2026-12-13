/**
 * 锅巴配置读写（UI ↔ YAML）
 *
 * 与 `guoba/index.js`（只做聚合：pluginInfo + schemas）分开，
 * 写入口径见 docs/配置.md：模板渲染 → 写前逐键校验 → 原子替换；群规则保持文件原形态。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'url'
import YAML from 'yaml'
import gsCfg from '../model/gsCfg.js'
import {
  readConfigWithStatus,
  readField,
  resolveConfigPath,
  validateRendered,
  writeConfigAtomic,
  yamlValue
} from '../components/config.js'
import {
  groupShapeOf,
  groupsFromPanel,
  groupsToPanel,
  resolveGroupConfigPath
} from '../components/groupConfig.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const PLUGIN_DIR = path.join(__dirname, '..')

/**
 * 配置路径：主配置 / 群配置走 `components/` 的解析函数（与插件侧读的是同一份，
 * 且回归套件能用 `AXIU_CONFIG_DIR` 重定向）。
 * 模板 `defSet/config.yaml` 是只读输入，路径固定。
 */
const configDir = () => process.env.AXIU_CONFIG_DIR || path.join(PLUGIN_DIR, 'config')
const CONFIG_PATH = () => resolveConfigPath()
const GROUP_CONFIG_PATH = () => resolveGroupConfigPath(PLUGIN_DIR)
const DEFSET_CONFIG_PATH = path.join(PLUGIN_DIR, 'defSet', 'config.yaml')

/** guoba field → defSet 模板变量名 */
const TEMPLATE_VARS = {
  'api.type': 'api_type',
  'api.api': 'api_api',
  'api.resapi': 'api_resapi',
  'api.key': 'api_key',
  'api.query': 'api_query',
  'api.resquery': 'api_resquery',
  'api.startApi': 'api_startApi',
  'api.Port': 'api_Port',
  'api.bindHost': 'api_bindHost',
  'api.Address': 'api_Address',
  'api.verifyAddr': 'api_verifyAddr',
  'api.GtestType': 'api_GtestType',
  'api.qrLogin_enabled': 'api_qrLogin_enabled',
  'signin.enable': 'signin_enable',
  'signin.schedule': 'signin_schedule',
  'signin.games.gs': 'signin_game_gs',
  'signin.games.sr': 'signin_game_sr',
  'signin.games.zzz': 'signin_game_zzz',
  'signin.bbs.enable': 'signin_bbs_enable',
  'signin.bbs.gids': 'signin_bbs_gids',
  'signin.bbs.read': 'signin_bbs_read',
  'signin.bbs.like': 'signin_bbs_like',
  'signin.bbs.cancelLike': 'signin_bbs_cancelLike',
  'signin.bbs.share': 'signin_bbs_share',
  'signin.bbs.readNum': 'signin_bbs_readNum',
  'signin.bbs.likeNum': 'signin_bbs_likeNum',
  'signin.cloud.genshin': 'signin_cloud_genshin',
  'signin.cloud.zzz': 'signin_cloud_zzz',
  'signin.notifyGroup': 'signin_notifyGroup',
  'signin.reportGroups': 'signin_reportGroups',
  'signin.randomDelayMin': 'signin_randomDelayMin',
  'signin.resumeMissed': 'signin_resumeMissed',
  'signin.captchaRetries': 'signin_captchaRetries',
  'signin.pace': 'signin_pace',
  'srChallenge.enabled': 'srChallenge_enabled',
  'srChallengeRank.enabled': 'srChallengeRank_enabled',
  'srChallengeRank.rankNumber': 'srChallengeRank_rankNumber',
  'gsAbyss.enabled': 'gsAbyss_enabled',
  'gsAbyssRank.enabled': 'gsAbyssRank_enabled',
  'gsAbyssRank.rankNumber': 'gsAbyssRank_rankNumber',
  'proxySpeak.enabled': 'proxySpeak_enabled',
  'rankRefresh.enabled': 'rankRefresh_enabled',
  'rankRefresh.schedule': 'rankRefresh_schedule',
  'rankRefresh.notifyMaster': 'rankRefresh_notifyMaster'
}

// ==================== 工具函数 ====================
/**
 * 面板上的 cron：锅巴 EasyCron 只认 5~6 段（秒 分 时 日 月 周）
 *
 * 我们的模板里 rankRefresh 默认是 7 段（最后一位是年份，Quartz 写法），
 * 直接塞给 EasyCron 会标红；这里把年份位去掉，语义不变（每年都跑）。
 * @param {*} cron
 * @returns {string}
 */
function toCronForPanel (cron) {
  const raw = Array.isArray(cron) ? cron[0] : cron
  const text = String(raw ?? '').trim().replace(/\s+/g, ' ')
  if (!text) return ''
  const segments = text.split(' ')
  return segments.length === 7 ? segments.slice(0, 6).join(' ') : text
}

/**
 * 保存回配置的 cron
 *
 * 顺手把多余空格压成一个、7 段压成 6 段——7 段是 node-schedule 的已知坑
 * （`nextInvocation` 为空、断点补跑永远判「没到点」），别让它再从面板写回文件。
 * @param {*} cron
 * @returns {string}
 */
function normalizeCron (cron) {
  const text = String(cron ?? '').trim().replace(/\s+/g, ' ')
  if (!text) return ''
  const segments = text.split(' ')
  return segments.length === 7 ? segments.slice(0, 6).join(' ') : text
}

/**
 * 逗号串 / 数组 → 数字数组
 *
 * 面板上「版块」「报告群」是多选组件（值必须是数组），配置文件里仍存逗号串（`"5,2"`），
 * 这里负责两边的转换；非数字项原样保留，别把用户写坏的配置静默吞掉。
 * @param {*} value
 * @returns {(number|string)[]}
 */
function toList (value) {
  const raw = Array.isArray(value) ? value.join(',') : String(value ?? '')
  return raw.split(/[,，\s]+/).map(item => item.trim()).filter(Boolean)
    .map(item => (/^\d+$/.test(item) ? Number(item) : item))
}

function readGroupConfigRaw () {
  const configPath = GROUP_CONFIG_PATH()
  try {
    if (fs.existsSync(configPath)) {
      return YAML.parse(fs.readFileSync(configPath, 'utf8')) || {}
    }
  } catch (err) {
    logger.error('[Axiu-Plugin] 读取群配置失败:', err)
  }
  const examplePath = path.join(configDir(), 'group_config.yaml.example')
  if (fs.existsSync(examplePath)) {
    try { return YAML.parse(fs.readFileSync(examplePath, 'utf8')) || {} } catch {}
  }
  return { groups: [] }
}


/**
 * 按 defSet 模板渲染出运行时配置文本
 *
 * 值一律经 `yamlValue()`：字符串加引号并转义，所以以 `*` 开头的 cron（`*\/30 * * * * ?`）不会被
 * YAML 当别名语法，含 `#` / `:` / 引号 / 换行的值也写不坏。**禁止**在这里裸拼字符串。
 */
function renderTemplate (template, values) {
  let out = template
  for (const [field, varName] of Object.entries(TEMPLATE_VARS)) {
    /* 函数替换：值里的 $& / $1 / $$ 不会被 String.replace 当特殊语法展开 */
    out = out.replace(new RegExp(`\\$\\{${varName}\\}`, 'g'), () => yamlValue(values[field]))
  }
  return out
}

export function getConfigData () {
        /* 读**文件当前内容**（只有读不出来时才退回参考默认值），不读模块加载那一刻的快照 */
        const read = readConfigWithStatus()
        const cfg = read.config
        const signinNotifyGroup = readField(cfg, 'signin.notifyGroup')
  const signinRandomDelayMin = readField(cfg, 'signin.randomDelayMin')
  const signinReportGroups = readField(cfg, 'signin.reportGroups')
        const groupRaw = readGroupConfigRaw()

        return {
          // 群配置：手写的映射格式也转成行，面板不丢规则
          groups: groupsToPanel(groupRaw.groups),

          // api 过码配置
          'api.type': readField(cfg, 'api.type') ?? 1,
          'api.api': readField(cfg, 'api.api') ?? '',
          'api.resapi': readField(cfg, 'api.resapi') ?? '',
          'api.key': readField(cfg, 'api.key') ?? '',
          'api.query': readField(cfg, 'api.query') ?? '',
          'api.resquery': readField(cfg, 'api.resquery') ?? '',
          'api.startApi': readField(cfg, 'api.startApi') ?? false,
          'api.Port': readField(cfg, 'api.Port') ?? 3000,
          'api.bindHost': readField(cfg, 'api.bindHost') ?? '127.0.0.1',
          'api.Address': readField(cfg, 'api.Address') ?? 'http://127.0.0.1:3000',
          'api.verifyAddr': readField(cfg, 'api.verifyAddr') ?? 'http://127.0.0.1:3000/GTest/register',
          'api.GtestType': readField(cfg, 'api.GtestType') ?? 2,
          'api.qrLogin_enabled': readField(cfg, 'api.qrLogin_enabled') ?? true,

          // srChallenge
          'srChallenge.enabled': readField(cfg, 'srChallenge.enabled') ?? true,

          // srChallengeRank
          'srChallengeRank.enabled': readField(cfg, 'srChallengeRank.enabled') ?? true,
          'srChallengeRank.rankNumber': readField(cfg, 'srChallengeRank.rankNumber') ?? 20,

          // gsAbyss
          'gsAbyss.enabled': readField(cfg, 'gsAbyss.enabled') ?? true,

          // gsAbyssRank
          'gsAbyssRank.enabled': readField(cfg, 'gsAbyssRank.enabled') ?? true,
          'gsAbyssRank.rankNumber': readField(cfg, 'gsAbyssRank.rankNumber') ?? 20,

          // proxySpeak
          'proxySpeak.enabled': readField(cfg, 'proxySpeak.enabled') ?? true,

          // rankRefresh
          'rankRefresh.enabled': readField(cfg, 'rankRefresh.enabled') ?? false,
          'rankRefresh.schedule': toCronForPanel(readField(cfg, 'rankRefresh.schedule') ?? '0 40 4 * * ?'),
          'rankRefresh.notifyMaster': readField(cfg, 'rankRefresh.notifyMaster') ?? true,

          // signin 主配置
          'signin.enable': readField(cfg, 'signin.enable') ?? true,
          'signin.schedule': toCronForPanel(readField(cfg, 'signin.schedule') ?? '0 0 5 * * ?'),
          'signin.games.gs': readField(cfg, 'signin.games.gs') ?? true,
          'signin.games.sr': readField(cfg, 'signin.games.sr') ?? true,
          'signin.games.zzz': readField(cfg, 'signin.games.zzz') ?? true,
          'signin.bbs.enable': readField(cfg, 'signin.bbs.enable') ?? true,
          'signin.bbs.gids': toList(readField(cfg, 'signin.bbs.gids') ?? '5,2'),
          'signin.bbs.read': readField(cfg, 'signin.bbs.read') ?? false,
          'signin.bbs.like': readField(cfg, 'signin.bbs.like') ?? false,
          'signin.bbs.cancelLike': readField(cfg, 'signin.bbs.cancelLike') ?? false,
          'signin.bbs.share': readField(cfg, 'signin.bbs.share') ?? false,
          'signin.bbs.readNum': readField(cfg, 'signin.bbs.readNum') ?? 3,
          'signin.bbs.likeNum': readField(cfg, 'signin.bbs.likeNum') ?? 5,
          'signin.cloud.genshin': readField(cfg, 'signin.cloud.genshin') ?? true,
          'signin.cloud.zzz': readField(cfg, 'signin.cloud.zzz') ?? true,
          'signin.notifyGroup': signinNotifyGroup === undefined ? true : !!signinNotifyGroup,
    'signin.randomDelayMin': Number(signinRandomDelayMin) || 0,
    'signin.reportGroups': toList(signinReportGroups),
          'signin.resumeMissed': readField(cfg, 'signin.resumeMissed') ?? true,
          'signin.captchaRetries': readField(cfg, 'signin.captchaRetries') ?? 3,
          'signin.pace': readField(cfg, 'signin.pace') ?? true,

        }
}

export async function setConfigData (data, { Result }) {
        try {
          /* cron 从面板回来先归一：多余空格压掉、7 段（带年份）压成 6 段；段数不对直接拒绝 */
          for (const field of ['signin.schedule', 'rankRefresh.schedule']) {
            if (!(field in data)) continue
            const cron = normalizeCron(data[field])
            const segments = cron ? cron.split(' ').length : 0
            if (segments && segments !== 5 && segments !== 6) {
              return Result.error(`保存被拒绝：${field} 需要 5 段（分 时 日 月 周）或 6 段（含秒）的 cron，现在是 ${segments} 段（你的文件没有被改动）`)
            }
            data[field] = cron
          }

          const dir = configDir()
          if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })

          /* 读一次当前文件：表单没提交的键要用它兜底，回执里也要说清原文件读不读得出来 */
          const read = readConfigWithStatus()

          // ---------- 主配置：模板渲染 → 写前验证 → 原子替换 ----------
          let template
          try {
            template = fs.readFileSync(DEFSET_CONFIG_PATH, 'utf8')
          } catch (err) {
            return Result.error(`读不到配置模板 ${DEFSET_CONFIG_PATH}：${err.message}`)
          }

          const values = {}
          for (const [field] of Object.entries(TEMPLATE_VARS)) {
            /* 面板没提交的键沿用文件当前值（**不能**退回空串：那会把用户的值抹掉） */
            let value = field in data ? data[field] : readField(read.config, field)
            value = value ?? ''
            if (Array.isArray(value)) value = value.join(',')
            values[field] = value
          }
          const text = renderTemplate(template, values)
          const check = validateRendered(text, values, CONFIG_PATH())
          if (!check.ok) {
            return Result.error(
              check.parseError
                ? `保存被拒绝（你的文件没有被改动）：渲染出的配置解析不回来 —— ${check.parseError}`
                : `保存被拒绝（你的文件没有被改动）：这些值写不成有效的 YAML —— ${check.invalid.join('、')}`
            )
          }

          // ---------- 群配置：保持文件原有形态；没有群号的行不算内容，不许静默清空 ----------
          let groupText = null
          let groupSkipped = 0
          if (data.groups !== undefined) {
            if (!Array.isArray(data.groups)) return Result.error('保存被拒绝：群规则必须是数组（你的文件没有被改动）')
            const rows = groupsToPanel(data.groups)
            if (rows.length === 0 && data.groups.length > 0) {
              return Result.error('保存被拒绝：群规则里没有有效的群号（你的文件没有被改动）')
            }
            groupSkipped = data.groups.length - rows.length
            const built = groupsFromPanel(rows, groupShapeOf(readGroupConfigRaw().groups))
            if (built.error) return Result.error(`保存被拒绝：${built.error}（你的文件没有被改动）`)
            groupText = YAML.stringify({ groups: built.groups })
            /* 群配置也要过同一道闸：写出去的东西必须能原样读回同样的行 */
            if (JSON.stringify(groupsToPanel(YAML.parse(groupText).groups)) !== JSON.stringify(rows)) {
              return Result.error('保存被拒绝：群规则写不成等价的 YAML（你的文件没有被改动）')
            }
          }

          // ---------- 全部验证通过后才落盘 ----------
          writeConfigAtomic(CONFIG_PATH(), text)
          if (groupText !== null) writeConfigAtomic(GROUP_CONFIG_PATH(), groupText)

          // 清除 gsCfg 缓存
          delete gsCfg.config.config
          delete gsCfg.defSet.config

          const notes = []
          if (read.error) notes.push(`原配置读不出来（${read.error}），其余键已按参考默认值重写，请核对`)
          if (groupSkipped) notes.push(`已忽略 ${groupSkipped} 行没有群号的群规则`)
          return Result.ok({}, `保存成功~${notes.length ? `（${notes.join('；')}）` : ''}`)
        } catch (err) {
          logger.error('[Axiu-Plugin] 保存配置失败:', err)
          return Result.error(`保存失败：${err.message}`)
        }
}