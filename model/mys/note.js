/**
 * 实时便笺（体力）—— 取数与整形
 *
 * 数据来自米游社 `dailyNote` 接口；这里只做整形，不再处理 CK：
 * CK 由调用方按 UID 取（`checkUidBing`），过期由 `MysApi` 的 ckRefresh 自动续。
 */
import MysApi from './mysApi.js'
import { queryWithCaptcha, isCaptchaRetcode } from './captcha.js'
import { noteViewGs, noteViewSr } from './noteView.js'
import { cstDateTime } from '../../components/cst.js'

const GAME_NAME = { gs: '原神', sr: '星穹铁道' }

/**
 * 秒数 → 中文时长（0 返回空串）
 * @param {number} seconds 秒
 * @returns {string}
 */
export function durationText (seconds = 0) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0))
  if (!total) return ''
  const days = Math.floor(total / 86400)
  const hours = Math.floor((total % 86400) / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const parts = []
  if (days) parts.push(`${days}天`)
  if (hours) parts.push(`${hours}小时`)
  if (minutes) parts.push(`${minutes}分钟`)
  return parts.length ? parts.join('') : '不到1分钟'
}

/**
 * 百分比（保留 1 位，夹在 0~100）
 * @param {number} current 当前值
 * @param {number} max 上限
 * @returns {number}
 */
export function percentText (current, max) {
  const cur = Number(current) || 0
  const limit = Number(max) || 0
  if (!limit) return 0
  return Math.max(0, Math.min(100, Math.round((cur / limit) * 1000) / 10))
}

/** 恢复时间文案 */
function recoverText (seconds, label = '回满') {
  const text = durationText(seconds)
  return text ? `${text}后${label}` : `已${label}`
}

/**
 * 原神便笺整形
 * @param {string} uid 游戏 UID
 * @param {object} data dailyNote 的 data
 * @returns {object}
 */
/**
 * 星铁便笺整形
 * @param {string} uid 游戏 UID
 * @param {object} data dailyNote 的 data
 * @returns {object}
 */
/** 登录态失效类 retcode（要用户重新扫码，而不是重试） */
const AUTH_CODES = [-100, -1001, -111, -114, 10001]

/**
 * 便笺失败的回执文案（纯函数，便于断言）
 * @param {{game?: string, uid?: string, retcode?: number|null, message?: string}} p
 * @returns {string}
 */
export function noteFailureText ({ game = 'gs', uid = '', retcode = null, message = '' } = {}) {
  const gameName = GAME_NAME[game] || '游戏'
  const who = gameName + (uid ? ' uid ' + uid : '')
  const code = retcode === null || retcode === undefined ? '' : '（retcode ' + retcode + '）'
  if (AUTH_CODES.includes(Number(retcode))) return who + code + '登录已失效，请「#扫码登录」'
  // 1034 / 10035 是米游社的 Geetest 验证码：过码之后仍失败才走到这里，别报成「接口无响应」
  if (isCaptchaRetcode(retcode)) return who + code + '触发米游社验证码（1034/10035），过码未成功；请检查过码配置或稍后重试'
  const reason = message ? String(message).slice(0, 60) : '接口无响应'
  return who + code + '查询失败：' + reason
}

/**
 * 取并整形某 UID 的便笺（带过码）
 * @param {object} e 事件对象（过码回执用）
 * @param {string} uid 游戏 UID
 * @param {string} ck 该 UID 对应的 cookie
 * @param {'gs'|'sr'} game 游戏
 * @returns {Promise<{ok: boolean, uid: string, game: string, data?: object, retcode?: number|null, message?: string}>}
 */
export async function fetchNote (e, uid, ck, game = 'gs') {
  const api = new MysApi(uid, ck, { game, log: false })
  // 星铁页要昵称/等级/头像（原版从 UserGame 取），取不到就留空，页面照常渲染
  let extra = {}
  if (game === 'sr') {
    try {
      const userGame = await queryWithCaptcha(e, api, 'UserGame')
      const first = userGame?.data?.list?.[0]
      if (first) extra = { nickname: first.nickname || '', level: first.level || '' }
    } catch { /* 取不到就用空值 */ }
  }
  let res
  try {
    res = await queryWithCaptcha(e, api, 'dailyNote')
  } catch (err) {
    return { ok: false, uid: String(uid), game, retcode: null, message: err?.message || '请求异常' }
  }
  if (res?.retcode !== 0 || !res?.data) {
    return { ok: false, uid: String(uid), game, retcode: res?.retcode ?? null, message: res?.message || '' }
  }
  return { ok: true, uid: String(uid), game, view: game === 'sr' ? noteViewSr(uid, res.data, extra) : noteViewGs(uid, res.data) }
}