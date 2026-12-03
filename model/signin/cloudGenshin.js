/**
 * 云原神签到（云游戏）
 *
 * 云游戏不认米游社 cookie，认的是 `x-rpc-combo_token`。combo_token 可以由米游社
 * 通行证 cookie 现换（不需要用户抓包）：
 *   webVerifyForGame（校验会话）→ combo/granter/login/webLogin（拿 open_id + combo_token）
 *   → si = HMAC_SHA256(app_id=4&channel_id=1&combo_token=..&open_id=.., COMBO_APP_KEY)
 * 算法与常量取自 `.dsh/yunyuanshen-api`（真实抓包 + 前端 bundle 复核）。
 *
 * 本次只做 `hk4e_cn`（云原神）；云绝区零的 app_id/SDK 域未取证，留参数位不做。
 */
import crypto from 'node:crypto'
import { requestJson } from './client.js'

/** passport 域的 app_id（webVerifyForGame 用，与云游戏 app_id 不是同一个） */
const PASSPORT_APP_ID = 'c76ync6mutq8'
/** 云游戏 app_id / channel_id（webLogin body） */
export const COMBO_APP_ID = 4
export const COMBO_CHANNEL_ID = 1
/** x-rpc-combo_token 里 si 的 HMAC 密钥（combo-web 模块 68828） */
const COMBO_APP_KEY = 'd0d3a7342df2026a70f650b907800111'

const GAME_BIZ = 'hk4e_cn'
const CLOUD_BASE = 'https://api-cloudgame.mihoyo.com/hk4e_cg_cn'
const CLOUD_APP_VERSION = '7.2.0'
/** combo / passport 域的 client_type（24 = CloudWebTouch） */
const COMBO_CLIENT_TYPE = '24'
/** cloudgame 域的 client_type（18 = WebTouch） */
const CLOUD_CLIENT_TYPE = '18'

/**
 * 生成 uuid v4（设备 id）
 * @returns {string}
 */
export function uuid4 () {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

/**
 * 随机十六进制串
 * @param {number} n
 * @returns {string}
 */
export function randomHex (n) {
  let out = ''
  for (let i = 0; i < n; i++) out += '0123456789abcdef'[(Math.random() * 16) | 0]
  return out
}

/**
 * 组装 `x-rpc-combo_token`
 * @param {{openId: string, comboToken: string, appId?: number, channelId?: number, gameBiz?: string}} p
 * @returns {string}
 */
export function buildComboToken ({ openId, comboToken, appId = COMBO_APP_ID, channelId = COMBO_CHANNEL_ID, gameBiz = GAME_BIZ }) {
  const raw = `app_id=${appId}&channel_id=${channelId}&combo_token=${comboToken}&open_id=${openId}`
  const si = crypto.createHmac('sha256', COMBO_APP_KEY).update(raw).digest('hex')
  return `ai=${appId};ci=${channelId};oi=${openId};ct=${comboToken};si=${si};bi=${gameBiz}`
}

/**
 * 校验通行证会话（拿到服务端下发的新 cookie）
 * @param {{ck: string}} p
 * @returns {Promise<{ok: boolean, retcode: number, cookie: string}>}
 */
export async function verifyForGame ({ ck }) {
  const res = await requestJson('https://passport-api.mihoyo.com/account/ma-cn-session/web/webVerifyForGame', {
    method: 'POST',
    headers: {
      cookie: ck,
      origin: 'https://ys.mihoyo.com',
      referer: 'https://ys.mihoyo.com/',
      'x-rpc-app_id': PASSPORT_APP_ID,
      'x-rpc-sdk_version': '2.50.1',
      'x-rpc-client_type': COMBO_CLIENT_TYPE,
      'x-rpc-lifecycle_id': randomHex(10),
      'x-rpc-mi_referrer': 'https://ys.mihoyo.com/cloud/m/#/',
      'x-rpc-device_id': uuid4(),
      'x-rpc-game_biz': GAME_BIZ,
      'x-rpc-channel': 'mihoyo',
      'x-rpc-language': 'zh-cn'
    }
  })
  const retcode = Number(res.json?.retcode ?? -1)
  return { ok: retcode === 0, retcode, cookie: ck }
}

/**
 * 换取 combo_token
 * @param {{ck: string}} p
 * @returns {Promise<{ok: boolean, retcode: number, openId: string, comboToken: string, message: string}>}
 */
export async function webLogin ({ ck }) {
  const res = await requestJson(`https://hk4e-sdk.mihoyo.com/${GAME_BIZ}/combo/granter/login/webLogin`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: ck,
      origin: 'https://ys.mihoyo.com',
      referer: 'https://ys.mihoyo.com/',
      'x-rpc-client_type': COMBO_CLIENT_TYPE,
      'x-rpc-game_biz': GAME_BIZ,
      'x-rpc-channel_id': String(COMBO_CHANNEL_ID),
      'x-rpc-mdk_version': '2.57.0',
      'x-rpc-device_id': uuid4(),
      'x-rpc-channel': 'mihoyo',
      'x-rpc-language': 'zh-cn'
    },
    body: JSON.stringify({ app_id: COMBO_APP_ID, channel_id: COMBO_CHANNEL_ID })
  })
  const json = res.json || {}
  const openId = String(json?.data?.open_id || '')
  const comboToken = String(json?.data?.combo_token || '')
  return {
    ok: Number(json.retcode) === 0 && !!openId && !!comboToken,
    retcode: Number(json.retcode ?? -1),
    openId,
    comboToken,
    message: String(json.message || '')
  }
}

/**
 * 读云游戏钱包（签到接口）
 * @param {{comboToken: string}} p
 * @returns {Promise<{retcode: number, data: object|null, message: string}>}
 */
export async function getWallet ({ comboToken }) {
  const res = await requestJson(`${CLOUD_BASE}/wallet/wallet/get`, {
    headers: {
      'x-rpc-app_id': String(COMBO_APP_ID),
      'x-rpc-app_version': CLOUD_APP_VERSION,
      'x-rpc-client_type': CLOUD_CLIENT_TYPE,
      'x-rpc-cg_game_biz': GAME_BIZ,
      'x-rpc-op_biz': 'clgm_cn',
      'x-rpc-channel': 'mihoyo',
      'x-rpc-cps': 'touch_mihoyo',
      'x-rpc-language': 'zh-cn',
      'x-rpc-sys_version': 'Android 13',
      'x-rpc-device_id': uuid4(),
      'x-rpc-combo_token': comboToken
    }
  })
  const json = res.json || {}
  return { retcode: Number(json.retcode ?? -1), data: json.data || null, message: String(json.message || '') }
}

/** 等待若干毫秒 */
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

/**
 * 云原神签到
 * @param {{ck: string}} p
 * @returns {Promise<{status: 'signed'|'none'|'failed'|'ckExpired', message: string, freeMinutes?: number, playCard?: string, coin?: number}>}
 */
export async function signCloudGenshin ({ ck }) {
  await verifyForGame({ ck })
  const login = await webLogin({ ck })
  if (!login.ok) {
    const expired = login.retcode === -100 || login.retcode === -1001
    return {
      status: expired ? 'ckExpired' : 'failed',
      message: expired ? '通行证凭据失效' : `换 combo_token 失败(${login.retcode}) ${login.message}`.trim()
    }
  }

  const comboToken = buildComboToken({ openId: login.openId, comboToken: login.comboToken })
  let wallet = await getWallet({ comboToken })

  // combo_token 失效时重新换一次
  if (wallet.retcode === -100) {
    const again = await webLogin({ ck })
    if (!again.ok) return { status: 'ckExpired', message: '云游戏凭据失效，重换失败' }
    wallet = await getWallet({ comboToken: buildComboToken({ openId: again.openId, comboToken: again.comboToken }) })
  }
  if (wallet.retcode !== 0 || !wallet.data) {
    return { status: 'failed', message: `钱包接口失败(${wallet.retcode}) ${wallet.message}`.trim() }
  }

  const freeTime = Number(wallet.data?.free_time?.free_time || 0)
  const playCard = String(wallet.data?.play_card?.short_msg || '')
  const coin = Number(wallet.data?.coin?.coin_num || 0)
  let send = Number(wallet.data?.free_time?.send_freetime || 0)

  // 首次查询没给发放量时，隔几秒再查一次看有没有涨
  if (!send && freeTime < 600) {
    await sleep(3000)
    const second = await getWallet({ comboToken })
    const freeTime2 = Number(second.data?.free_time?.free_time || 0)
    send = Math.max(0, freeTime2 - freeTime)
  }

  return {
    status: send > 0 ? 'signed' : 'none',
    message: send > 0 ? `签到成功，已获得 ${send} 分钟免费时长` : '未获得免费时长（可能今天已签或已达上限）',
    freeMinutes: freeTime,
    playCard,
    coin
  }
}
