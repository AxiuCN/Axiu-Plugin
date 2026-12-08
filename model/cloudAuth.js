/**
 * 云原神授权（扫码）—— 拿到能过 webVerifyForGame 的网页会话
 *
 * 背景：云原神的 combo_token 由 passport 的 webVerifyForGame -> webLogin 换出，
 * 而这两个接口认的是「网页登录会话」，不是 stoken / cookie_token（实测 verifyCookieToken 认、
 * webVerifyForGame 一律 -100）。所以走一次「云原神 app_id 的扫码登录」拿会话 cookie：
 *   createQRLogin(app_id=c76ync6mutq8, client_type=24) -> 用户扫码 -> queryQRLoginStatus
 *   -> tokens[] / Set-Cookie 组装候选 cookie -> 逐个试 webVerifyForGame
 * 会话 cookie 存 data/cloud/<QQ>.yaml（见 model/cloudStore.js），签到直接复用。
 */
import crypto from 'node:crypto'
import { requestJson, uuidV3 } from './signin/client.js'

/** 云·原神在 passport 域的 app_id / 客户端类型（与 .dsh/yunyuanshen-api 取证一致） */
export const CLOUD_APP_ID = 'c76ync6mutq8'
export const CLOUD_CLIENT_TYPE = '24'
const SDK_VERSION = '2.50.1'
const GAME_BIZ = 'hk4e_cn'

const PASSPORT = 'https://passport-api.mihoyo.com'

/** 随机 hex（lifecycle_id） */
function randomHex (n) {
  let out = ''
  for (let i = 0; i < n; i++) out += '0123456789abcdef'[Math.floor(Math.random() * 16)]
  return out
}

/**
 * 授权链的设备号（建码 / 轮询 / 校验会话 / 首次换票都用它）
 *
 * 入参是 **QQ 号**，不是 stuid：授权发生在扫码之前，那时还不知道米游社账号。
 * 因此它与签到链的 `cloudGame.signinDeviceId(stuid)`（前缀 `axiu-cloud-`）**不同**，
 * 这是刻意的：两边用不同设备号已被实测证明不影响云原神签到，换掉等于给已授权账号
 * 换一次设备指纹。口径与证据见 docs/模块-签到.md。
 * @param {string|number} qq QQ 号
 * @returns {string} uuid v3
 */
export function cloudDeviceId (qq) {
  return uuidV3('axiu-cloud-web-' + (qq || 'anonymous'))
}

/** 公共请求头 */
function baseHeaders (deviceId) {
  return {
    'content-type': 'application/json',
    origin: 'https://ys.mihoyo.com',
    referer: 'https://ys.mihoyo.com/',
    'x-rpc-app_id': CLOUD_APP_ID,
    'x-rpc-sdk_version': SDK_VERSION,
    'x-rpc-client_type': CLOUD_CLIENT_TYPE,
    'x-rpc-lifecycle_id': randomHex(10),
    'x-rpc-mi_referrer': 'https://ys.mihoyo.com/cloud/m/#/',
    'x-rpc-device_id': deviceId,
    'x-rpc-game_biz': GAME_BIZ,
    'x-rpc-channel': 'mihoyo',
    'x-rpc-language': 'zh-cn'
  }
}

/**
 * Set-Cookie 数组 -> cookie 串（只要 name=value）
 * @param {string[]} list
 * @returns {string}
 */
export function cookieFromSetCookie (list = []) {
  // 服务端会下发同名覆盖和空值清 cookie（如 `ltoken=;`），这里按名去重、丢空值，避免存档里出现两份
  const map = new Map()
  for (const item of list) {
    const pair = String(item || '').split(';')[0].trim()
    if (!pair || !pair.includes('=')) continue
    const cut = pair.indexOf('=')
    const key = pair.slice(0, cut).trim()
    const value = pair.slice(cut + 1).trim()
    if (key && value) map.set(key, value)
  }
  return [...map.entries()].map(([key, value]) => key + '=' + value).join('; ')
}

/**
 * 合并多个 cookie 串：按名去重（后面的覆盖前面的）、丢掉空值
 *
 * 服务端会在不同响应里重复下发同名 cookie（WAF 的 aliyungf_tc 一次一个值），
 * 直接 join 会让存档里出现两份同名项。
 *
 * @param {...string} parts
 * @returns {string}
 */
export function mergeCookies (...parts) {
  const map = new Map()
  for (const part of parts) {
    for (const segment of String(part || '').split(';')) {
      const text = segment.trim()
      if (!text || !text.includes('=')) continue
      const cut = text.indexOf('=')
      const key = text.slice(0, cut).trim()
      const value = text.slice(cut + 1).trim()
      if (key && value) map.set(key, value)
    }
  }
  return [...map.entries()].map(([key, value]) => key + '=' + value).join('; ')
}

/**
 * 扫码响应里的 tokens[] -> cookie 串
 *
 * 具名字段优先（*_v2 在前），不认识的 token 不拼——把 stoken 当 ltoken 用会直接导致鉴权失败。
 * @param {Array<{name: string, token: string}>} tokens
 * @returns {string}
 */
export function cookieFromTokens (tokens = []) {
  const wanted = [
    'account_id_v2', 'account_mid_v2', 'cookie_token_v2', 'ltmid_v2', 'ltoken_v2', 'ltuid_v2',
    'account_id', 'cookie_token', 'ltmid', 'ltoken', 'ltuid'
  ]
  const map = {}
  for (const item of Array.isArray(tokens) ? tokens : []) {
    const name = String(item?.name || '')
    if (!wanted.includes(name) || !item?.token) continue
    map[name] = String(item.token)
  }
  return wanted.filter(name => map[name]).map(name => name + '=' + map[name]).join('; ')
}

/**
 * 候选会话 cookie：Set-Cookie 一份、tokens 一份、两者拼接一份（去重去空）
 * @param {{setCookies?: string[], tokens?: Array}} p
 * @returns {string[]}
 */
export function cookieCandidates ({ setCookies = [], tokens = [] } = {}) {
  const fromSet = cookieFromSetCookie(setCookies)
  const fromTokens = cookieFromTokens(tokens)
  const merged = mergeCookies(fromSet, fromTokens)
  const list = [fromSet, fromTokens, merged].map(s => s.trim()).filter(Boolean)
  return [...new Set(list)]
}

/**
 * 建码
 * @param {{deviceId: string}} p
 * @returns {Promise<{ok: boolean, url: string, ticket: string, setCookie: string[], retcode: number, message: string}>}
 */
export async function createCloudQr ({ deviceId }) {
  const res = await requestJson(PASSPORT + '/account/ma-cn-passport/web/createQRLogin', {
    method: 'POST',
    headers: baseHeaders(deviceId),
    body: '{}'
  })
  const data = res.json?.data || {}
  return {
    ok: Number(res.json?.retcode) === 0 && !!data.url,
    url: String(data.url || ''),
    ticket: String(data.ticket || ''),
    setCookie: res.setCookie || [],
    retcode: Number(res.json?.retcode ?? -1),
    message: String(res.json?.message || '')
  }
}

/**
 * 轮询扫码状态
 * @param {{ticket: string, deviceId: string}} p
 * @returns {Promise<{status: string, tokens: Array, setCookie: string[], retcode: number, message: string}>}
 */
export async function queryCloudQr ({ ticket, deviceId }) {
  const res = await requestJson(PASSPORT + '/account/ma-cn-passport/web/queryQRLoginStatus', {
    method: 'POST',
    headers: baseHeaders(deviceId),
    body: JSON.stringify({ ticket })
  })
  const data = res.json?.data || {}
  return {
    status: String(data.status || data.stat || ''),
    // 账号归属只在这里有（user_info.aid）；返回时别丢，否则存不进对应 stuid
    userInfo: data.user_info || data.userInfo || null,
    tokens: Array.isArray(data.tokens) ? data.tokens : [],
    setCookie: res.setCookie || [],
    retcode: Number(res.json?.retcode ?? -1),
    message: String(res.json?.message || '')
  }
}

/**
 * 校验会话（webVerifyForGame）
 * @param {{cookie: string, deviceId: string}} p
 * @returns {Promise<{ok: boolean, retcode: number, message: string, cookie: string}>}
 */
export async function verifyCloudCookie ({ cookie, deviceId }) {
  const res = await requestJson(PASSPORT + '/account/ma-cn-session/web/webVerifyForGame', {
    method: 'POST',
    headers: { ...baseHeaders(deviceId), cookie },
    body: ''
  })
  const extra = cookieFromSetCookie(res.setCookie || [])
  return {
    ok: Number(res.json?.retcode) === 0,
    retcode: Number(res.json?.retcode ?? -1),
    message: String(res.json?.message || ''),
    // 校验通过时这里也会带 user_info，作为账号归属的第二个来源
    userInfo: res.json?.data?.user_info || null,
    cookie: mergeCookies(cookie, extra)
  }
}

/**
 * 依次试候选会话，返回第一个通过校验的
 * @param {{candidates: string[], deviceId: string}} p
 * @returns {Promise<{ok: boolean, cookie: string, retcode: number, message: string, tried: number}>}
 */
export async function probeCloudCandidates ({ candidates = [], deviceId }) {
  let last = { ok: false, cookie: '', retcode: -1, message: '', tried: 0 }
  for (let i = 0; i < candidates.length; i++) {
    const res = await verifyCloudCookie({ cookie: candidates[i], deviceId })
    last = { ...res, tried: i + 1 }
    if (res.ok) return last
  }
  return last
}

/** 随机 uuid（建码设备号兜底） */
export function randomDeviceId () {
  return crypto.randomUUID()
}