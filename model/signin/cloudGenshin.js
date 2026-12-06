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
import { requestJson, uuidV3, ltuidFromCookie } from './client.js'
import { buildStokenCookie } from '../../components/mysCookie.js'

/** passport 域的 app_id（webVerifyForGame 用，与云游戏 app_id 不是同一个） */
const PASSPORT_APP_ID = 'c76ync6mutq8'
/** 云游戏 app_id / channel_id（webLogin body） */
export const COMBO_APP_ID = 4
export const COMBO_CHANNEL_ID = 1
/** x-rpc-combo_token 里 si 的 HMAC 密钥（combo-web 模块 68828） */
const COMBO_APP_KEY = 'd0d3a7342df2026a70f650b907800111'

/** 鉴权类失败码：换一份 cookie 还有救；其它码（风控 / 参数）换什么结果都一样 */
const AUTH_RETCODES = [-100, -114, -1001]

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
 * @param {{ck: string, deviceId?: string}} p
 *   deviceId - 设备号；传空才临时生成（服务端按设备维度风控，正式链路必须传稳定值）
 * @returns {Promise<{ok: boolean, retcode: number, cookie: string}>}
 */
export async function verifyForGame ({ ck, deviceId = '' }) {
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
      'x-rpc-device_id': deviceId || uuid4(),
      'x-rpc-game_biz': GAME_BIZ,
      'x-rpc-channel': 'mihoyo',
      'x-rpc-language': 'zh-cn'
    }
  })
  const retcode = Number(res.json?.retcode ?? -1)
  // 服务端会下发新 cookie（通行证会话），后面的 webLogin 必须带上，否则 -114 登录状态失效
  const extra = (res.setCookie || []).map(item => String(item).split(';')[0]).filter(Boolean)
  const cookie = [ck, ...extra].filter(Boolean).join('; ')
  return { ok: retcode === 0, retcode, cookie }
}

/**
 * 换取 combo_token
 * @param {{ck: string, deviceId?: string}} p
 * @returns {Promise<{ok: boolean, retcode: number, openId: string, comboToken: string, message: string}>}
 */
export async function webLogin ({ ck, deviceId = '' }) {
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
      'x-rpc-device_id': deviceId || uuid4(),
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
 * @param {{comboToken: string, deviceId?: string}} p
 * @returns {Promise<{retcode: number, data: object|null, message: string}>}
 */
export async function getWallet ({ comboToken, deviceId = '' }) {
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
      'x-rpc-device_id': deviceId || uuid4(),
      'x-rpc-combo_token': comboToken
    }
  })
  const json = res.json || {}
  return { retcode: Number(json.retcode ?? -1), data: json.data || null, message: String(json.message || '') }
}

/**
 * 读云游戏弹窗通知（每日登录奖励的发放凭据）
 * @param {{comboToken: string, deviceId?: string}} p
 * @returns {Promise<{retcode: number, list: object[]}>}
 */
export async function getNotifications ({ comboToken, deviceId = '' }) {
  const res = await requestJson(`${CLOUD_BASE}/gamer/api/listNotifications?status=NotificationStatusUnread&type=NotificationTypePopup&is_sort=true`, {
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
      'x-rpc-device_id': deviceId || uuid4(),
      'x-rpc-combo_token': comboToken
    }
  })
  const json = res.json || {}
  return { retcode: Number(json.retcode ?? -1), list: json?.data?.list || [] }
}

/**
 * 解析「每日登录奖励」弹窗
 *
 * 云原神的每日 15 分钟是**登录即发**，没有单独的签到接口；发放凭据就是这条弹窗通知：
 *   `{"num":15,"over_num":0,"type":2,"msg":"每日登录奖励","func_type":1}`
 * `over_num` 是超出免费时长上限（600 分钟）没到账的部分。
 *
 * @param {object[]} list 通知列表
 * @returns {{kind: 'granted'|'capped'|'none'|'unknown', num: number, over: number, message: string}}
 */
export function parseDailyReward (list = []) {
  for (const item of list) {
    let msg = item?.msg
    if (typeof msg === 'string') {
      try {
        msg = JSON.parse(msg)
      } catch {
        continue
      }
    }
    if (!msg || typeof msg !== 'object') continue
    // 线上文案是「每日登陆奖励」（登陆），历史抓包是「每日登录奖励」，两种都要认
    if (!/每日登[录陆]|登[录陆]奖励/.test(String(msg.msg || ''))) continue
    const num = Number(msg.num || 0)
    const over = Number(msg.over_num || 0)
    return {
      kind: over > 0 ? 'capped' : 'granted',
      num,
      over,
      message: String(msg.msg || '每日登录奖励')
    }
  }
  return { kind: 'none', num: 0, over: 0, message: '' }
}

/** 等待若干毫秒 */
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))
/** 随机整数（含两端） */
const randomInt = (min, max) => min + Math.floor(Math.random() * (max - min + 1))

/**
 * 通行证 cookie 的候选顺序
 *
 * 云·原神页面是「登录后由服务端下发 cookie」（见 `docs/account.md`），我们手上只有签到用的
 * 合成 cookie，因此按「账号 cookie → stoken cookie → 两者拼接」依次试，谁先被 passport 认下就用谁。
 *
 * @param {{ck: string, stoken?: object|null}} p
 * @returns {Array<{label: string, cookie: string}>}
 */
export function cookieVariants ({ ck, stoken = null }) {
  const list = [{ label: 'ck', cookie: ck }]
  const stokenCk = stoken?.stoken
    ? buildStokenCookie({ stuid: stoken.stuid || ltuidFromCookie(ck), stoken: stoken.stoken, mid: stoken.mid || '' })
    : ''
  if (stokenCk) {
    list.push({ label: 'stoken', cookie: stokenCk })
    list.push({ label: 'ck+stoken', cookie: `${ck}; ${stokenCk}` })
  }
  return list
}

/**
 * 云原神签到
 * @param {{ck: string, stoken?: object|null, deviceId?: string}} p
 *   stoken - stoken 条目（`{stuid, stoken, mid}`），用于在账号 cookie 被判失效时换凭据复试
 * @returns {Promise<{status: 'signed'|'none'|'failed'|'ckExpired', message: string, freeMinutes?: number,
 *   playCard?: string, coin?: number, credential?: string}>}
 */
export async function signCloudGenshin ({ ck, stoken = null, deviceId = '', pace = true }) {
  // 设备号按账号固定：服务端按设备维度风控，每次换新设备会被当成陌生设备
  const device = deviceId || uuidV3(`axiu-cloud-${stoken?.stuid || ltuidFromCookie(ck) || 'anonymous'}`)
  const variants = cookieVariants({ ck, stoken })

  // 会话校验：只在鉴权类失败时换下一份 cookie
  let verified = { ok: false, retcode: -1, cookie: ck }
  let credential = variants[0].label
  for (const variant of variants) {
    verified = await verifyForGame({ ck: variant.cookie, deviceId: device })
    credential = variant.label
    if (!AUTH_RETCODES.includes(verified.retcode)) break
  }

  if (!verified.ok && AUTH_RETCODES.includes(verified.retcode)) {
    return { status: 'ckExpired', message: `通行证会话失效(${verified.retcode}，凭据 ${credential})`, credential }
  }

  const loginCookie = verified.cookie || ck
  const login = await webLogin({ ck: loginCookie, deviceId: device })
  if (!login.ok) {
    const expired = AUTH_RETCODES.includes(login.retcode)
    return {
      status: expired ? 'ckExpired' : 'failed',
      message: expired
        ? `登录状态失效(${login.retcode}，凭据 ${credential})`
        : `换 combo_token 失败(${login.retcode}) ${login.message}`.trim(),
      credential
    }
  }

  const comboToken = buildComboToken({ openId: login.openId, comboToken: login.comboToken })
  let wallet = await getWallet({ comboToken, deviceId: device })

  // combo_token 失效时重新换一次
  if (wallet.retcode === -100) {
    const again = await webLogin({ ck: loginCookie, deviceId: device })
    if (!again.ok) return { status: 'ckExpired', message: '云游戏凭据失效，重换失败', credential }
    wallet = await getWallet({ comboToken: buildComboToken({ openId: again.openId, comboToken: again.comboToken }), deviceId: device })
  }
  if (wallet.retcode !== 0 || !wallet.data) {
    return { status: 'failed', message: `钱包接口失败(${wallet.retcode}) ${wallet.message}`.trim() }
  }

  const freeTime = Number(wallet.data?.free_time?.free_time || 0)
  const playCard = String(wallet.data?.play_card?.short_msg || '')
  const coin = Number(wallet.data?.coin?.coin_num || 0)
  const sendFree = Number(wallet.data?.free_time?.send_freetime || 0)

  // 弹窗通知是发放凭据；拿不到时按 send_freetime / free_time 的增量判
  const notify = await getNotifications({ comboToken, deviceId: device })
  const reward = notify.retcode === 0 ? parseDailyReward(notify.list) : { kind: 'none', num: 0, over: 0, message: '' }
  const base = { freeMinutes: freeTime, playCard, coin, credential }
  logger?.info('[Axiu-Plugin][签到] 云原神钱包 free_time=' + freeTime + ' send_freetime=' + sendFree +
    ' 通知=' + (notify.retcode === 0 ? notify.list.length : '失败(' + notify.retcode + ')'))
  // 有通知但没认出「每日登录奖励」时，把内容前 80 字打出来，便于判断是不是口径变了
  if (reward.kind === 'none' && notify.retcode === 0 && notify.list.length) {
    const raw = notify.list[0]?.msg
    const text = typeof raw === 'string' ? raw : JSON.stringify(raw || {})
    logger?.info('[Axiu-Plugin][签到] 云原神未识别通知: ' + text.slice(0, 80))
  }

  if (reward.kind === 'granted' || reward.kind === 'capped') {
    const parts = [`获得 ${reward.num} 分钟免费时长`]
    if (reward.over > 0) parts.push(`其中 ${reward.over} 分钟因超出上限未到账`)
    return { status: 'signed', message: `签到成功：${parts.join('，')}`, ...base }
  }

  if (sendFree > 0) {
    return { status: 'signed', message: `签到成功：获得 ${sendFree} 分钟免费时长`, ...base }
  }

  // 弹窗没有、send_freetime 也是 0，但不足 600 分钟：15 分钟可能已经并进 free_time 了。
  // 同 MHYY / MiyoQian：等 3-6 秒再读一次钱包，比 free_time 的差值。
  if (freeTime < 600 && pace) await sleep(randomInt(3000, 6000))
  if (freeTime < 600) {
    const again = await getWallet({ comboToken, deviceId: device })
    const latest = Number(again.data?.free_time?.free_time || 0)
    const gained = Math.max(latest - freeTime, 0)
    logger?.info('[Axiu-Plugin][签到] 云原神二次读 free_time=' + latest + ' 增量=' + gained)
    if (again.retcode === 0 && gained > 0) {
      return { status: 'signed', message: '签到成功：获得 ' + gained + ' 分钟免费时长', freeMinutes: latest, playCard, coin, credential }
    }
  }

  // 两次都没有增量：今天已领或已到上限
  return { status: 'none', message: '未获得免费时长（今天已签或已达上限）', ...base }
}
