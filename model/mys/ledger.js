/**
 * 札记（原石 / 星琼）—— 月度记录与统计
 *
 * 数据来自 `ys_ledger`（原神）与 `srledger`（星铁）。整形沿用 genshin 原版
 * （`model/ledger.js` 的 `dealData` / `ledgerCountData`），字段名与 `html/ledger/*` 原版模板一一对应：
 * - 月度页：`month_data` 里的数值会被就地换成展示串（超万按 `w` 缩写），`group_by` / `color` 以 JSON 串传进图表脚本
 * - 统计页：把各月快照汇总成柱状图（`primogemsMonth`）与饼图（`pieData`）两份 JSON
 *
 * **快照只存接口原文**：展示串只出现在视图对象里，落盘数据保持数字，统计时才不会把 "1.23 w" 当数值相加。
 */
import MysApi from './mysApi.js'
import { saveMonth, getMonth } from './ledgerStore.js'
import { cstParts } from '../../components/cst.js'
import { randomSrFace } from '../../components/miaoAssets.js'

const GAME_NAME = { gs: '原神', sr: '星穹铁道' }
const CN_NUM = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6,
  七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12,
  两: 2
}

/** 来源配色（genshin 原版顺序，按 action_id 索引） */
const COLORS = ['#73a9c6', '#d56565', '#70b2b4', '#bd9a5a', '#739970', '#7a6da7', '#597ea0', '#ffb6c1']
/** 星铁 group_by 的 action 字符串 → 配色下标（genshin 原版映射） */
const SR_ACTION = {
  other: 0,
  adventure_reward: 1,
  space_reward: 2,
  daily_reward: 3,
  abyss_reward: 4,
  mail_reward: 5,
  event_reward: 6,
  combat_reward: 7
}
const WEEK = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']

const pad2 = n => String(n).padStart(2, '0')
/** 取来源配色；下标越界（接口给了未知 action）时退回第一档，避免模板里出现 background: undefined */
const colorOf = (game, item) => {
  const index = game === 'sr' ? SR_ACTION[item.action] : item.action_id
  return COLORS[index] || COLORS[0]
}

/** 超过一万按 w 缩写（原版口径：原石两位小数、摩拉一位小数，数字与 w 之间留空格） */
const wan = (value, digits) => {
  const num = Number(value) || 0
  return num > 10000 ? `${(num / 10000).toFixed(digits)} w` : num
}

/**
 * 解析目标月份（只允许最近三个月）
 * @param {string} msg 消息文本
 * @param {'gs'|'sr'} game 游戏
 * @param {Date} now 当前时间
 * @returns {{month: number, year: number, label: string, apiMonth: string|number}|{error: string}}
 */
export function parseMonth (msg, game = 'gs', now = new Date()) {
  const text = String(msg || '')
    .replace(/[#原石札记星铁星琼月]/g, '')
    .trim()

  let month = Number(text)
  if (!month) month = CN_NUM[text] || 0
  if (!month || month < 1 || month > 12) month = now.getMonth() + 1

  // 最近三个月（含跨年）
  const recent = []
  for (let offset = 0; offset < 3; offset++) {
    const date = new Date(now.getFullYear(), now.getMonth() - offset, 1)
    recent.push({ year: date.getFullYear(), month: date.getMonth() + 1 })
  }
  const hit = recent.find(item => item.month === month)
  if (!hit) return { error: '札记仅支持查询最近三个月的数据' }

  return {
    month: hit.month,
    year: hit.year,
    label: `${hit.year}年${hit.month}月`,
    // 原神接口只收月份数字；星铁收 YYYYMM
    apiMonth: game === 'sr' ? `${hit.year}${pad2(hit.month)}` : hit.month
  }
}

/**
 * 月度札记视图（genshin 原版模板数据）
 * @param {'gs'|'sr'} game 游戏
 * @param {string} uid 游戏 UID
 * @param {object} raw 接口返回的 data
 * @param {{month: number, year: number, now?: Date}} opts 查询月份
 * @returns {object}
 */
export function ledgerView (game, uid, raw = {}, { month, year, now = new Date() } = {}) {
  const isSr = game === 'sr'
  const keyPrimogem = isSr ? 'current_hcoin' : 'current_primogems'
  const keyLastPrimogem = isSr ? 'last_hcoin' : 'last_primogems'
  const keyMora = isSr ? 'current_rails_pass' : 'current_mora'
  const keyLastMora = isSr ? 'last_rails_pass' : 'last_mora'

  const monthData = { ...(raw.month_data || {}) }
  const dayData = { ...(raw.day_data || {}) }
  const today = cstParts(now)
  const monthNum = Number(month) || Number(raw.data_month) || today.m
  const isCurrentMonth = Number(year) === today.y && monthNum === today.m

  // 抽数按 160 一抽换算，保留原版「本月/上月」两个口径
  monthData.gacha = String(Math.round((Number(monthData[keyPrimogem]) || 0) / 160))
  monthData.last_gacha = String(Math.round((Number(monthData[keyLastPrimogem]) || 0) / 160))
  monthData[keyPrimogem] = wan(monthData[keyPrimogem], 2)
  monthData[keyLastPrimogem] = wan(monthData[keyLastPrimogem], 2)
  monthData[keyMora] = wan(monthData[keyMora], 1)
  monthData[keyLastMora] = wan(monthData[keyLastMora], 1)
  dayData[keyPrimogem] = wan(dayData[keyPrimogem], 1)
  dayData[keyMora] = wan(dayData[keyMora], 1)

  const groupBy = (monthData.group_by || []).map(item => ({
    ...item,
    color: colorOf(game, item),
    // 星铁来源名过长会撑破图例，原版截到 4 个字
    ...(isSr ? { action_name: String(item.action_name || '').slice(0, 4) } : {})
  }))
  monthData.group_by = groupBy

  return {
    game,
    gameName: GAME_NAME[game],
    saveId: String(uid),
    uid: String(uid),
    // 当月显示到号，历史月份只显示月份（原版口径）
    day: isCurrentMonth ? `${monthNum}月${today.d}号` : `${monthNum}月`,
    month_data: monthData,
    day_data: dayData,
    group_by: JSON.stringify(groupBy),
    color: JSON.stringify(groupBy.map(item => item.color)),
    // 星铁页头：随机角色头像 + 星期 + 日期；原神页不用这几个字段
    icon: isSr ? randomSrFace() : '',
    srday: WEEK[new Date(now.getTime() + 8 * 3600 * 1000).getUTCDay()],
    nowDay: `${today.y}年${pad2(today.m)}月${pad2(today.d)}日`
  }
}

/**
 * 取月度札记原始数据（用于快照）
 * @param {string} uid 游戏 UID
 * @param {string} ck 对应 cookie
 * @param {'gs'|'sr'} game 游戏
 * @param {string|number} apiMonth 接口月份参数
 * @returns {Promise<object|false>}
 */
export async function fetchLedgerRaw (uid, ck, game, apiMonth) {
  const api = new MysApi(uid, ck, { game, log: false })
  const res = await api.getData('ys_ledger', { month: apiMonth })
  if (res?.retcode !== 0 || !res?.data) {
    logger?.warn(`[Axiu-Plugin][札记] ys_ledger 失败 uid=${uid} month=${apiMonth} retcode=${res?.retcode ?? '-'} message=${String(res?.message || '').slice(0, 80)}`)
    return false
  }
  return res.data
}

/**
 * 保存本次查询的快照，并补齐最近三个月里缺失的月份
 * @param {{game: 'gs'|'sr', uid: string, ck: string, year: number, month: number, raw: object, now?: Date}} opts
 * @returns {Promise<void>}
 */
export async function saveAndBackfill ({ game, uid, ck, year, month, raw, now = new Date() }) {
  saveMonth(game, uid, year, month, raw)
  await backfillRecent({ game, uid, ck, now })
}

/**
 * 补齐最近三个月里缺失的月份（已存在的不重复拉取）
 * @param {{game: 'gs'|'sr', uid: string, ck: string, now?: Date}} opts
 * @returns {Promise<number>} 本次新保存的月份数
 */
export async function backfillRecent ({ game, uid, ck, now = new Date() }) {
  let saved = 0
  for (let offset = 0; offset < 3; offset++) {
    const date = new Date(now.getFullYear(), now.getMonth() - offset, 1)
    const y = date.getFullYear()
    const m = date.getMonth() + 1
    if (getMonth(game, uid, y, m)) continue

    const apiMonth = game === 'sr' ? `${y}${pad2(m)}` : m
    const raw = await fetchLedgerRaw(uid, ck, game, apiMonth)
    if (raw) {
      saveMonth(game, uid, y, m, raw)
      saved++
    }
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  return saved
}

/**
 * 统计页视图（genshin 原版 `ledgerCountData` 的字段口径）
 *
 * @param {'gs'|'sr'} game 游戏
 * @param {string} uid 游戏 UID
 * @param {object} snapshot `ledgerStore.readAll()` 的返回值（`{ year: { month: 接口 data } }`）
 * @param {{year?: number, now?: Date}} [opts] 指定年份取该年全部月份，否则取最近 12 个月
 * @returns {object|false} 无数据时返回 false
 */
export function ledgerCountView (game, uid, snapshot = {}, { year = null, now = new Date() } = {}) {
  const isSr = game === 'sr'
  const keyPrimogem = isSr ? 'current_hcoin' : 'current_primogems'
  const keyMora = isSr ? 'current_rails_pass' : 'current_mora'

  /** 该月在图上的月份数字：优先取接口的 data_month（星铁是 YYYYMM，只取月份两位） */
  const monthOf = item => {
    const rawMonth = item.raw?.data_month
    if (rawMonth == null) return String(item.month)
    const text = String(rawMonth)
    if (!isSr) return text
    return text.slice(-2, -1) === '0' ? text.slice(-1) : text.slice(-2)
  }

  let hasMore = false
  let yearText = ''
  const months = []
  if (year) {
    for (const month of Object.keys(snapshot[year] || {}).map(Number).sort((a, b) => a - b)) {
      months.push({ year: Number(year), month, raw: snapshot[year][month] })
    }
    yearText = `${year}年-`
  } else {
    let total = 0
    for (const y of Object.keys(snapshot)) total += Object.keys(snapshot[y] || {}).length
    hasMore = total >= 12
    for (let offset = 0; offset < 12; offset++) {
      const date = new Date(now.getFullYear(), now.getMonth() - offset, 1)
      const y = date.getFullYear()
      const m = date.getMonth() + 1
      if (snapshot[y]?.[m]) months.push({ year: y, month: m, raw: snapshot[y][m] })
    }
  }
  if (!months.length) return false

  let allPrimogems = 0
  let allMora = 0
  const primogemsMonth = []
  const moraMonth = []
  for (const item of months) {
    const monthData = item.raw?.month_data || {}
    const primogem = Number(monthData[keyPrimogem]) || 0
    const mora = Number(monthData[keyMora]) || 0
    allPrimogems += primogem
    allMora += mora
    const monthText = monthOf(item)
    primogemsMonth.push({
      value: primogem,
      month: monthText,
      year: String(item.year),
      name: isSr ? '星琼' : '原石'
    })
    moraMonth.push({
      value: Math.round(mora / 1000),
      month: monthText,
      year: String(item.year),
      name: isSr ? '专&通票' : '摩拉'
    })
  }

  const allPrimogemsShow = `${(allPrimogems / 10000).toFixed(2)}w`
  let allGacha = String(Math.round(allPrimogems / 160))
  let allMoraShow = `${Math.round(allMora / 10000)}w`
  if (isSr) {
    // 星铁「总抽数」把专票也计入，通票本身单独显示张数
    allGacha = String(Math.round(allPrimogems / 160 + allMora))
    allMoraShow = `${Math.round(allMora)}张`
  }

  const maxPrimogems = primogemsMonth.reduce((best, cur) => (cur.value > best.value ? cur : best), primogemsMonth[0])
  const maxMora = moraMonth.reduce((best, cur) => (cur.value > best.value ? cur : best), moraMonth[0])
  primogemsMonth.sort((a, b) => Number(a.year) * 100 + Number(a.month) - (Number(b.year) * 100 + Number(b.month)))

  const groupBy = months
    .flatMap(item => item.raw?.month_data?.group_by || [])
    .map(item => (isSr
      ? { ...item, action_id: SR_ACTION[item.action], action: String(item.action_name || '').slice(0, 4) }
      : { ...item }))

  const pieMap = new Map()
  for (const item of groupBy) {
    const key = item.action
    const num = Number(item.num) || 0
    const hit = pieMap.get(key)
    if (hit) hit.num += num
    else pieMap.set(key, { num, action: item.action, action_id: item.action_id })
  }
  const pieData = [...pieMap.values()].sort((a, b) => b.num - a.num)

  return {
    game,
    gameName: GAME_NAME[game],
    saveId: String(uid),
    uid: String(uid),
    yearText,
    allPrimogemsShow,
    allGacha,
    allMora: allMoraShow,
    maxPrimogems,
    maxMora,
    hasMore,
    group_by: pieData,
    pieData: JSON.stringify(pieData),
    primogemsMonth: JSON.stringify(primogemsMonth),
    color: JSON.stringify(pieData.map(item => COLORS[item.action_id] || COLORS[0]))
  }
}
