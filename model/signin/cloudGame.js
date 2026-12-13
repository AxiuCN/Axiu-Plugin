/**
 * 米哈游云游戏链路（当前只启用云原神）
 *
 * 云游戏不认米游社 cookie，认的是 x-rpc-combo_token。combo_token 由通行证会话现换：
 *   webVerifyForGame（校验会话，按 game_biz）→ combo/granter/login/webLogin（拿 open_id + combo_token）
 *   → si = HMAC_SHA256("app_id=..&channel_id=..&combo_token=..&open_id=..", appKey) 小写 hex
 *   → x-rpc-combo_token: ai=..;ci=..;oi=..;ct=..;si=..;bi=<game_biz>
 *   → 钱包 wallet/get（既是读也是触发发放）→ 通知弹窗确认发放
 *
 * 参数来源：
 * - 云原神：.dsh/yunyuanshen-api 取证（app_id 4 / channel 1 / key d0d3a734...）
 * - 云绝区零：已完成客户端取证（app_id 12 / channel 1 / appKey 8844b6… / v2-login 需 mdk token），
 *   但换票所需凭据无法从通行证会话派生，判定不可自动化，本期未启用；结论见 docs/模块-签到.md 8.4.1。
 */
import crypto from 'node:crypto'
import { requestJson, uuidV3, ltuidFromCookie } from './client.js'
import {
  mergeCookies,
  cookieFromSetCookie,
  createCloudQrWeb,
  confirmCloudQrByStoken,
  queryCloudQrWeb,
  CLOUD_AUTH_GAMES
} from '../cloudAuth.js'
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
 * walletHeaders 每个游戏一套：云原神用云游戏域那套头（实测可用）。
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
  // 云绝区零：每天一次 15 分钟，和云原神同构；没有弹窗通知，只能按「send_freetime / 二次读差值」判发
  zzz: {
    key: 'zzz',
    name: '云绝区零',
    gameBiz: 'nap_cn',
    sdkHost: 'https://nap-sdk.mihoyo.com',
    loginPath: '/nap_cn/combo/granter/login/webLogin',
    comboAppId: 12,
    comboChannelId: 1,
    comboKey: '8844b676f3268c082a56021d9f47a206',
    origin: '',
    referer: '',
    miReferrer: '',
    walletUrl: 'https://cg-nap-api.mihoyo.com/nap_cn/cg/wallet/wallet/get?cost_method=0&get_type=0',
    notifyUrl: '',
    walletHeaders: (comboToken, deviceId) => ({
      accept: 'application/json',
      'x-rpc-combo_token': comboToken,
      'x-rpc-client_type': '2',
      'x-rpc-app_version': '3.3.0',
      'x-rpc-cg_game_biz': 'nap_cn',
      'x-rpc-op_biz': 'clgm_nap-cn',
      'x-rpc-device_id': deviceId
    })
  }
}

/**
 * 取游戏配置
 * @param {string} gameKey 'genshin'（未来加游戏时在这里注册）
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
      ...(game.origin ? { origin: game.origin } : {}),
      ...(game.referer ? { referer: game.referer } : {}),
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
  // 服务端会重复下发同名 cookie（aliyungf_tc 这类每响应一个值），直接拼接会出现两份同名字段；
  // 与授权链路一致，按名去重（后下发的覆盖先前的）
  const cookie = mergeCookies(ck, ...(res.setCookie || []).map(item => String(item).split(';')[0]))
  return { ok: retcode === 0, retcode, cookie, userInfo: res.json?.data?.user_info || null }
}

/**
 * 换取 combo_token
 * @param {{ck: string, deviceId?: string, gameKey?: string}} p
 * @returns {Promise<{ok: boolean, retcode: number, openId: string, comboToken: string, message: string}>}
 */
export async function webLogin ({ ck, deviceId = '', gameKey = 'genshin', clientType = COMBO_CLIENT_TYPE }) {
  const game = resolveCloudGame(gameKey)
  const res = await requestJson(game.sdkHost + game.loginPath, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: ck,
      ...(game.origin ? { origin: game.origin } : {}),
      ...(game.referer ? { referer: game.referer } : {}),
      'x-rpc-client_type': clientType,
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
 * 自动换票：用已存 v2 stoken 自扫自的登录码，换出 combo 信封
 *
 * 顺序与取证口径见 model/cloudAuth.js 的「自动凭据」注释。这条链**不调用**
 * webVerifyForGame —— stoken 在那里会被判 -100，正是先前判「换不出票」的原因。
 *
 * @param {{gameKey?: string, stuid: string, stoken: string, mid: string, deviceId?: string}} p
 * @returns {Promise<{ok: boolean, token?: string, stage: string, reason: string, retcode: number, message: string}>}
 */
export async function fetchAutoComboToken ({ gameKey = 'genshin', stuid, stoken, mid, deviceId }) {
  const auth = CLOUD_AUTH_GAMES[gameKey]
  const fail = (stage, reason, message, retcode = 0) => ({ ok: false, stage, reason, message, retcode })
  if (!auth) return fail('precheck', 'unsupported', '该游戏未接入自动凭据')
  if (!stuid || !stoken || !/^v2_/.test(stoken) || !mid) return fail('precheck', 'credentials', '缺少可用的 stoken / mid')
  const device = deviceId || signinDeviceId(stuid)

  const created = await createCloudQrWeb({ deviceId: device, appId: auth.appId, biz: auth.biz })
  if (!created.ok || !created.ticket) return fail('create', 'response', '建码失败(' + created.retcode + ')', created.retcode)

  const confirmed = await confirmCloudQrByStoken({ ticket: created.ticket, stuid, stoken, mid, deviceId: device })
  if (!confirmed.ok) return fail(confirmed.stage, confirmed.reason, confirmed.message, confirmed.retcode)

  const queried = await queryCloudQrWeb({ ticket: created.ticket, deviceId: device, appId: auth.appId, biz: auth.biz })
  if (!queried.ok) return fail('query', 'response', queried.message, queried.retcode)
  if (queried.realname) return fail('query', 'realname', '账号需要先完成实名')
  if (queried.status !== 'Confirmed') return fail('query', 'response', '扫码状态异常(' + (queried.status || '空') + ')')

  const session = cookieFromSetCookie(queried.setCookie)
  if (!session) return fail('query', 'response', '没有拿到会话 cookie')
  // 归属校验：服务端下发的 account_id 必须是本人，否则等于拿到了别人的会话
  const owner = /(?:^|[;&]\s*)(?:account_id_v2|ltuid_v2|account_id|ltuid)=(\d+)/i.exec(session)
  if (owner && owner[1] !== String(stuid)) return fail('query', 'credentials', '会话账号与 stuid 不一致')

  const login = await webLogin({ ck: session, deviceId: device, gameKey, clientType: '22' })
  if (!login.ok) {
    return fail('combo', AUTH_RETCODES.includes(login.retcode) ? 'credentials' : 'response',
      ('换票失败(' + login.retcode + ') ' + login.message).trim(), login.retcode)
  }
  return {
    ok: true,
    stage: 'combo',
    reason: '',
    retcode: 0,
    message: '',
    token: buildComboTokenFor(gameKey, { openId: login.openId, comboToken: login.comboToken })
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
export async function getNotifications ({ comboToken, deviceId = '', gameKey = 'genshin', status = 'NotificationStatusUnread' }) {
  const game = resolveCloudGame(gameKey)
  // 只有云原神有弹窗通知；其余游戏按钱包字段判发，不请求
  if (!game.notifyUrl) return { retcode: -1, list: [] }
  const url = game.notifyUrl.replace(/status=[^&]*/, 'status=' + status)
  const res = await requestJson(url, { headers: game.walletHeaders(comboToken, deviceId) })
  const json = res.json || {}
  return { retcode: Number(json.retcode ?? -1), list: json?.data?.list || [] }
}

/** 每日重置点（东八区 04:00）——米游社的「今天」从这里起算 */
export const DAILY_RESET_HOUR = 4

/**
 * 当前所在的「签到周期」起点（东八区 04:00）
 *
 * 例：东八区 12-09 02:00 仍属于 12-08 04:00 开始的周期；12-09 04:00 起进入新周期。
 * @param {Date} [now] 当前时间
 * @returns {Date} 周期起点
 */
export function periodStart (now = new Date()) {
  const shifted = new Date(now.getTime() + 8 * 3600 * 1000)
  if (shifted.getUTCHours() < DAILY_RESET_HOUR) shifted.setUTCDate(shifted.getUTCDate() - 1)
  const y = shifted.getUTCFullYear()
  const m = shifted.getUTCMonth()
  const d = shifted.getUTCDate()
  // Date.UTC(...,4) 是 UTC 04:00，减去 8 小时即东八区 04:00
  return new Date(Date.UTC(y, m, d, DAILY_RESET_HOUR) - 8 * 3600 * 1000)
}

/** 这条通知是不是「每日登陆奖励」（两种文案、func_type 都见过，任一命中即可） */
function isDailyReward (msg) {
  if (!msg || typeof msg !== 'object') return false
  return Number(msg.func_type) === 9 || /每日登[录陆]/.test(String(msg.msg || ''))
}

/**
 * 在通知列表（已读 + 未读）里找**本周期内**已经发放的每日登陆奖励
 *
 * 云原神的每日 15 分钟在周期内只发一次；发过之后弹窗会变「已读」，只查未读永远看不到，
 * 所以要把两个列表合起来、按 04:00 周期比对 created_at。
 *
 * @param {object[]} list 通知列表（已读/未读混合）
 * @param {Date} [now] 当前时间
 * @returns {{granted: boolean, num: number, at: number|null}}
 */
export function findGrantInPeriod (list = [], now = new Date()) {
  const start = periodStart(now).getTime()
  const end = start + 24 * 3600 * 1000
  for (const item of list) {
    let msg = item?.msg
    if (typeof msg === 'string') {
      try { msg = JSON.parse(msg) } catch { continue }
    }
    if (!isDailyReward(msg)) continue
    const at = Number(item?.created_at) * 1000
    if (!at || at < start || at >= end) continue
    const num = Number(msg.num) || 0
    if (num <= 0) continue
    // over_num 与 num 在同一条弹窗里：弹窗变「已读」后未读列表看不到它，
    // 只从 parseDailyReward(未读) 取就会有 num 没 over（报告少写「其中 X 分钟未到账」）
    return { granted: true, num, over: Number(msg.over_num) || 0, at }
  }
  return { granted: false, num: 0, over: 0, at: null }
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
 * 签到链的设备号：按米游社账号（stuid）派生
 *
 * 与授权链的 `cloudAuth.cloudDeviceId()`（按 QQ、前缀 `axiu-cloud-web-`）**刻意不同**：
 * 授权发生在扫码之前，那时还拿不到 stuid，只能用 QQ。两边设备号不一致已被实测证明
 * 不影响云原神签到（`加时长` 报告就出自这条链），**不要为了「统一」改这里**——
 * 改了等于给所有已授权账号换一次设备指纹。口径见 docs/模块-签到.md。
 * @param {string|number} [stuid] 米游社账号 id
 * @returns {string} uuid v3
 */
export function signinDeviceId (stuid) {
  return uuidV3('axiu-cloud-' + (stuid || 'anonymous'))
}

/**
 * 取一份能用的 combo 信封
 *
 * 顺序：自动凭据（有 stoken 时）→ 旧扫码会话（ck / stoken cookie 变体）。
 * 自动凭据失败不直接判死——旧会话还活着的话仍然能签。
 * @param {{gameKey: string, ck: string, stoken: object|null, deviceId: string, auto: object|null}} p
 * @returns {Promise<{ok: boolean, token: string, credential: string, reason: string, message: string, retcode: number}>}
 */
async function acquireComboToken ({ gameKey, ck, stoken, deviceId, auto }) {
  const autoRes = auto
    ? await fetchAutoComboToken({ gameKey, stuid: auto.stuid, stoken: auto.stoken, mid: auto.mid, deviceId })
    : null
  if (autoRes?.ok) return { ok: true, token: autoRes.token, credential: 'auto', reason: '', message: '', retcode: 0 }

  // 自动链没有可用凭据（或没给 auto）时才回落手工扫码会话：
  // 两条都没有就必须判掉，否则 cookieVariants 会拿空 cookie 白打一轮接口
  if (!ck && !stoken?.stoken) {
    return {
      ok: false,
      token: '',
      credential: 'none',
      reason: autoRes?.reason || 'credentials',
      message: autoRes?.message || '没有可用的云游戏凭据',
      retcode: autoRes?.retcode || 0
    }
  }

  const variants = cookieVariants({ ck, stoken })
  let verified = { ok: false, retcode: -1, cookie: ck }
  let credential = variants[0].label
  for (const variant of variants) {
    verified = await verifyForGame({ ck: variant.cookie, deviceId, gameKey })
    credential = variant.label
    if (!AUTH_RETCODES.includes(verified.retcode)) break
  }
  if (!verified.ok && AUTH_RETCODES.includes(verified.retcode)) {
    return {
      ok: false, token: '', credential, reason: 'credentials', retcode: verified.retcode,
      message: '通行证会话失效(' + verified.retcode + '，凭据 ' + credential + ')'
    }
  }

  const login = await webLogin({ ck: verified.cookie || ck, deviceId, gameKey })
  if (!login.ok) {
    const expired = AUTH_RETCODES.includes(login.retcode)
    return {
      ok: false, token: '', credential,
      reason: expired ? 'credentials' : 'response',
      retcode: login.retcode,
      message: expired
        ? '登录状态失效(' + login.retcode + '，凭据 ' + credential + ')'
        : ('换 combo_token 失败(' + login.retcode + ') ' + login.message).trim()
    }
  }
  return {
    ok: true, credential, reason: '', message: '', retcode: 0,
    token: buildComboTokenFor(gameKey, { openId: login.openId, comboToken: login.comboToken })
  }
}

/**
 * 云游戏签到（当前只启用云原神）
 *
 * 凭据来源两条：① 自动凭据（stoken 自扫描，2026-12-14 起）② 旧的手工扫码会话。
 * 当天第二次起直接用存下的 combo 信封；钱包回 -100 才重取一次。
 *
 * @param {{gameKey: string, ck?: string, stoken?: object|null, deviceId?: string, pace?: boolean,
 *   auto?: {stuid: string, stoken: string, mid: string}|null, cachedToken?: string}} p
 * @returns {Promise<{status: 'signed'|'none'|'failed'|'ckExpired', message: string,
 *   freeMinutes?: number, playCard?: string, coin?: number, credential?: string, token?: string}>}
 */
export async function signCloudGame ({
  gameKey = 'genshin', ck = '', stoken = null, deviceId = '', pace = true, auto = null, cachedToken = ''
}) {
  const game = resolveCloudGame(gameKey)
  const device = deviceId || signinDeviceId(stoken?.stuid || auto?.stuid || ltuidFromCookie(ck))

  // 存下来的信封先试：换票一次要打 5 个请求，能复用就别重换
  let acquired = cachedToken
    ? { ok: true, token: cachedToken, credential: 'cache', reason: '', message: '', retcode: 0 }
    : await acquireComboToken({ gameKey, ck, stoken, deviceId: device, auto })
  if (!acquired.ok) {
    return {
      status: acquired.reason === 'credentials' ? 'ckExpired' : 'failed',
      message: acquired.message,
      credential: acquired.credential,
      retcode: acquired.retcode
    }
  }

  let comboToken = acquired.token
  let wallet = await getWallet({ comboToken, deviceId: device, gameKey: game.key })

  if (wallet.retcode === -100) {
    // 信封过期（含缓存过期）：不带缓存重取一次
    acquired = await acquireComboToken({ gameKey, ck, stoken, deviceId: device, auto })
    if (!acquired.ok) {
      return {
        status: acquired.reason === 'credentials' ? 'ckExpired' : 'failed',
        message: acquired.message,
        credential: acquired.credential,
        retcode: acquired.retcode
      }
    }
    comboToken = acquired.token
    wallet = await getWallet({ comboToken, deviceId: device, gameKey: game.key })
  }
  if (wallet.retcode !== 0 || !wallet.data) {
    return {
      status: 'failed',
      message: ('钱包接口失败(' + wallet.retcode + ') ' + wallet.message).trim(),
      credential: acquired.credential,
      token: comboToken
    }
  }
  const credential = acquired.credential

  const freeTime = Number(wallet.data?.free_time?.free_time || 0)
  const playCard = String(wallet.data?.play_card?.short_msg || '')
  const coin = Number(wallet.data?.coin?.coin_num || 0)
  const sendFree = Number(wallet.data?.free_time?.send_freetime || 0)
  const notify = await getNotifications({ comboToken, deviceId: device, gameKey: game.key })
  const readList = await getNotifications({ comboToken, deviceId: device, gameKey: game.key, status: 'NotificationStatusRead' })
  const reward = notify.retcode === 0 ? parseDailyReward(notify.list) : { kind: 'none', num: 0, over: 0 }
  // 未读弹窗为空不代表没发：发过之后弹窗会变「已读」，必须两个列表合起来按 04:00 周期判断
  const periodGrant = notify.retcode === 0
    ? findGrantInPeriod([...(notify.list || []), ...(readList.list || [])])
    : { granted: false, num: 0, at: null }
  const base = { freeMinutes: freeTime, playCard, coin, credential, token: comboToken }

  logger?.info('[Axiu-Plugin][签到] ' + game.name + '钱包 free_time=' + freeTime + ' send_freetime=' + sendFree +
    ' 通知=' + (notify.retcode === 0 ? notify.list.length : '失败(' + notify.retcode + ')'))
  if (reward.kind === 'none' && notify.retcode === 0 && notify.list.length) {
    const raw = notify.list[0]?.msg
    const text = typeof raw === 'string' ? raw : JSON.stringify(raw || {})
    logger?.info('[Axiu-Plugin][签到] ' + game.name + '未识别通知: ' + text.slice(0, 80))
  }

  if (periodGrant.granted) {
    const over = Number(periodGrant.over ?? reward.over) || 0
    const parts = ['获得 ' + periodGrant.num + ' 分钟免费时长']
    if (over > 0) parts.push('其中 ' + over + ' 分钟因超出上限未到账')
    logger?.info('[Axiu-Plugin][签到] ' + game.name + '本周期已发放 ' + periodGrant.num + ' 分钟（通知记录）')
    return { status: 'signed', message: '签到成功：' + parts.join('，'), gainMinutes: periodGrant.num, ...base }
  }
  if (sendFree > 0) {
    return { status: 'signed', message: '签到成功：获得 ' + sendFree + ' 分钟免费时长', gainMinutes: sendFree, ...base }
  }


  if (freeTime < 600 && pace) await sleep(randomInt(3000, 6000))
  if (freeTime < 600) {
    const again = await getWallet({ comboToken, deviceId: device, gameKey: game.key })
    const latest = Number(again.data?.free_time?.free_time || 0)
    const gained = Math.max(latest - freeTime, 0)
    logger?.info('[Axiu-Plugin][签到] ' + game.name + '二次读 free_time=' + latest + ' 增量=' + gained)
    if (again.retcode === 0 && gained > 0) {
      return { status: 'signed', message: '签到成功：获得 ' + gained + ' 分钟免费时长', gainMinutes: gained, freeMinutes: latest, playCard, coin, credential, token: comboToken }
    }
  }

  return { status: 'none', message: '今天未观测到免费时长发放（需在云游戏中登录一次）', ...base }
}