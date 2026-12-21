/**
 * 签到公共件 —— DS 签名、请求封装、游戏常量
 *
 * 一份实现覆盖三条链路：游戏签到（luna）、社区签到（bbs-api）、云原神（combo）。
 * 盐值与版本号来自 MihoyoBBSTools setting.py（DS v1 用 web/app 两个盐，社区 POST 用 x6 盐做 DS2）。
 */
import crypto from 'node:crypto'
import { GAME_MAP } from '../../components/games.js'

export const BBS_API = 'https://bbs-api.miyoushe.com'
export const TAKUMI_API = 'https://api-takumi.mihoyo.com'
export const APP_VERSION = '2.117.0'
export const USER_AGENT = `Mozilla/5.0 (Linux; Android 12; Unspecified Device) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/103.0.5060.129 Mobile Safari/537.36 miHoYoBBS/${APP_VERSION}`

/** DS v1 盐（网页端）：游戏签到与社区任务头 */
const SALT_WEB = '4751cb5557bfad5e249e58462c39fb0a'
/** DS v1 盐（App 端）：社区 App 头 */
const SALT_APP = '9c7b896d7483e9070b27c55f1959c4d5'
/** DS v2 盐（x6）：社区点赞等 POST */
const SALT_X6 = 't0qEgfub6cvueAPgR5m9aQWWVciEer7v'

const ALNUM = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'

/**
 * md5 十六进制
 * @param {string} text
 * @returns {string}
 */
export function md5 (text) {
  return crypto.createHash('md5').update(String(text)).digest('hex')
}

/**
 * 随机字母数字串
 * @param {number} [len]
 * @returns {string}
 */
export function randomStr (len = 6) {
  let out = ''
  for (let i = 0; i < len; i++) out += ALNUM[Math.floor(Math.random() * ALNUM.length)]
  return out
}

/** UUID v3 命名空间：RFC 4122 的 URL 命名空间 */
const NAMESPACE_URL = '6ba7b8119dad11d180b400c04fd430c8'

/**
 * 生成稳定的 UUID v3（md5(命名空间 + 名字)，再置版本位）
 *
 * 设备号必须是 UUID 形态且同一账号每次一致：服务端按设备维度做风控，
 * 每次换新设备会被当成陌生设备（MihoyoBBSTools 的 `get_device_id()` 同为 uuid3）。
 *
 * @param {string} name 种子（同一账号固定用同一串）
 * @returns {string}
 */
export function uuidV3 (name) {
  const hash = crypto.createHash('md5')
    .update(Buffer.concat([Buffer.from(NAMESPACE_URL, 'hex'), Buffer.from(String(name), 'utf8')]))
    .digest()
  hash[6] = (hash[6] & 0x0f) | 0x30
  hash[8] = (hash[8] & 0x3f) | 0x80
  const hex = hash.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/**
 * 从 cookie 串取 ltuid（账号级 ID，ltuid / account_id 同值）
 * @param {string} ck
 * @returns {string}
 */
export function ltuidFromCookie (ck) {
  return /(?:^|[;&]\s*)(?:ltuid|account_id)=([^;&\s]+)/i.exec(String(ck || ''))?.[1] || ''
}

/**
 * DS 签名 v1：salt=t=r
 * @param {string} salt
 * @returns {string} `t,r,sign`
 */
export function dsV1 (salt) {
  const t = Math.floor(Date.now() / 1000)
  const r = randomStr(6)
  return `${t},${r},${md5(`salt=${salt}&t=${t}&r=${r}`)}`
}

/**
 * DS 签名 v2：salt=t=r=b=q
 * @param {string} salt
 * @param {string} [query]
 * @param {string} [body]
 * @returns {string}
 */
export function dsV2 (salt, query = '', body = '') {
  const t = Math.floor(Date.now() / 1000)
  const r = randomStr(6)
  return `${t},${r},${md5(`salt=${salt}&t=${t}&r=${r}&b=${body}&q=${query}`)}`
}

/** 网页端 DS（游戏签到 / 社区任务） */
export const dsWeb = () => dsV1(SALT_WEB)
/** App 端 DS（社区 App 头） */
export const dsApp = () => dsV1(SALT_APP)
/** 社区 POST 的 DS2 */
export const dsPost = (body = '') => dsV2(SALT_X6, '', body)

/**
 * GET/POST JSON，超时后放弃
 * @param {string} url
 * @param {{method?: string, headers?: object, body?: string, timeout?: number}} [options]
 * @returns {Promise<{ok: boolean, status: number, json: object|null, text: string, setCookie: string[]}>}
 */
export async function requestJson (url, options = {}) {
  const { method = 'GET', headers = {}, body, timeout = 15000 } = options
  try {
    const res = await fetch(url, {
      method,
      headers,
      body,
      signal: AbortSignal.timeout(timeout)
    })
    const text = await res.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch { /* 非 JSON 响应：交给调用方按失败处理 */ }
    // 通行证会话靠 set-cookie 续期，云游戏换票必须把它带到下一步
    const setCookie = typeof res.headers?.getSetCookie === 'function' ? res.headers.getSetCookie() : []
    return { ok: res.ok, status: res.status, json, text, setCookie }
  } catch (err) {
    return { ok: false, status: 0, json: null, text: `${err.name}: ${err.message}`, setCookie: [] }
  }
}

/** 三个游戏：签到 act_id、x-rpc-signgame、中文名、luna 基址
 *
 *  绝区零的 luna 在 act-nap-api.mihoyo.com/event/luna/zzz，不在 takumi 域（MihoyoBBSTools
 *  setting.py 的 zzz_game_*_url）；只有原神、绝区零带 x-rpc-signgame，星铁不带。
 */
/** 网页签到接口的 Referer（崩坏3 / 崩坏学园2 / 未定事件簿用网页活动页，其余用 act 页） */
const WEB_SIGN_REFERER = (path, actId) => `https://webstatic.mihoyo.com/bbs/event/signin/${path}/index.html?bbs_auth_required=true&act_id=${actId}&bbs_presentation_style=fullscreen`
const WEB_SIGN_ORIGIN = 'https://webstatic.mihoyo.com'
const ACT_ORIGIN = 'https://act.mihoyo.com'
const ACT_REFERER = 'https://act.mihoyo.com/'

/** 活跃游戏签到接口表（act_id 与路径对齐 kissnavel/genshin，act_id 与 MihoyoBBSTools 交叉核对）
 *
 * 新游戏只做国服。崩坏3 / 崩坏学园2 / 未定事件簿的请求头按网页活动页取（Origin/Referer = webstatic），
 * 不带 x-rpc-signgame；星布谷地带 x-rpc-signgame: hyg，Origin/Referer 同原神。
 */
export const GAME_INFO = {
  gs: { actId: 'e202311201442471', signGame: 'hk4e', name: GAME_MAP.gs.reportName, mark: GAME_MAP.gs.short, base: TAKUMI_API + '/event/luna', origin: ACT_ORIGIN, referer: ACT_REFERER },
  sr: { actId: 'e202304121516551', signGame: '', name: GAME_MAP.sr.reportName, mark: GAME_MAP.sr.short, base: TAKUMI_API + '/event/luna', origin: ACT_ORIGIN, referer: ACT_REFERER },
  zzz: { actId: 'e202406242138391', signGame: 'zzz', name: GAME_MAP.zzz.reportName, mark: GAME_MAP.zzz.short, base: 'https://act-nap-api.mihoyo.com/event/luna/zzz', origin: ACT_ORIGIN, referer: ACT_REFERER },
  bh3: { actId: 'e202306201626331', signGame: '', name: GAME_MAP.bh3.reportName, mark: GAME_MAP.bh3.short, base: TAKUMI_API + '/event/luna/bh3', origin: WEB_SIGN_ORIGIN, referer: WEB_SIGN_REFERER('bh3', 'e202306201626331') },
  bh2: { actId: 'e202203291431091', signGame: '', name: GAME_MAP.bh2.reportName, mark: GAME_MAP.bh2.short, base: TAKUMI_API + '/event/luna/bh2', origin: WEB_SIGN_ORIGIN, referer: WEB_SIGN_REFERER('bh2', 'e202203291431091') },
  wd: { actId: 'e202202251749321', signGame: '', name: GAME_MAP.wd.reportName, mark: GAME_MAP.wd.short, base: TAKUMI_API + '/event/luna/nxx', origin: WEB_SIGN_ORIGIN, referer: WEB_SIGN_REFERER('nxx', 'e202202251749321') },
  pet: { actId: 'e202611241658231', signGame: 'hyg', name: GAME_MAP.pet.reportName, mark: GAME_MAP.pet.short, base: TAKUMI_API + '/event/luna/hyg', origin: ACT_ORIGIN, referer: ACT_REFERER }
}
