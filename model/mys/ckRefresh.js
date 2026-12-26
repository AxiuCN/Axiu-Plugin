/**
 * CK 自动刷新 — 接口返回 10001 + login 时用 stoken 换票刷新并重试原请求
 *
 * 与 genshin ckRefresh 的差别：
 * - 走 v2 换票接口（dst=2 换 ltoken_v2、dst=4 换 cookie_token_v2）；旧的
 *   getCookieAccountInfoBySToken 已废弃，返回 -464
 * - 写库用本插件自有 MysUser，只更新账号级 ck，**不经过 addMysUser**：
 *   刷新不改变 QQ↔账号 归属，避免把账号挂到触发查询的人名下
 *
 * 并发语义：同一 ltuid 的多个并发请求只有第一个刷新，其余等待其结果。
 * 失败冷却：换票失败后 10 分钟内不再尝试，`refreshCkByLtuid`（签到）与
 * `refreshAndRetry`（MysApi 查询）两条路径共用同一份缓存。
 */
import stokenStore, { preferredStoken } from '../stokenStore.js'
import QrUser from '../qrUser.js'
import { buildV2Cookie, patchCookieToken } from '../../components/mysCookie.js'
import { LOG_PREFIX } from '../../components/constants.js'

/** Map<ltuid, Promise<string|null>> 刷新互斥（等待者拿到的是**真实结果**） */
const refreshLocks = new Map()
/** Map<ltuid, 失败时间戳> 换票失败缓存：短时间内不再重复换票（同一账号几十次空请求） */
const recentFailures = new Map()
/** 失败缓存有效期（毫秒） */
const FAIL_TTL = 10 * 60 * 1000

/** 最近是否刚换票失败过 */
function failedRecently (ltuid) {
  const at = recentFailures.get(ltuid)
  if (!at) return false
  if (Date.now() - at < FAIL_TTL) return true
  recentFailures.delete(ltuid)
  return false
}

/** 从 cookie 串取 ltuid */
function getLtuid (cookie) {
  if (typeof cookie !== 'string') return cookie?.ltuid || cookie?.account_id || ''
  const matched = cookie.match(/(?:^|[;&]\s*)(?:ltuid|account_id)=([^;&\s]+)/i)
  return matched ? matched[1] : ''
}

/**
 * 按 ltuid 查找 stoken 条目
 * @param {string} ltuid 米游社账号 ID
 * @returns {Promise<{userId: string, stoken: object}|null>}
 */
export async function findStokenByLtuid (ltuid) {
  /** 在一组 `{ [uid]: stoken }` 里按 stuid 找条目 */
  const search = (allStokens = []) => {
    const entries = allStokens.flatMap(records => Object.values(records || {})
      .filter(st => st?.stuid && String(st.stuid) === String(ltuid)))
    const st = preferredStoken(entries)
    return st ? { userId: String(st.userId), stoken: st } : null
  }

  try {
    const own = search(await stokenStore.getBingStoken())
    if (own) return own
    // 自有目录没有时再找 xiaoyao / xhh 的目录：用它们扫码登录的用户 sk 只在那边
    return search(await stokenStore.getExternalStokens())
  } catch (err) {
    logger?.error(`${LOG_PREFIX}[CK自动刷新] 搜索 stoken 失败: ${err.message}`)
  }
  return null
}

/**
 * 用 stoken 换 ltoken_v2 + cookie_token_v2
 * @param {{userId: string, stoken: object}} found
 * @returns {Promise<{stuid: string, mid: string, ltoken: string, cookieToken: string}|null>}
 */
async function exchangeTokens (found) {
  const st = found.stoken || {}
  const mid = st.mid || ''
  if (!String(st.stoken || '').startsWith('v2_') || !mid) {
    logger?.warn(`${LOG_PREFIX}[CK自动刷新] stoken 不可换票（非 v2 或缺少 mid）ltuid:${st.stuid}`)
    return null
  }

  const qrUser = new QrUser({ user_id: found.userId, uid: st.uid })
  const ex2 = await qrUser.getData('exchange', { token: st.stoken, mid, dstTokenType: 2 }, false)
  const ex4 = await qrUser.getData('exchange', { token: st.stoken, mid, dstTokenType: 4 }, false)
  const ltoken = ex2?.data?.token?.token
  const cookieToken = ex4?.data?.token?.token
  if (!ltoken || !cookieToken) {
    const fail = !ltoken ? ex2 : ex4
    logger?.warn(`${LOG_PREFIX}[CK自动刷新] 换票失败 ltuid:${st.stuid}: ${fail?.message || fail?.retcode}`)
    return null
  }

  return { stuid: String(st.stuid), mid, ltoken, cookieToken }
}

/**
 * 刷新并回写账号级 ck
 *
 * 换票只换 cookie_token，其余字段原样保留（对齐 MihoyoBBSTools update_cookie_token()）：
 * 直接拿 exchange 结果整体覆盖会丢掉 login_ticket / ltoken 等字段。
 *
 * @param {string} ltuid 米游社账号 ID
 * @param {{userId: string, stoken: object}} found
 * @param {{persist?: boolean, ck?: string}} [options]
 *   ck - 现有 cookie；给了就在它上面打补丁
 * @returns {Promise<string|null>} 新 cookie，失败返回 null
 */
async function doRefresh (ltuid, found, { persist = true, ck = '' } = {}) {
  logger?.info(`${LOG_PREFIX}[CK自动刷新] 检测到 ck 失效 ltuid:${ltuid}，尝试用 stoken 刷新`)
  const tokens = await exchangeTokens(found)
  if (!tokens) return null

  const cookie = (ck && patchCookieToken(ck, tokens.cookieToken)) ||
    buildV2Cookie({ stuid: tokens.stuid, mid: tokens.mid, ltoken: tokens.ltoken, cookieToken: tokens.cookieToken })

  // 只给本次请求换一份用
  if (!persist) {
    logger?.info(`${LOG_PREFIX}[CK自动刷新] 新 ck 仅用于本次请求，不回写账号 ltuid:${ltuid}`)
    return cookie
  }

  try {
    // 动态 import：MysUser 将来接 checkCkStatus 时会反向依赖 MysApi，避免静态循环
    const { default: MysUser } = await import('./MysUser.js')
    const mys = await MysUser.create(ltuid)
    // create() 在未绑定时也会构造空实例。自动续票只能更新原行，不能把解绑变成重新绑定。
    if (!mys?.ck || !mys.db || mys.db.isNewRecord) {
      logger?.warn(`${LOG_PREFIX}[CK自动刷新] 无账号记录可更新 ltuid:${ltuid}`)
      return null
    }
    const { MysUserDB } = await import('../db/index.js')
    const { invalidateGenshin } = await import('./BaseModel.js')
    const [updated] = await MysUserDB.update({ ck: cookie }, { where: { ltuid, ck: mys.ck } })
    if (!updated) return null
    mys.setCkData({ ck: cookie })
    mys.db.ck = cookie
    invalidateGenshin('mys', ltuid)
    logger?.info(`${LOG_PREFIX}[CK自动刷新] ck 刷新成功 ltuid:${ltuid}`)
    return cookie
  } catch (err) {
    logger?.error(`${LOG_PREFIX}[CK自动刷新] 账号 ck 写入失败: ${err.message}`)
    return null
  }
}

/**
 * 刷新当前请求所用 cookie 并重试原请求
 * @param {object} mysApi MysApi 实例
 * @param {string} type 接口类型
 * @param {object} data 请求参数
 * @param {boolean} cached 是否写缓存
 * @returns {Promise<object|false>} 重试结果；无法刷新时返回 false
 */
/**
 * 按 ltuid 用 stoken 换一套新 CK（签到等非 MysApi 链路复用）
 *
 * 与 `refreshAndRetry` 共用同一把按 ltuid 的互斥锁，避免并发重复换票。
 * @param {string} ltuid 米游社账号 ID
 * @param {{persist?: boolean, ck?: string}} [options]
 *   ck - 现有 cookie，给了就只替换其中的 cookie_token（字段不丢）
 *   persist - 是否回写账号 CK
 * @returns {Promise<string|null>} 新 cookie，无法刷新返回 null
 */
export async function refreshCkByLtuid (ltuid, { persist = true, ck = '' } = {}) {
  const key = String(ltuid || '')
  if (!key) return null
  if (failedRecently(key)) return null
  const found = await findStokenByLtuid(key)
  if (!found) {
    recentFailures.set(key, Date.now())
    return null
  }

  const running = refreshLocks.get(key)
  if (running) return running

  // 锁本身就是「刷新结果的 promise」：等待者 await 到的是新 cookie（失败则 null），
  // 不能再像以前那样 resolve(null)，否则并发时会把别人的成功当成失败。
  const task = doRefresh(key, found, { persist, ck }).then(result => {
    if (!result) recentFailures.set(key, Date.now())
    return result
  })
  refreshLocks.set(key, task)
  try {
    return await task
  } finally {
    refreshLocks.delete(key)
  }
}

export async function refreshAndRetry (mysApi, type, data, cached, found = null) {
  const ltuid = found ? String(found.stoken.stuid) : getLtuid(mysApi.cookie)
  if (!ltuid) return false

  // 与 refreshCkByLtuid 共用同一份失败缓存：刚换票失败过的账号不再重扫 stoken、不再换票
  // （MysApi 这条路径原来没有冷却，接口抖动时几十个请求会各换一次票）
  if (failedRecently(ltuid)) {
    logger?.info(`${LOG_PREFIX}[CK自动刷新] ltuid:${ltuid} 近期换票失败，本次不重试`)
    return false
  }

  if (!found) found = await findStokenByLtuid(ltuid)
  if (!found) return false

  let newCookie
  const running = refreshLocks.get(ltuid)
  if (running) {
    logger?.info(`${LOG_PREFIX}[CK自动刷新] ltuid:${ltuid} 已有刷新进行中，等待结果`)
    newCookie = await running
  } else {
    let resolveLock
    const lock = new Promise(resolve => (resolveLock = resolve))
    refreshLocks.set(ltuid, lock)
    try {
      newCookie = await doRefresh(ltuid, found, { persist: true, ck: mysApi.cookie })
      if (!newCookie) recentFailures.set(ltuid, Date.now())
    } finally {
      resolveLock(newCookie)
      refreshLocks.delete(ltuid)
    }
  }

  if (!newCookie) return false

  mysApi.cookie = newCookie
  mysApi._ckRefreshing = true
  try {
    return await mysApi.getData(type, data, cached)
  } finally {
    delete mysApi._ckRefreshing
  }
}

/**
 * MysApi.getData 末尾的钩子：仅拦截 10001 + login
 * @param {object} mysApi MysApi 实例
 * @param {string} type 接口类型
 * @param {object} data 请求参数
 * @param {boolean} cached 是否写缓存
 * @param {object} res 原响应
 * @returns {Promise<object>}
 */
export async function tryRefreshCk (mysApi, type, data, cached, res) {
  if (!res || Number(res.retcode) !== 10001) return res
  if (!/(登录|login)/i.test(res.message || '')) return res
  // 已刷新过一次就不再递归
  if (mysApi._ckRefreshing) return res

  const retried = await refreshAndRetry(mysApi, type, data, cached)
  return retried || res
}
