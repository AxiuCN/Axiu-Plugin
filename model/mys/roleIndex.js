/**
 * 数据总览（探索）—— 一次 `index` 取数 + 一张图，六条命令共用
 *
 * 上限（成就/宝箱/神瞳/传送点/秘境/角色数）来自 `resources/role-index/limits.yaml`：
 * 接口只给已获得数，总数需随版本手工维护。**防呆**：已获得超过上限时只显示已获得数并标
 * 「上限待更新」，不再算百分比，避免出现 1850/1844 这种误导。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import YAML from 'yaml'
import MysApi from './mysApi.js'
import { queryWithCaptcha } from './captcha.js'
import { cstDateTime } from '../../components/cst.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const LIMITS_FILE = path.resolve(__dirname, '../../resources/role-index/limits.yaml')

/** 地区 id → 名称（与游戏内 world_explorations 对齐） */
const AREA_NAME = {
  1: '蒙德',
  2: '璃月',
  3: '雪山',
  4: '稻妻',
  5: '渊下宫',
  6: '层岩巨渊',
  7: '层岩地下',
  8: '须弥',
  9: '枫丹',
  10: '沉玉谷',
  11: '来歆山',
  12: '沉玉谷·南陵',
  13: '沉玉谷·上谷',
  14: '旧日之海',
  15: '纳塔',
  16: '远古圣山',
  17: '挪德卡莱',
  18: '风息山',
  19: '空之神殿',
  20: '至冬'
}

/** 有「声望」的地区 */
const REPUTATION_AREAS = ['蒙德', '璃月', '稻妻', '须弥', '枫丹']
/** 有「供奉等级」的地区 */
const OFFERING_AREAS = ['雪山', '稻妻', '层岩巨渊', '须弥', '枫丹', '沉玉谷', '纳塔', '空之神殿']

let limitsCache = null

/**
 * 读上限表（失败返回空对象，不抛）
 * @returns {object}
 */
export function loadLimits (force = false) {
  if (limitsCache && !force) return limitsCache
  try {
    limitsCache = YAML.parse(fs.readFileSync(LIMITS_FILE, 'utf8')) || {}
  } catch (err) {
    logger?.error(`[Axiu-Plugin][数据总览] 读取上限表失败: ${err.message}`)
    limitsCache = {}
  }
  return limitsCache
}

/**
 * 上限展示（防呆）
 * @param {number} current 已获得
 * @param {number} total 上限
 * @returns {{text: string, num: string, extra: string, percent: number|null, stale: boolean}}
 *   `text` 是拼好的完整文案（日志/回退用）；`num` + `extra` 供模板把上限拆成弱化字重
 */
export function limitDisplay (current, total) {
  const cur = Number(current) || 0
  const max = Number(total) || 0
  if (!max) return { text: String(cur), num: String(cur), extra: '', percent: null, stale: false }
  if (cur > max) {
    return { text: `${cur}（上限待更新）`, num: `${cur}（上限待更新）`, extra: '', percent: null, stale: true }
  }
  return {
    text: `${cur}/${max}`,
    num: String(cur),
    extra: String(max),
    percent: Math.round((cur / max) * 1000) / 10,
    stale: false
  }
}

/**
 * 把「数字 + 单位」拆成两段，供模板分别用数字字体与正文字体渲染
 *
 * `tttgbnumber` 只有数字/拉丁字形，混进中文会回落到系统字体、和数字不是一套。
 * 这里只认「纯数字，或数字 + 级/%」，其余整串当文本（含「未解锁」「第12幕」这类）。
 * @param {string|number} [text]
 * @returns {{num: string, unit: string, text: string}} 三者互斥：要么 num(+unit)，要么 text
 */
export function splitNumUnit (text = '') {
  const raw = String(text ?? '')
  const m = /^([\d.,]+)\s*(级|%|％)?$/.exec(raw)
  if (!m) return { num: '', unit: '', text: raw }
  return { num: m[1], unit: m[2] || '', text: '' }
}

/** 宝箱获取率等级 */
function chestGrade (obtained, total) {
  if (!total) return { text: '—', color: '' }
  const pct = Math.round((obtained / total) * 10000) / 100
  if (pct > 100) return { text: `${pct}%（上限待更新）`, color: '' }
  const grade = pct < 60 ? 'D' : pct < 70 ? 'C' : pct < 80 ? 'B' : pct < 90 ? 'A' : 'S'
  const color = { D: '#12a182', C: '#2775b6', B: '#806d9e', A: '#c04851', S: '#f86b1d' }[grade] || ''
  return { text: `${grade}[${pct}%]`, color }
}

/** 活跃天数上限（开服至今） */
function activeDayTotal () {
  return Math.floor((Date.now() - new Date('2020-09-15').getTime()) / 86400000) + 1
}

/**
 * 整形 (`index` + `basicInfo`）为模板数据
 * @param {string} uid 游戏 UID
 * @param {object} indexData index 接口的 data
 * @param {object|null} basicInfoData 七圣接口的 data
 * @param {object} [limits] 上限表
 * @returns {object}
 */
export function shapeExplore (uid, indexData = {}, basicInfoData = null, limits = loadLimits()) {
  const stats = indexData.stats || {}
  const line = []

  // 第一行：活跃天数 / 深渊 / 剧诗 / 危战
  line.push([
    { label: '活跃天数', ...limitDisplay(stats.active_day_number, activeDayTotal()) },
    { label: '深境螺旋', text: stats.spiral_abyss || '—' },
    {
      label: '幻想真境剧诗',
      text: !stats.role_combat?.is_unlock
        ? '未解锁'
        : !stats.role_combat?.has_detail_data
          ? '-'
          : `第${stats.role_combat.max_round_id}幕${stats.role_combat.tarot_finished_cnt > 0 ? ` 圣牌${stats.role_combat.tarot_finished_cnt}` : ''}`
    },
    {
      label: '幽境危战',
      text: !stats.hard_challenge?.is_unlock
        ? '未解锁'
        : !stats.hard_challenge?.has_data
          ? '-'
          : (['I', 'II', 'III', 'IV', 'V', 'VI'][stats.hard_challenge.difficulty - 1] || '-')
    }
  ])

  // 第二行：角色 / 好感 / 传送点 / 秘境 / 成就
  line.push([
    { label: '角色数', ...limitDisplay(stats.avatar_number, limits.avatar) },
    { label: '满好感角色', ...limitDisplay(stats.full_fetter_avatar_num, Math.max(0, (Number(stats.avatar_number) || 0) - 3)) },
    { label: '传送点', ...limitDisplay(stats.way_point_number, limits.way_point) },
    { label: '秘境', ...limitDisplay(stats.domain_number, limits.domain) },
    { label: '成就', ...limitDisplay(stats.achievement_number, limits.achievement) }
  ])

  // 宝箱
  const chestGot = ['precious_chest_number', 'luxurious_chest_number', 'exquisite_chest_number', 'common_chest_number', 'magic_chest_number']
    .reduce((sum, key) => sum + (Number(stats[key]) || 0), 0)
  const chestTotal = ['precious_chest', 'luxurious_chest', 'exquisite_chest', 'common_chest', 'magic_chest']
    .reduce((sum, key) => sum + (Number(limits[key]) || 0), 0)
  const grade = chestGrade(chestGot, chestTotal)

  line.push([
    { label: '宝箱总数', ...limitDisplay(chestGot, chestTotal) },
    { label: '宝箱获取率', text: grade.text, color: grade.color },
    { label: '普通宝箱', ...limitDisplay(stats.common_chest_number, limits.common_chest) },
    { label: '精致宝箱', ...limitDisplay(stats.exquisite_chest_number, limits.exquisite_chest) },
    { label: '珍贵宝箱', ...limitDisplay(stats.precious_chest_number, limits.precious_chest) }
  ])
  line.push([
    { label: '华丽宝箱', ...limitDisplay(stats.luxurious_chest_number, limits.luxurious_chest) },
    { label: '奇馈宝箱', ...limitDisplay(stats.magic_chest_number, limits.magic_chest) },
    { label: '风神瞳', ...limitDisplay(stats.anemoculus_number, limits.anemoculus) },
    { label: '岩神瞳', ...limitDisplay(stats.geoculus_number, limits.geoculus) },
    { label: '雷神瞳', ...limitDisplay(stats.electroculus_number, limits.electroculus) }
  ])
  line.push([
    { label: '草神瞳', ...limitDisplay(stats.dendroculus_number, limits.dendroculus) },
    { label: '水神瞳', ...limitDisplay(stats.hydroculus_number, limits.hydroculus) },
    { label: '火神瞳', ...limitDisplay(stats.pyroculus_number, limits.pyroculus) },
    { label: '月神瞳', ...limitDisplay(stats.moonoculus_number, limits.moonoculus) },
    { label: '冰神瞳', ...limitDisplay(stats.iceculus_number, limits.iceculus) }
  ])

  // 家园
  if (indexData.homes?.length) {
    const home = indexData.homes[0]
    line.push([
      { label: '家园等级', text: String(home.level ?? '-') },
      { label: '最高仙力', text: String(home.comfort_num ?? '-') },
      { label: '洞天名称', text: home.comfort_level_name || '-' },
      { label: '获得摆设', text: String(home.item_num ?? '-') },
      { label: '历史访客', text: String(home.visit_num ?? '-') }
    ])
  }

  // 地图探索
  const worlds = [...(indexData.world_explorations || [])].sort((a, b) => Number(b.id) - Number(a.id))
  const areas = []
  for (const world of worlds) {
    if ([7, 11, 12, 13].includes(Number(world.id))) continue
    const name = AREA_NAME[world.id] || String(world.name || '').slice(0, 6)
    const area = {
      name,
      icon: `${name}.png`,
      lines: [{ name, text: `${(Number(world.exploration_percentage) || 0) / 10}%` }]
    }
    if (Number(world.id) === 10) area.lines = []

    if (REPUTATION_AREAS.includes(name)) area.lines.push({ name: '声望', text: `${world.level ?? 0}级` })

    if ([6, 10].includes(Number(world.id))) {
      const undergroundIds = Number(world.id) === 10 ? [13, 12, 11] : [7]
      for (const oid of undergroundIds) {
        const underground = worlds.find(w => Number(w.id) === oid)
        if (underground) {
          area.lines.push({
            name: AREA_NAME[oid] || underground.name,
            text: `${(Number(underground.exploration_percentage) || 0) / 10}%`
          })
        }
      }
    }

    if (OFFERING_AREAS.includes(name) && world.offerings?.[0]) {
      const offering = world.offerings[0]
      let offeringName = offering.name || ''
      if (offeringName.includes('流明石')) offeringName = '流明石'
      if (offeringName.includes('摹忆中枢')) offeringName = '摹忆中枢'
      area.lines.push({ name: offeringName, text: `${offering.level ?? 0}级` })
    }

    areas.push(area)
  }

  const role = indexData.role || {}
  return {
    uid: String(uid),
    name: role.nickname || '旅行者',
    gamename: role.nickname || '旅行者',
    level: role.level ?? '',
    region: role.region || '',
    gamefwq: role.region || '',
    avatar: role.game_head_icon || role.avatar || '',
    nowText: cstDateTime(),
    lines: line,
    cards: basicInfoData?.level > 0
      ? {
          level: basicInfoData.level,
          avatar: `${basicInfoData.avatar_card_num_gained ?? 0}/${basicInfoData.avatar_card_num_total ?? 0}`,
          action: `${basicInfoData.action_card_num_gained ?? 0}/${basicInfoData.action_card_num_total ?? 0}`
        }
      : false,
    areas
  }
}

/**
 * 视图映射 — 转成 genshin 原版 `html/player/role-explore` 的模板数据
 *
 * 原版模板按「行」渲染（`line[][].lable/num/extra/color`），地图区块用 `explor[].line`；
 * 七圣召唤区块直接吃接口原文（`basicInfo.avatar_card_num_gained` 之类）。
 * `namecard` 是页头底图的序号（resources/img/roleIndex/namecard/N.png），由模板拼路径。
 *
 * @param {string} uid 游戏 UID
 * @param {object} indexData index 接口的 data
 * @param {object|null} basicInfoData 七圣接口的 data
 * @param {object} [limits] 上限表
 * @returns {object}
 */
export function exploreView (uid, indexData = {}, basicInfoData = null, limits = loadLimits()) {
  const shape = shapeExplore(uid, indexData, basicInfoData, limits)
  return {
    uid: shape.uid,
    saveId: shape.uid,
    avatar: shape.avatar,
    gamename: shape.gamename,
    gamelevel: shape.level,
    gamefwq: shape.gamefwq,
    namecard: 1 + Math.floor(Math.random() * 8),
    line: shape.lines.map(row => row.map(item => {
      // 上限防呆已经把「当前值 / 上限」拆成 num/extra，直接透传；含中文的（如「1850（上限待更新）」）走 text
      if (item.num !== undefined && item.num !== null && !/[^\x00-\x7F]/.test(String(item.num))) {
        return {
          lable: item.label,
          num: String(item.num),
          unit: '',
          text: '',
          extra: item.extra ? String(item.extra) : '',
          color: item.color || ''
        }
      }
      const cell = splitNumUnit(item.text ?? item.num)
      return { lable: item.label, ...cell, extra: item.extra ? String(item.extra) : '', color: item.color || '' }
    })),
    // 模板字段是 `explor[].line`，内部整形用的是 `areas[].lines`
    explor: shape.areas.map(area => ({ name: area.name, line: area.lines.map(l => ({ name: l.name, ...splitNumUnit(l.text) })) })),
    basicInfo: basicInfoData || {}
  }
}

/**
 * 取某 UID 的数据总览原始数据（index + 七圣召唤）
 * @param {object} e 事件对象（过码回执用）
 * @param {string} uid 游戏 UID
 * @param {string} ck 对应 cookie
 * @returns {Promise<{ok: boolean, indexData?: object, basicInfo?: object|null, retcode?: number|null, message?: string}>}
 */
export async function fetchExplore (e, uid, ck) {
  const api = new MysApi(uid, ck, { game: 'gs', log: false })
  const [indexRes, cardRes] = await Promise.all([
    queryWithCaptcha(e, api, 'index'),
    queryWithCaptcha(e, api, 'basicInfo')
  ])
  if (indexRes?.retcode !== 0 || !indexRes?.data) {
    // 具体失败原因只会在日志里出现：1034（过码未过）、-100（CK 失效）、接口报错各自处理方式不同
    logger?.warn(`[Axiu-Plugin][数据总览] index 失败 uid=${uid} retcode=${indexRes?.retcode ?? '-'} message=${String(indexRes?.message || '').slice(0, 80)}`)
    return { ok: false, retcode: indexRes?.retcode ?? null, message: indexRes?.message || '' }
  }
  return {
    ok: true,
    indexData: indexRes.data,
    basicInfo: cardRes?.retcode === 0 ? cardRes.data : null
  }
}