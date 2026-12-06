/**
 * 云绝区零签到（nap_cn）
 *
 * 与云原神不同：云绝区零没有 Web 端，combo_token 只能由用户从客户端抓一次后手填
 * （2026-12-07 取证：zzz.mihoyo.com/cloud 只是官网路由，公开 bundle 里没有 combo 逻辑；
 *  三家参考实现 MihoyoBBSTools / MHYY / ZZZCloud 也都是手填 x-rpc-combo_token）。
 * 拿到的 token 直接就是 ai=..;ci=..;oi=..;ct=..;si=..;bi=nap_cn，si 由客户端签好，我们原样透传。
 *
 * 接口与请求头取自 MihoyoBBSTools cloudgames.py 的 CloudZZZ（只带 combo_token + UA 即可）。
 */
import { requestJson } from './client.js'
import { parseDailyReward } from './cloudGenshin.js'

/** 云绝区零钱包与通知 */
export const ZZZ_BASE = 'https://cg-nap-api.mihoyo.com/nap_cn'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/99.0.4844.84 Safari/537.36'

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))
const randomInt = (min, max) => min + Math.floor(Math.random() * (max - min + 1))

/**
 * 校验 combo_token 形态
 *
 * 必填 ai=（app id）、ct=（combo token）、si=（签名）；带 bi=nap_cn 时校一下游戏。
 * @param {string} token
 * @returns {boolean}
 */
export function isValidCombo (token) {
  const t = String(token || '').trim()
  if (!/(?:^|;)\s*ai=\d+/.test(t)) return false
  if (!/(?:^|;)\s*ct=[^;\s]+/.test(t)) return false
  if (!/(?:^|;)\s*si=[0-9a-zA-Z]+/.test(t)) return false
  const biz = /(?:^|;)\s*bi=([^;\s]+)/.exec(t)
  if (biz && biz[1] !== 'nap_cn') return false
  return true
}

/** 请求头（同 CloudZZZ：combo_token + 浏览器 UA） */
function comboHeaders (comboToken) {
  return {
    Accept: '*/*',
    Referer: 'https://app.mihoyo.com',
    'x-rpc-combo_token': comboToken,
    'User-Agent': UA
  }
}

/**
 * 读钱包
 * @param {{comboToken: string}} p
 * @returns {Promise<{retcode: number, data: object|null, message: string}>}
 */
export async function getZzzWallet ({ comboToken }) {
  const res = await requestJson(ZZZ_BASE + '/cg/wallet/wallet/get', { headers: comboHeaders(comboToken) })
  const json = res.json || {}
  return { retcode: Number(json.retcode ?? -1), data: json.data || null, message: String(json.message || '') }
}

/**
 * 读每日登录奖励弹窗
 * @param {{comboToken: string}} p
 * @returns {Promise<{retcode: number, list: object[]}>}
 */
export async function getZzzNotifications ({ comboToken }) {
  const url = ZZZ_BASE + '/cg/gamer/api/listNotifications?status=NotificationStatusUnread&type=NotificationTypePopup&is_sort=true'
  const res = await requestJson(url, { headers: comboHeaders(comboToken) })
  const json = res.json || {}
  return { retcode: Number(json.retcode ?? -1), list: json?.data?.list || [] }
}

/**
 * 云绝区零签到
 *
 * 与云原神同一套判定：wallet 既是读取也是触发；发放凭据是「每日登陆奖励」弹窗，
 * 没有弹窗时按 send_freetime / free_time 增量判（二次读）。
 *
 * @param {{comboToken: string, pace?: boolean}} p
 * @returns {Promise<{status: 'signed'|'none'|'failed'|'ckExpired', message: string,
 *   freeMinutes?: number, playCard?: string}>}
 */
export async function signCloudZzz ({ comboToken, pace = true }) {
  const token = String(comboToken || '').trim()
  if (!isValidCombo(token)) {
    return { status: 'failed', message: '云绝区零 token 格式不对，请重新抓取 x-rpc-combo_token' }
  }

  const wallet = await getZzzWallet({ comboToken: token })
  if (wallet.retcode === -100) {
    return { status: 'ckExpired', message: '云绝区零 token 已失效，请重新抓取' }
  }
  if (wallet.retcode !== 0 || !wallet.data) {
    return { status: 'failed', message: ('钱包接口失败(' + wallet.retcode + ') ' + wallet.message).trim() }
  }

  const freeTime = Number(wallet.data?.free_time?.free_time || 0)
  const sendFree = Number(wallet.data?.free_time?.send_freetime || 0)
  const playCard = String(wallet.data?.play_card?.short_msg || '')
  const base = { freeMinutes: freeTime, playCard }

  const notify = await getZzzNotifications({ comboToken: token })
  const reward = notify.retcode === 0 ? parseDailyReward(notify.list) : { kind: 'none', num: 0, over: 0 }
  logger?.info('[Axiu-Plugin][签到] 云绝区零钱包 free_time=' + freeTime + ' send_freetime=' + sendFree +
    ' 通知=' + (notify.retcode === 0 ? notify.list.length : '失败(' + notify.retcode + ')'))

  if (reward.kind === 'granted' || reward.kind === 'capped') {
    const parts = ['获得 ' + reward.num + ' 分钟免费时长']
    if (reward.over > 0) parts.push('其中 ' + reward.over + ' 分钟因超出上限未到账')
    return { status: 'signed', message: '签到成功：' + parts.join('，'), ...base }
  }
  if (sendFree > 0) {
    return { status: 'signed', message: '签到成功：获得 ' + sendFree + ' 分钟免费时长', ...base }
  }

  // 弹窗没有、send_freetime 为 0：15 分钟可能已并进 free_time，二次读比差值
  if (freeTime < 600 && pace) await sleep(randomInt(3000, 6000))
  if (freeTime < 600) {
    const again = await getZzzWallet({ comboToken: token })
    const latest = Number(again.data?.free_time?.free_time || 0)
    const gained = Math.max(latest - freeTime, 0)
    logger?.info('[Axiu-Plugin][签到] 云绝区零二次读 free_time=' + latest + ' 增量=' + gained)
    if (again.retcode === 0 && gained > 0) {
      return { status: 'signed', message: '签到成功：获得 ' + gained + ' 分钟免费时长', freeMinutes: latest, playCard }
    }
  }

  return { status: 'none', message: '未获得免费时长（今天已签或已达上限）', ...base }
}