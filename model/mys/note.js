/**
 * 实时便笺（体力）—— 取数与整形
 *
 * 数据来自米游社 `dailyNote` 接口；这里只做整形，不再处理 CK：
 * CK 由调用方按 UID 取（`checkUidBing`），过期由 `MysApi` 的 ckRefresh 自动续。
 */
import MysApi from './mysApi.js'
import { queryWithCaptcha, isCaptchaRetcode } from './captcha.js'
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
export function shapeGs (uid, data = {}) {
  const resin = Number(data.current_resin) || 0
  const maxResin = Number(data.max_resin) || 0

  const stats = [
    {
      label: '每日委托',
      value: `${data.finished_task_num ?? 0}/${data.total_task_num ?? 0}`,
      note: data.is_extra_task_reward_received ? '额外奖励已领取' : '额外奖励未领取'
    },
    {
      label: '周本减免',
      value: `${data.remain_resin_discount_num ?? 0}/${data.resin_discount_num_limit ?? 0}`
    },
    {
      label: '洞天宝钱',
      value: `${data.current_home_coin ?? 0}/${data.max_home_coin ?? 0}`,
      note: recoverText(data.home_coin_recovery_time, '存满')
    },
    {
      label: '参量质变仪',
      value: data?.transformer?.obtained ? (data.transformer.recovery_time?.reached ? '已就绪' : '冷却中') : '未获得',
      note: data?.transformer?.obtained && !data.transformer.recovery_time?.reached ? '冷却中' : ''
    },
    {
      label: '探索派遣',
      value: `${data.current_expedition_num ?? 0}/${data.max_expedition_num ?? 0}`
    }
  ]

  const expeditions = (data.expeditions || []).map((item, index) => ({
    title: `派遣 ${index + 1}`,
    remainText: durationText(item.remained_time) ? `剩余 ${durationText(item.remained_time)}` : '已完成'
  }))

  return {
    game: 'gs',
    gameName: GAME_NAME.gs,
    uid: String(uid),
    nowText: cstDateTime(),
    main: {
      label: '原粹树脂',
      current: resin,
      max: maxResin,
      percent: percentText(resin, maxResin),
      recoverText: recoverText(data.resin_recovery_time)
    },
    stats,
    expeditions
  }
}

/**
 * 星铁便笺整形
 * @param {string} uid 游戏 UID
 * @param {object} data dailyNote 的 data
 * @returns {object}
 */
export function shapeSr (uid, data = {}) {
  const stamina = Number(data.current_stamina) || 0
  const maxStamina = Number(data.max_stamina) || 0

  const stats = [
    {
      label: '每日实训',
      value: `${data.current_train_score ?? 0}/${data.max_train_score ?? 0}`,
      note: Number(data.current_train_score) >= Number(data.max_train_score) ? '已完成' : ''
    },
    {
      label: '模拟宇宙',
      value: `${data.current_rogue_score ?? 0}/${data.max_rogue_score ?? 0}`
    },
    {
      label: '历战余响',
      value: `${data.weekly_cocoon_cnt ?? 0}/${data.weekly_cocoon_limit ?? 0}`
    },
    {
      label: '委托派遣',
      value: `${data.accepted_epedition_num ?? 0}/${data.total_expedition_num ?? 0}`
    }
  ]

  const expeditions = (data.expeditions || []).map((item, index) => ({
    title: `派遣 ${index + 1}`,
    remainText: durationText(item.remaining_time) ? `剩余 ${durationText(item.remaining_time)}` : '已完成'
  }))

  return {
    game: 'sr',
    gameName: GAME_NAME.sr,
    uid: String(uid),
    nowText: cstDateTime(),
    main: {
      label: '开拓力',
      current: stamina,
      max: maxStamina,
      percent: percentText(stamina, maxStamina),
      recoverText: recoverText(data.stamina_recover_time)
    },
    stats,
    expeditions
  }
}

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
  let res
  try {
    res = await queryWithCaptcha(e, api, 'dailyNote')
  } catch (err) {
    return { ok: false, uid: String(uid), game, retcode: null, message: err?.message || '请求异常' }
  }
  if (res?.retcode !== 0 || !res?.data) {
    return { ok: false, uid: String(uid), game, retcode: res?.retcode ?? null, message: res?.message || '' }
  }
  return { ok: true, uid: String(uid), game, data: game === 'sr' ? shapeSr(uid, res.data) : shapeGs(uid, res.data) }
}