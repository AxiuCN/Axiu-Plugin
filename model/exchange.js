/**
 * 兑换码 — 前瞻直播码查询与使用
 *
 * 移植自 genshin `apps/exchange.js`（维护者改进版）：
 * - act_id 优先从官方米游社账号的动态里提取直播链接，失败退回导航栏「前瞻 / 特别节目」
 * - 过期时间优先用官方模板 `codeTipText`（如「兑换码将于9月15日12:00过期」），
 *   解析失败再按直播结束日 + 各游戏兜底天数推算
 *
 * 与 genshin 的差别：不依赖 genshin 的 MysInfo（兑换码使用走自有 MysApi），
 * 国服判定按**区服**而不是 UID 正则（正则会把国服 1xxxxxxxx 误判为国际服）。
 */
import fetch from 'node-fetch'
import MysApi from './mys/mysApi.js'
import { LOG_PREFIX } from '../components/constants.js'

/** 各游戏的官方米游社账号（动态里能看到直播链接）与兜底过期规则 */
export const EXCHANGE_GAMES = {
  gs: { key: 'gs', name: '原神', uid: '75276539', gid: '2', fallback: { days: 3, time: '12:00:00' } },
  sr: { key: 'sr', name: '星铁', uid: '80823548', gid: '6', fallback: { days: 1, time: '23:59:59' } },
  bh3: { key: 'bh3', name: '崩坏3', uid: '73565430', gid: '1', fallback: { days: 1, time: '23:59:59' } },
  zzz: { key: 'zzz', name: '绝区零', uid: '152039148', gid: '8', fallback: { days: 2, time: '23:59:59' } }
}

/** 各游戏的国服区服（兑换码使用只支持国际服） */
const CN_REGIONS = {
  gs: ['cn_gf01', 'cn_qd01'],
  sr: ['prod_gf_cn', 'prod_qd_cn'],
  zzz: ['prod_gf_cn']
}

const API = {
  index: 'https://api-takumi.mihoyo.com/event/miyolive/index',
  code: (ver, time) => `https://api-takumi-static.mihoyo.com/event/miyolive/refreshCode?version=${ver}&time=${time}`,
  actId: uid => `https://bbs-api.mihoyo.com/painter/api/user_instant/list?offset=0&size=20&uid=${uid}`,
  nav: gid => `https://bbs-api.miyoushe.com/apihub/api/home/new?gids=${gid}&parts=1%2C3%2C4`
}

/** 两位补零 */
function pad2 (num) {
  return String(num).padStart(2, '0')
}

/**
 * 从命令文本判定游戏
 * `*` / `#星铁` 由框架标准化并置 e.isSr，这里只兜底纯文本写法
 * @param {{msg?: string, isSr?: boolean}} param
 * @returns {'gs'|'sr'|'bh3'|'zzz'}
 */
export function resolveGame ({ msg = '', isSr = false } = {}) {
  const text = String(msg)
  if (/崩坏\s*3|崩坏三|崩三/.test(text)) return 'bh3'
  if (/绝区零/.test(text)) return 'zzz'
  if (isSr || /星铁|崩铁|星穹铁道|星穹/.test(text)) return 'sr'
  return 'gs'
}

/** 该区服是否为国服 */
export function isCnRegion (game, server) {
  return (CN_REGIONS[game] || CN_REGIONS.gs).includes(String(server))
}

/**
 * 播报接口（index / refreshCode / 动态 / 导航）统一的取 JSON
 * @returns {Promise<object|false>} 网络或 HTTP 失败返回 false
 */
async function requestJson (url, actId = '') {
  try {
    const response = await fetch(url, {
      method: 'get',
      headers: actId ? { 'x-rpc-act_id': actId } : {}
    })
    if (!response.ok) {
      logger?.warn(`${LOG_PREFIX}[兑换码] 接口错误 ${response.status} ${response.statusText}`)
      return false
    }
    return await response.json()
  } catch (err) {
    logger?.error(`${LOG_PREFIX}[兑换码] 请求失败: ${err?.message ?? err}`)
    return false
  }
}

/**
 * 从官方号动态里提取直播活动的 act_id
 * @param {object} data user_instant/list 返回
 * @returns {string} 取不到返回空串
 */
export function findActId (data) {
  const list = data?.data?.list
  if (!Array.isArray(list)) return ''
  for (const item of list) {
    const content = item?.post?.post?.structured_content
    if (!content) continue
    const hit = /"link":"https:\/\/webstatic\.mihoyo\.com\/bbs\/event\/live\/index\.html\?act_id=(.*?)\//.exec(String(content))
    if (hit) return hit[1]
  }
  return ''
}

/**
 * 从导航栏「前瞻 / 特别节目」提取 act_id（官方号动态拿不到时的退路）
 * @param {object} data 首页导航返回
 * @returns {string} 取不到返回空串
 */
export function findNavActId (data) {
  const list = data?.data?.navigator
  if (!Array.isArray(list)) return ''
  const item = list.find(entry =>
    /前瞻|特别节目/.test(entry?.name || '') && String(entry?.app_path || '').includes('act_id='))
  return item ? (String(item.app_path).match(/act_id=([a-zA-Z0-9]+)/)?.[1] || '') : ''
}

/**
 * 查找当前直播活动的 act_id
 * @param {'gs'|'sr'|'bh3'|'zzz'} game 游戏
 * @returns {Promise<{actId: string, fromNav: boolean}>}
 */
export async function discoverActId (game = 'gs') {
  const payload = EXCHANGE_GAMES[game] || EXCHANGE_GAMES.gs
  const primary = await requestJson(API.actId(payload.uid))
  const actId = findActId(primary)
  if (actId) return { actId, fromNav: false }

  const nav = await requestJson(API.nav(payload.gid))
  const backup = findNavActId(nav)
  return { actId: backup, fromNav: Boolean(backup) }
}

/** 解析日期：支持 `2026-09-12 21:16:10` 与秒级时间戳；解析不了返回 null */
export function parseDate (val) {
  if (!val) return null
  const date = /^\d{9,10}$/.test(String(val))
    ? new Date(Number(val) * 1000)
    : new Date(String(val).replace(/-/g, '/'))
  return Number.isNaN(date.getTime()) ? null : date
}

/**
 * 过期年份推断：以直播时间为基准，解析出的月日若明显早于直播则视为次年（跨年保护）
 * @param {number} mon 文案中的月
 * @param {number} day 文案中的日
 * @param {object} live 直播信息
 * @returns {number} 年份
 */
export function getExpireYear (mon, day, live = {}) {
  const base = parseDate(live?.end) || parseDate(live?.start) || new Date()
  let year = base.getFullYear()
  // 早于直播 30 天以上 → 判定为次年（如 12 月直播、文案写 1 月）
  if (new Date(year, mon - 1, day).getTime() < base.getTime() - 30 * 24 * 3600 * 1000) year += 1
  return year
}

/**
 * 兑换码过期时间：官方文案优先，其次按直播结束日 + 兜底天数推算
 * @param {object} param
 * @param {object} [param.template] 官方模板（`codeTipText` 含过期文案）
 * @param {object} [param.live] 直播信息（含 start / end）
 * @param {object} [param.code] refreshCode 返回（`code_list[].to_get_time` 兜底）
 * @param {'gs'|'sr'|'bh3'|'zzz'} [param.game] 游戏（决定兜底天数）
 * @returns {string} `YYYY-MM-DD HH:MM:SS`，无法获取时返回「未知」
 */
export function getExpireTime ({ template = {}, live = {}, code = {}, game = 'gs' } = {}) {
  // ① 官方文案（最权威：不受直播改期影响）
  const tip = String(template?.codeTipText || '')
  const hit = tip.match(/将于\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日\s*(\d{1,2})\s*[:：]\s*(\d{2})/)
  if (hit) {
    const year = getExpireYear(Number(hit[1]), Number(hit[2]), live)
    return `${year}-${pad2(hit[1])}-${pad2(hit[2])} ${pad2(hit[3])}:${hit[4]}:00`
  }
  if (tip) logger?.warn(`${LOG_PREFIX}[兑换码] codeTipText 解析失败: ${tip}`)

  // ② 直播结束日 + 各游戏兜底天数
  const rule = (EXCHANGE_GAMES[game] || EXCHANGE_GAMES.gs).fallback
  const base = parseDate(live?.end) || parseDate(live?.start) || parseDate(code?.data?.code_list?.[0]?.to_get_time)
  if (rule && base) {
    base.setDate(base.getDate() + rule.days)
    return `${base.getFullYear()}-${pad2(base.getMonth() + 1)}-${pad2(base.getDate())} ${rule.time}`
  }

  logger?.warn(`${LOG_PREFIX}[兑换码] 过期时间无法获取（${game}）`)
  return '未知'
}

/**
 * 查询当前活动的兑换码
 * @param {object} param
 * @param {'gs'|'sr'|'bh3'|'zzz'} param.game 游戏
 * @param {string} param.actId 活动 act_id
 * @param {number} [param.now] 秒级时间戳（测试可注入）
 * @returns {Promise<{ok: true, title: string, expire: string, codes: string[]}|{ok: false, reason: string, empty?: boolean}>}
 */
export async function buildLiveCodes ({ game = 'gs', actId, now } = {}) {
  const payload = EXCHANGE_GAMES[game] || EXCHANGE_GAMES.gs
  const index = await requestJson(API.index, actId)
  if (!index) return { ok: false, reason: '接口请求失败，请稍后再试' }
  if (!index.data) return { ok: false, reason: index.message || '接口返回异常，请稍后再试' }

  const live = index.data.live || {}
  const title = live.title || payload.name
  if (Number(live.remain) > 0) return { ok: false, empty: true, reason: `暂无${title}兑换码` }

  const code = await requestJson(API.code(live.code_ver, now || Math.floor(Date.now() / 1000)), actId)
  let template = {}
  try {
    template = JSON.parse(index.data.template || '{}') || {}
  } catch (err) {
    logger?.warn(`${LOG_PREFIX}[兑换码] template 解析失败: ${err?.message ?? err}`)
  }
  const expire = getExpireTime({ template, live, code, game })

  const codes = (code?.data?.code_list || [])
    .map(item => String(item?.code || '').trim())
    .filter(Boolean)
  if (!codes.length) return { ok: false, empty: true, reason: `暂无${title}兑换码` }
  return { ok: true, title, expire, codes }
}

/**
 * 使用兑换码（仅国际服）
 * @param {object} param
 * @param {string} param.uid 游戏 UID
 * @param {'gs'|'sr'|'zzz'} [param.game] 游戏
 * @param {string} param.cookie 米游社 cookie
 * @param {string} param.cdk 兑换码
 * @returns {Promise<{ok: true, message: string}|{ok: false, reason: string}>}
 */
export async function useExchangeCode ({ uid, game = 'gs', cookie = '', cdk = '' } = {}) {
  const api = new MysApi(uid, cookie, { game, log: false })
  if (isCnRegion(game, api.server)) {
    return { ok: false, reason: '兑换码使用只支持国际服 UID' }
  }
  const res = await api.getData('useCdk', { cdk })
  if (!res) return { ok: false, reason: '请求失败，请稍后再试' }
  if (res.retcode === 0) return { ok: true, message: res.data?.msg || '兑换成功' }
  return { ok: false, reason: res.message || '兑换失败' }
}
