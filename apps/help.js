/** 帮助 — 参考 LinkFlow-Plugin apps/help.js
 *
 *  #Axiu帮助 / #阿修帮助   → 渲染帮助图（按权限过滤 master 分组）
 *  #记录帮助 / #抽卡帮助   → 渲染抽卡记录说明图（内容在 help-cfg.js 的 recordHelp）
 *
 *  两张图都是同一套深色卡片：记录帮助复用 index.css 的骨架，只多一个 record.css。
 */

import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { render } from '../components/render.js'
import { pluginVersion, yunzaiVersion } from '../components/pluginVersion.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const pluginRoot = path.join(__dirname, '..')

/**
 * 读取帮助配置
 * 带时间戳动态 import，help-cfg.js 修改后即时生效（不需要重启或热重载）
 * @returns {Promise<object>} help-cfg.js 的全部导出
 */
async function loadHelpCfg () {
  const helpUrl = pathToFileURL(path.join(pluginRoot, 'resources/help/help-cfg.js'))
  helpUrl.searchParams.set('t', Date.now())
  return import(helpUrl.href)
}

export class HelpApp extends plugin {
  constructor () {
    super({
      name: '[Axiu-Plugin] 帮助',
      dsc: '查看 Axiu-Plugin 帮助',
      event: 'message',
      // 必须早于 genshin gcLog(300)：#记录帮助 / #抽卡帮助 两边都有，谁先谁答。
      // 本类的正则都很具体（#Axiu帮助 / #记录帮助），提前执行不会抢别的命令
      priority: 5,
      rule: [
        { reg: /^#(axiu|Axiu|阿修)(帮助|菜单|指令|命令|help)$/i, fnc: 'help' },
        // 记录帮助与游戏无关（一张图覆盖原神/星铁），星铁前缀标准化成 #星铁 也要能命中
        { reg: /^#(原神|星铁)?(记录帮助|抽卡帮助)$/, fnc: 'recordHelp' },
      ],
    })
  }

  async help (e) {
    try {
      const { helpCfg, helpList } = await loadHelpCfg()

      // 过滤 master 分组
      const helpGroup = []
      for (const group of helpList) {
        if (group.auth === 'master' && !e.isMaster) continue
        helpGroup.push({
          group: group.group,
          list: group.list.map((item) => ({ title: item.title, desc: item.desc })),
        })
      }

      const data = {
        helpCfg: {
          title: helpCfg.title || 'Axiu-Plugin 帮助',
          subTitle: `${helpCfg.subTitle || '阿修插件'} v${pluginVersion}`,
        },
        helpGroup,
        version: pluginVersion,
        yunzaiVersion,
      }

      const img = await render('help', 'index', data, 'jpeg')
      if (!img) return e.reply('[Axiu-Plugin] 帮助图生成失败，请重试。')
      return e.reply(img)
    } catch (err) {
      logger.error('[Axiu-Plugin] 帮助图生成失败:', err)
      return e.reply('[Axiu-Plugin] 帮助图生成失败，请重试。')
    }
  }

  /** #记录帮助：抽卡记录怎么更新、怎么导入导出、怎么看统计 */
  async recordHelp (e) {
    try {
      const { recordHelp: cfg } = await loadHelpCfg()
      const data = {
        title: cfg?.title || '抽卡记录帮助',
        subTitle: `${cfg?.subTitle || '记录获取 · 导入导出'} · v${pluginVersion}`,
        blocks: cfg?.blocks || [],
      }

      const img = await render('help', 'record', data, 'jpeg')
      if (!img) return e.reply('[Axiu-Plugin] 帮助图生成失败，请重试。')
      return e.reply(img)
    } catch (err) {
      logger.error('[Axiu-Plugin] 记录帮助图生成失败:', err)
      return e.reply('[Axiu-Plugin] 帮助图生成失败，请重试。')
    }
  }
}
