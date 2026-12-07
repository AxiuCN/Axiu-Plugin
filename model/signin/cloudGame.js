/**
 * 米哈游云游戏通用链路（云原神 / 云绝区零）
 *
 * 云游戏不认米游社 cookie，认的是 x-rpc-combo_token。combo_token 由通行证会话现换：
 *   webVerifyForGame（校验会话，按 game_biz）→ combo/granter/login/webLogin（拿 open_id + combo_token）
 *   → si = HMAC_SHA256("app_id=..&channel_id=..&combo_token=..&open_id=..", appKey) 小写 hex
 *   → x-rpc-combo_token: ai=..;ci=..;oi=..;ct=..;si=..;bi=<game_biz>
 *   → 钱包 wallet/get（既是读也是触发发放）→ 通知弹窗确认发放
 *
 * 参数来源：
 * - 云原神：.dsh/yunyuanshen-api 取证（app_id 4 / channel 1 / key d0d3a734...）
 * - 云绝区零：客户端 APK 取证 —— assets/server_env_config.json 的 nap_cn 生产条目
 *   （app_id 12 / channel_id 1 / app_key 8844b676f3268c082a56021d9f47a206），
 *   签名算法见 classes3.dex 的 Lp4/i0;->J 与 Lp4/H;->b（key 字母序拼接、去尾 &、HmacSHA256、小写 hex）
 */
import crypto from 'node:crypto'
import { requestJson, uuidV3, ltuidFromCookie } from './client.js'
import { buildStokenCookie } from '../../components/mysCookie.js'

/** passport 域的 app_id（webVerifyForGame 用，与云游戏 app_id 不是同一个） */
const PASSPORT_APP_ID = 'c76ync6mutq8'
const PASSPORT = 'https://passport-api.mihoyo.com/account/ma-cn-session/web'
/** combo / passport 域的 client_type（24 = CloudWebTouch） */
const COMBO_CLIENT_TYPE = '24'
const SDK_VERSION = '2.50.1'

/** 鉴权类失败码：换一份 cookie 还有救；其它码（风控 / 参数）换什么结果都一样 */
const AUTH_RETCODES = [-100, -114, -1001]

/**
 * 云游戏参数表
 *
 * walletHeaders 按游戏分别给：云原神用云游戏域那套头（实测可用），
 * 云绝区零用最小头（MihoyoBBSTools CloudZZZ 的做法：combo_token + 浏览器 UA 即可）。
 */
export const CLOUD_GAMES = {
  genshin: {
    key: 'genshin',
    name: '云原神',
    gameBiz: 'hk4e_cn',
    sdkHost: 'https://hk4e-sdk.mihoyo.com',
    loginPath: '/hk4e_cn/combo/granter/login/webLogin',
    comboAppId: 4,
    comboChannelId: 1,
    comboKey: 'd0d3a7342df2026a70f650b907800111',
    origin: 'https://ys.mihoyo.com',
    referer: 'https://ys.mihoyo.com/',
    miReferrer: 'https://ys.mihoyo.com/cloud/m/#/',
    walletUrl: 'https://api-cloudgame.mihoyo.com/hk4e_cg_cn/wallet/wallet/get',
    notifyUrl: 'https://api-cloudgame.mihoyo.com/hk4e_cg_cn/gamer/api/listNotifications?status=NotificationStatusUnread&type=NotificationTypePopup&is_sort=true',
    walletHeaders: (comboToken, deviceId) => ({
      'x-rpc-app_id': '4',
      'x-rpc-app_version': '7.2.0',
      'x-rpc-client_type': '18',
      'x-rpc-cg_game_biz': 'hk4e_cn',
      'x-rpc-op_biz': 'clgm_cn',
      'x-rpc-channel': 'mihoyo',
      'x-rpc-cps': 'touch_mihoyo',
      'x-rpc-language': 'zh-cn',
      'x-rpc-sys_version': 'Android 13',
      'x-rpc-device_id': deviceId,
      'x-rpc-combo_token': comboToken
    })
  },
  zzz: {
    key: 'zzz',
    name: '云绝区零',
    gameBiz: 'nap_cn',
    sdkHost: 'https://nap-sdk.mihoyo.com',
    loginPath: '/nap_cn/combo/granter/login/webLogin',
    comboAppId: 12,
    comboChannelId: 1,
    comboKey: '8844b676f3268c082a56021d9f47a206',
    origin: 'https://zzz.mihoyo.com',
    referer: 'https://zzz.mihoyo.com/',
    miReferrer: 'https://zzz.mihoyo.com/',
    walletUrl: 'https://cg-nap-api.mihoyo.com/nap_cn/cg/wallet/wallet/get',
    notifyUrl: 'https://cg-nap-api.mihoyo.com/nap_cn/cg/gamer/api/listNotifications?status=NotificationStatusUnread&type=NotificationTypePopup&is_sort=true',
    walletHeaders: (comboToken) => ({
      Accept: '*/*',
      Referer: 'https://app.mihoyo.com',
      'x-rpc-combo_token': comboToken,
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/99.0.4844.84 Safari/537.36'
    })
  }
}

/**
 * 取游戏配置
 * @param {string} gameKey 'genshin' | 'zzz'
 * @returns {object}
 */
export function resolveCloudGame (gameKey) {
  return CLOUD_GAMES[gameKey] || CLOUD_GAMES.genshin
}

/** 生成 uuid v4（设备 id 兜底） */
export function uuid4 () {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

/** 随机十六进制串 */
export function randomHex (n) {
  let out = ''
  for (let i = 0; i < n; i++) out += '0123456789abcdef'[(Math.random() * 16) | 0]
  return out
}

/**
 * 组装 x-rpc-combo_token
 * @param {string} gameKey
 * @param {{openId: string, comboToken: string}} p
 * @returns {string}
 */
export function buildComboTokenFor (gameKey, { openId, comboToken }) {
  const game = resolveCloudGame(gameKey)
  const raw = 'app_id=' + game.comboAppId + '&channel_id=' + game.comboChannelId +
    '&combo_token=' + comboToken + '&open_id=' + openId
  const si = crypto.createHmac('sha256', game.comboKey).update(raw).digest('hex')
  return 'ai=' + game.comboAppId + ';ci=' + game.comboChannelId + ';oi=' + openId +
    ';ct=' + comboToken + ';si=' + si + ';bi=' + game.gameBiz
}

/**
 * 校验通行证会话（拿到服务端下发的新 cookie）
 * @param {{ck: string, deviceId?: string, gameKey?: string}} p
 * @returns {Promise<{ok: boolean, retcode: number, cookie: string, userInfo: object|null}>}
 */
export async function verifyForGame ({ ck, deviceId = '', gameKey = 'genshin' }) {
  const game = resolveCloudGame(gameKey)
  const res = await requestJson(PASSPORT + '/webVerifyForGame', {
    method: 'POST',
    headers: {
      cookie: ck,
      origin: game.origin,
      referer: game.referer,
      'x-rpc-app_id': PASSPORT_APP_ID,
      'x-rpc-sdk_version': SDK_VERSION,
      'x-rpc-client_type': COMBO_CLIENT_TYPE,
      'x-rpc-lifecycle_id': randomHex(10),
      'x-rpc-mi_referrer': game.miReferrer,
      'x-rpc-device_id': deviceId || uuid4(),
      'x-rpc-game_biz': game.gameBiz,
      'x-rpc-channel': 'mihoyo',
      'x-rpc-language': 'zh-cn'
    }
  })
  const retcode = Number(res.json?.retcode ?? -1)
  const extra = (res.setCookie || []).map(item => String(item).split(';')[0]).filter(Boolean)
  const cookie = [ck, ...extra].filter(Boolean).join('; ')
  return { ok: retcode === 0, retcode, cookie, userInfo: res.json?.data?.user_info || null }
}

/**
 * 换取 combo_token
 * @param {{ck: string, deviceId?: string, gameKey?: string}} p
 * @returns {Promise<{ok: boolean, retcode: number, openId: string, comboToken: string, message: string}>}
 */
export async function webLogin ({ ck, deviceId = '', gameKey = 'genshin' }) {
  const game = resolveCloudGame(gameKey)
  const res = await requestJson(game.sdkHost + game.loginPath, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: ck,
      origin: game.origin,
      referer: game.referer,
      'x-rpc-client_type': COMBO_CLIENT_TYPE,
      'x-rpc-game_biz': game.gameBiz,
      'x-rpc-channel_id': String(game.comboChannelId),
      'x-rpc-mdk_version': '2.57.0',
      'x-rpc-device_id': deviceId || uuid4(),
      'x-rpc-channel': 'mihoyo',
      'x-rpc-language': 'zh-cn'
    },
    body: JSON.stringify({ app_id: game.comboAppId, channel_id: game.comboChannelId })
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
 * @param {{comboToken: string, deviceId?: string, gameKey?: string}} p
 * @returns {Promise<{retcode: number, data: object|null, message: string}>}
 */
export async function getWallet ({ comboToken, deviceId = '', gameKey = 'genshin' }) {
  const game = resolveCloudGame(gameKey)
  const res = await requestJson(game.walletUrl, { headers: game.walletHeaders(comboToken, deviceId) })
  const json = res.json || {}
  return { retcode: Number(json.retcode ?? -1), data: json.data || null, message: String(json.message || '') }
}

/**
 * 读云游戏弹窗通知（每日登录奖励的发放凭据）
 * @param {{comboToken: string, deviceId?: string, gameKey?: string}} p
 * @returns {Promise<{retcode: number, list: object[]}>}
 */
export async function getNotifications ({ comboToken, deviceId = '', gameKey = 'genshin' }) {
  const game = resolveCloudGame(gameKey)
  const res = await requestJson(game.notifyUrl, { headers: game.walletHeaders(comboToken, deviceId) })
  const json = res.json || {}
  return { retcode: Number(json.retcode ?? -1), list: json?.data?.list || [] }
}

/**
 * 解析「每日登陆奖励」弹窗
 *
 * 云游戏没有独立签到接口，每日免费时长是登录即发；发放凭据就是这条弹窗：
 *   {"num":15,"over_num":0,"msg":"每日登陆奖励","func_type":9}
 * over_num 是超出免费时长上限（600 分钟）没到账的部分。
 *
 * @param {object[]} list
 * @returns {{kind: 'granted'|'capped'|'none', num: number, over: number, message: string}}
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
    if (!/每日登[录陆]|登[录陆]奖励/.test(String(msg.msg || ''))) continue
    const num = Number(msg.num || 0)
    const over = Number(msg.over_num || 0)
    return { kind: over > 0 ? 'capped' : 'granted', num, over, message: String(msg.msg || '每日登陆奖励') }
  }
  return { kind: 'none', num: 0, over: 0, message: '' }
}

/** 等待若干毫秒 */
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))
/** 随机整数（含两端） */
const randomInt = (min, max) => min + Math.floor(Math.random() * (max - min + 1))

/**
 * 通行证 cookie 的候选顺序：账号 cookie → stoken cookie → 两者拼接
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
    list.push({ label: 'ck+stoken', cookie: ck + '; ' + stokenCk })
  }
  return list
}

/**
 * 云游戏签到（云原神 / 云绝区零通用）
 * @param {{gameKey: string, ck: string, stoken?: object|null, deviceId?: string, pace?: boolean}} p
 * @returns {Promise<{status: 'signed'|'none'|'failed'|'ckExpired', message: string,
 *   freeMinutes?: number, playCard?: string, coin?: number, credential?: string}>}
 */
export async function signCloudGame ({ gameKey = 'genshin', ck, stoken = null, deviceId = '', pace = true }) {
  const game = resolveCloudGame(gameKey)
  const device = deviceId || uuidV3('axiu-cloud-' + (stoken?.stuid || ltuidFromCookie(ck) || 'anonymous'))
  const variants = cookieVariants({ ck, stoken })

  let verified = { ok: false, retcode: -1, cookie: ck }
  let credential = variants[0].label
  for (const variant of variants) {
    verified = await verifyForGame({ ck: variant.cookie, deviceId: device, gameKey: game.key })
    credential = variant.label
    if (!AUTH_RETCODES.includes(verified.retcode)) break
  }

  if (!verified.ok && AUTH_RETCODES.includes(verified.retcode)) {
    return { status: 'ckExpired', message: '通行证会话失效(' + verified.retcode + '，凭据 ' + credential + ')', credential }
  }

  const loginCookie = verified.cookie || ck
  const login = await webLogin({ ck: loginCookie, deviceId: device, gameKey: game.key })
  if (!login.ok) {
    const expired = AUTH_RETCODES.includes(login.retcode)
    return {
      status: expired ? 'ckExpired' : 'failed',
      message: expired
        ? '登录状态失效(' + login.retcode + '，凭据 ' + credential + ')'
        : ('换 combo_token 失败(' + login.retcode + ') ' + login.message).trim(),
      credential
    }
  }

  let comboToken = buildComboTokenFor(game.key, { openId: login.openId, comboToken: login.comboToken })
  let wallet = await getWallet({ comboToken, deviceId: device, gameKey: game.key })

  if (wallet.retcode === -100) {
    const again = await webLogin({ ck: loginCookie, deviceId: device, gameKey: game.key })
    if (!again.ok) return { status: 'ckExpired', message: '云游戏凭据失效，重换失败', credential }
    comboToken = buildComboTokenFor(game.key, { openId: again.openId, comboToken: again.comboToken })
    wallet = await getWallet({ comboToken, deviceId: device, gameKey: game.key })
  }
  if (wallet.retcode !== 0 || !wallet.data) {
    return { status: 'failed', message: ('钱包接口失败(' + wallet.retcode + ') ' + wallet.message).trim() }
  }

  const freeTime = Number(wallet.data?.free_time?.free_time || 0)
  const playCard = String(wallet.data?.play_card?.short_msg || '')
  const coin = Number(wallet.data?.coin?.coin_num || 0)
  const sendFree = Number(wallet.data?.free_time?.send_freetime || 0)
  const notify = await getNotifications({ comboToken, deviceId: device, gameKey: game.key })
  const reward = notify.retcode === 0 ? parseDailyReward(notify.list) : { kind: 'none', num: 0, over: 0 }
  const base = { freeMinutes: freeTime, playCard, coin, credential }

  logger?.info('[Axiu-Plugin][签到] ' + game.name + '钱包 free_time=' + freeTime + ' send_freetime=' + sendFree +
    ' 通知=' + (notify.retcode === 0 ? notify.list.length : '失败(' + notify.retcode + ')'))
  if (reward.kind === 'none' && notify.retcode === 0 && notify.list.length) {
    const raw = notify.list[0]?.msg
    const text = typeof raw === 'string' ? raw : JSON.stringify(raw || {})
    logger?.info('[Axiu-Plugin][签到] ' + game.name + '未识别通知: ' + text.slice(0, 80))
  }

  if (reward.kind === 'granted' || reward.kind === 'capped') {
    const parts = ['获得 ' + reward.num + ' 分钟免费时长']
    if (reward.over > 0) parts.push('其中 ' + reward.over + ' 分钟因超出上限未到账')
    return { status: 'signed', message: '签到成功：' + parts.join('，'), ...base }
  }
  if (sendFree > 0) {
    return { status: 'signed', message: '签到成功：获得 ' + sendFree + ' 分钟免费时长', ...base }
  }

  if (freeTime < 600 && pace) await sleep(randomInt(3000, 6000))
  if (freeTime < 600) {
    const again = await getWallet({ comboToken, deviceId: device, gameKey: game.key })
    const latest = Number(again.data?.free_time?.free_time || 0)
    const gained = Math.max(latest - freeTime, 0)
    logger?.info('[Axiu-Plugin][签到] ' + game.name + '二次读 free_time=' + latest + ' 增量=' + gained)
    if (again.retcode === 0 && gained > 0) {
      return { status: 'signed', message: '签到成功：获得 ' + gained + ' 分钟免费时长', freeMinutes: latest, playCard, coin, credential }
    }
  }

  return { status: 'none', message: '未获得免费时长（今天已签或已达上限）', ...base }
}