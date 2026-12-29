/**
 * CK 自动刷新 — 接口返回 10001 + login 时用 stoken 换票刷新并重试原请求
 *
 * 与 genshin ckRefresh 的差别：
 * - 走 v2 换票接口（dst=2 换 ltoken_v2、dst=4 换 cookie_token_v2）；旧的
 *   getCookieAccountInfoBySToken 已废弃，返回 -464
 * - 写库用本插件自有 MysUser，只更新账号级 ck，**不经过 addMysUser**：
 *   刷新不改变 QQ↔账号 归属，避免把账号挂到触发查询的人名下
 *
 * 并发语义：同一 ltuid 只执行一次换票，原 CK 和写回方式相同的请求共享结果。
 * 失败冷却：换票失败后 10 分钟内不再尝试，`refreshCkByLtuid`（签到）与
 * `refreshAndRetry`（MysApi 查询）两条路径共用同一份缓存。
 */
import stokenStore, { canExchangeStoken, preferredStoken } from '../stokenStore.js'
import QrUser from '../qrUser.js'
import { buildV2Cookie, patchCookieToken } from '../../components/mysCookie.js'
import { LOG_PREFIX } from '../../components/constants.js'

/** 同一账号仅合并使用相同 CK、相同写回方式的请求。 */
const refreshLocks = new Map()
/** Map<ltuid, 失败时间戳> 换票失败缓存：短时间内不再重复换票（同一账号几十次空请求） */
const recentFailures = new Map()
/** 失败缓存有效期（毫秒） */
const FAIL_TTL = 10 * 60 * 1000

/** 成功绑定的凭据不能沿用上一次登录的失败冷却。 */
export function clearRefreshFailure (ltuid) {
  recentFailures.delete(String(ltuid))
}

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
 * @param {string} [ck] 此次刷新开始时的 CK
 * @returns {Promise<{userId: string, stoken: object}|null>}
 */
export async function findStokenByLtuid (ltuid, ck) {
  try {
    const { default: NoteUser } = await import('./NoteUser.js')
    const owners = await NoteUser.findOwnersByLtuid(ltuid, undefined, { strict: true })
    if (owners.length > 1) return null
    const [owner] = owners
    if (ck === undefined && owner) {
      const { MysUserDB } = await import('../db/index.js')
      ck = (await MysUserDB.find(ltuid))?.ck
    }
    // #删除ck 会保留旧 QQ 的票。按文件所属 QQ 过滤，旧票里可能没有 userId。
    const search = async files => {
      const entries = []
      for (const { userId, data } of files) {
        const matches = Object.values(data).filter(st => st?.stuid && String(st.stuid) === String(ltuid))
        if (!matches.length) continue
        if (owner && userId !== owner && String(await NoteUser.resolveQq({ user_id: userId })) !== owner) continue
        for (const st of matches) entries.push({ ...st, userId })
      }
      const stoken = preferredStoken(entries, ck)
      return stoken ? { userId: stoken.userId, stoken } : null
    }

    const own = await search(await stokenStore.getBingStoken({ withOwner: true }))
    if (canExchangeStoken(own?.stoken)) return own
    const external = await search(await stokenStore.getExternalStokens({ withOwner: true }))
    if (canExchangeStoken(external?.stoken)) return external
    return own || external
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
 * @param {{persist?: boolean, ck?: string}} [options]
 *   ck - 现有 cookie；给了就在它上面打补丁
 * @returns {Promise<string|null>} 新 cookie，失败返回 null
 */
async function doRefresh (ltuid, { persist = true, ck = '' } = {}) {
  let mys, where
  if (persist) {
    // 重新登录会原地更新共享实例。换票前取出原值，写回时不能再从实例读取条件。
    const { default: MysUser } = await import('./MysUser.js')
    mys = await MysUser.create(ltuid)
    where = mys && mys.bindingSnapshot()
    if (!where || (ck && ck !== where.ck)) return null
  }
  const found = await findStokenByLtuid(ltuid, where?.ck || ck)
  if (!found) return null
  logger?.info(`${LOG_PREFIX}[CK自动刷新] 检测到 ck 失效 ltuid:${ltuid}，尝试用 stoken 刷新`)
  const tokens = await exchangeTokens(found)
  if (!tokens) {
    // 过期任务被丢弃不属于换票失败，不能让新登录也冷却十分钟。
    if (persist) {
      const { MysUserDB } = await import('../db/index.js')
      if (!await MysUserDB.findOne({ attributes: ['ltuid'], where })) return null
    }
    recentFailures.set(ltuid, Date.now())
    return null
  }

  const cookie = (ck && patchCookieToken(ck, tokens.cookieToken)) ||
    buildV2Cookie({ stuid: tokens.stuid, mid: tokens.mid, ltoken: tokens.ltoken, cookieToken: tokens.cookieToken })

  // 只给本次请求换一份用
  if (!persist) {
    logger?.info(`${LOG_PREFIX}[CK自动刷新] 新 ck 仅用于本次请求，不回写账号 ltuid:${ltuid}`)
    return cookie
  }

  const { MysUserDB } = await import('../db/index.js')
  const { invalidateGenshin } = await import('./BaseModel.js')
  const [updated] = await MysUserDB.update({ ck: cookie }, { where })
  if (!updated || !mys.matchesBinding(where)) return null
  mys.setCkData({ ck: cookie })
  mys.db.ck = cookie
  invalidateGenshin('mys', ltuid)
  logger?.info(`${LOG_PREFIX}[CK自动刷新] ck 刷新成功 ltuid:${ltuid}`)
  return cookie
}

async function refreshOnce (ltuid, ck, persist) {
  if (!ltuid || failedRecently(ltuid)) return null
  const running = refreshLocks.get(ltuid)
  if (running) return running.ck === ck && running.persist === persist ? running.task : null

  const task = doRefresh(ltuid, { persist, ck }).catch(() => {
    logger?.error(`${LOG_PREFIX}[CK自动刷新] 账号刷新失败 ltuid:${ltuid}`)
    return null
  })
  refreshLocks.set(ltuid, { task, ck, persist })
  try {
    return await task
  } finally {
    refreshLocks.delete(ltuid)
  }
}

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
  return refreshOnce(String(ltuid || ''), ck, persist)
}

/** 刷新当前请求所用 cookie 并重试原请求。 */
export async function refreshAndRetry (mysApi, type, data, cached) {
  const newCookie = await refreshCkByLtuid(getLtuid(mysApi.cookie), { ck: mysApi.cookie })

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
