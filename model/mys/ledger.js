/**
 * 札记（原石 / 星琼）—— 月度记录
 *
 * 数据来自 `ys_ledger`（原神）与 `srledger`（星铁）；只做整形与月份解析。
 */
import MysApi from './mysApi.js'
import { readAll, saveMonth, getMonth } from './ledgerStore.js'
import { cstDateTime } from '../../components/cst.js'

const GAME_NAME = { gs: '原神', sr: '星穹铁道' }
const CN_NUM = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6,
  七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12,
  两: 2
}
/** 来源配色（按顺序分配，不做语义映射） */
export const SOURCE_COLORS = ['#6f9bff', '#ffb84d', '#7fd1a0', '#c28bff', '#ff8f8f', '#59c8d8', '#e0c060', '#9aa0b2']

const pad2 = n => String(n).padStart(2, '0')

/** 金额缩写：>1 万按 w 显示 */
export function formatAmount (value, digits = 2) {
  const num = Number(value) || 0
  if (Math.abs(num) >= 10000) return `${(num / 10000).toFixed(digits)}w`
  return String(num)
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
 * 月度札记整形
 * @param {'gs'|'sr'} game 游戏
 * @param {string} uid UID
 * @param {object} data 接口返回的 data
 * @param {string} monthLabel 月份文案
 * @returns {object}
 */
export function shapeLedger (game, uid, data = {}, monthLabel = '') {
  const month = data.month_data || {}
  const day = data.day_data || {}
  const isSr = game === 'sr'

  const keyPrimogem = isSr ? 'current_hcoin' : 'current_primogems'
  const keyLastPrimogem = isSr ? 'last_hcoin' : 'last_primogems'
  const keyMora = isSr ? 'current_rails_pass' : 'current_mora'

  const draws = value => Math.round((Number(value) || 0) / 160)
  const sources = (month.group_by || []).map((item, index) => ({
    name: item.action_name || '其他',
    num: Number(item.num) || 0,
    percent: Number(item.percent) || 0,
    color: SOURCE_COLORS[index % SOURCE_COLORS.length]
  }))

  return {
    game,
    gameName: GAME_NAME[game],
    uid: String(uid),
    monthLabel,
    nowText: cstDateTime(),
    summary: [
      {
        label: isSr ? '本月星琼' : '本月原石',
        value: formatAmount(month[keyPrimogem]),
        note: `约 ${draws(month[keyPrimogem])} 抽`
      },
      {
        label: '上月同期',
        value: formatAmount(month[keyLastPrimogem]),
        note: `约 ${draws(month[keyLastPrimogem])} 抽`
      },
      {
        label: isSr ? '本月星轨通票' : '本月摩拉',
        value: formatAmount(month[keyMora]),
        note: ''
      },
      {
        label: '今日所得',
        value: formatAmount(day[keyPrimogem]),
        note: ''
      }
    ],
    sources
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
  if (res?.retcode !== 0 || !res?.data) return false
  return res.data
}

/**
 * 取并整形月度札记
 * @param {string} uid 游戏 UID
 * @param {string} ck 对应 cookie
 * @param {'gs'|'sr'} game 游戏
 * @param {string|number} apiMonth 接口月份参数
 * @param {string} monthLabel 月份文案
 * @returns {Promise<object|false>}
 */
export async function fetchLedger (uid, ck, game, apiMonth, monthLabel) {
  const raw = await fetchLedgerRaw(uid, ck, game, apiMonth)
  if (!raw) return false
  return shapeLedger(game, uid, raw, monthLabel)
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
 * 聚合快照
 * @param {'gs'|'sr'} game 游戏
 * @param {string} uid UID
 * @param {{year?: number, now?: Date}} [opts] year 为空时取最近 12 个月
 * @returns {{months: object[], totals: object, sources: object[]}}
 */
export function collectStats (game, uid, { year = null, now = new Date() } = {}) {
  const all = readAll(game, uid)
  const isSr = game === 'sr'
  const keyPrimogem = isSr ? 'current_hcoin' : 'current_primogems'
  const keyMora = isSr ? 'current_rails_pass' : 'current_mora'

  const picked = []
  if (year) {
    const months = Object.keys(all[year] || {}).map(Number).sort((a, b) => a - b)
    for (const month of months) picked.push({ year: Number(year), month, raw: all[year][month] })
  } else {
    for (let offset = 0; offset < 12; offset++) {
      const date = new Date(now.getFullYear(), now.getMonth() - offset, 1)
      const y = date.getFullYear()
      const m = date.getMonth() + 1
      if (all[y]?.[m]) picked.push({ year: y, month: m, raw: all[y][m] })
    }
    picked.reverse()
  }

  const totals = { primogem: 0, mora: 0 }
  const sourceMap = new Map()
  for (const item of picked) {
    const monthData = item.raw?.month_data || {}
    totals.primogem += Number(monthData[keyPrimogem]) || 0
    totals.mora += Number(monthData[keyMora]) || 0
    for (const source of monthData.group_by || []) {
      const name = source.action_name || '其他'
      sourceMap.set(name, (sourceMap.get(name) || 0) + (Number(source.num) || 0))
    }
  }

  const sources = [...sourceMap.entries()]
    .map(([name, num]) => ({ name, num }))
    .sort((a, b) => b.num - a.num)

  return { months: picked, totals, sources }
}

/**
 * 统计页整形
 * @param {'gs'|'sr'} game 游戏
 * @param {string} uid UID
 * @param {object} agg collectStats 的返回值
 * @param {{year?: number}} [opts]
 * @returns {object|false}
 */
export function shapeStats (game, uid, agg, { year = null } = {}) {
  if (!agg?.months?.length) return false
  const isSr = game === 'sr'
  const keyPrimogem = isSr ? 'current_hcoin' : 'current_primogems'

  const values = agg.months.map(item => ({
    year: item.year,
    month: item.month,
    value: Number(item.raw?.month_data?.[keyPrimogem]) || 0
  }))
  const maxValue = values.reduce((max, item) => Math.max(max, item.value), 0)
  const maxItem = values.reduce((best, item) => (item.value > best.value ? item : best), values[0])

  const months = values.map(item => ({
    label: `${item.month}月`,
    display: formatAmount(item.value, 1),
    percent: maxValue ? Math.max(2, Math.round((item.value / maxValue) * 100)) : 0
  }))

  const sourceTotal = agg.sources.reduce((sum, item) => sum + item.num, 0)
  const sources = agg.sources.map((item, index) => ({
    name: item.name,
    num: item.num,
    percent: sourceTotal ? Math.round((item.num / sourceTotal) * 1000) / 10 : 0,
    color: SOURCE_COLORS[index % SOURCE_COLORS.length]
  }))

  const drawCount = isSr
    ? Math.round(agg.totals.primogem / 160 + agg.totals.mora)
    : Math.round(agg.totals.primogem / 160)

  return {
    game,
    gameName: GAME_NAME[game],
    uid: String(uid),
    yearText: year ? `${year}年` : '最近12个月',
    nowText: cstDateTime(),
    totals: [
      { label: isSr ? '总星琼' : '总原石', value: formatAmount(agg.totals.primogem) },
      { label: '总抽数', value: `${drawCount}抽` },
      { label: '最多月份', value: `${maxItem.month}月` },
      { label: isSr ? '该月星琼' : '该月原石', value: formatAmount(maxItem.value, 1) },
      { label: isSr ? '总通票' : '总摩拉', value: isSr ? `${agg.totals.mora}张` : formatAmount(agg.totals.mora, 0) }
    ],
    months,
    sources,
    monthCount: agg.months.length
  }
}
