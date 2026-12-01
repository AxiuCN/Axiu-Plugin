/**
 * 札记（原石 / 星琼）—— 月度记录
 *
 * 数据来自 `ys_ledger`（原神）与 `srledger`（星铁）；只做整形与月份解析。
 */
import MysApi from './mysApi.js'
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
 * 取并整形月度札记
 * @param {string} uid 游戏 UID
 * @param {string} ck 对应 cookie
 * @param {'gs'|'sr'} game 游戏
 * @param {string|number} apiMonth 接口月份参数
 * @param {string} monthLabel 月份文案
 * @returns {Promise<object|false>}
 */
export async function fetchLedger (uid, ck, game, apiMonth, monthLabel) {
  const api = new MysApi(uid, ck, { game, log: false })
  const res = await api.getData('ys_ledger', { month: apiMonth })
  if (res?.retcode !== 0 || !res?.data) return false
  return shapeLedger(game, uid, res.data, monthLabel)
}
