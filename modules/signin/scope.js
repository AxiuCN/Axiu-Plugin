/**
 * 签到范围 —— 机器人所在全部群的成员 ∪ 全部好友
 *
 * 只服务「批量签到」与「离群凭证体检」：范围外的用户不签、不发请求、不进分母；
 * 手动 `#签到` 不受限制。取不到范围时返回 `null`，调用方必须按「不过滤」处理——
 * 宁可多签，也不能因为一次成员表超时把所有人跳过。
 *
 * 为什么不用 kh-plugin 的 Redis 成员记录：那份数据是 `whoareyou:<群>:<uid>` 身份历史，
 * 退群后不清（退群通知还要读它），代表「曾在群」而不是「当前在群」，当不在群判据会漏判。
 * 将来 kh-plugin 若提供「当前在群快照」，改本文件的 collectScope() 一处即可接。
 */
import { LOG_PREFIX } from '../../components/constants.js'

/** 单个群取成员表的超时：群多时不能一个群把整轮拖死 */
const GROUP_TIMEOUT_MS = 20000

/** 连续这么多个群取不到成员表，判定适配器未就绪，整轮放弃（启动补跑时最常见） */
const MAX_CONSECUTIVE_FAILS = 3

/**
 * 给 Promise 加超时（超时后 reject，计时器一定清掉）
 * @param {Promise} promise
 * @param {number} ms
 * @param {string} label 超时信息里的动作描述
 * @returns {Promise}
 */
function withTimeout (promise, ms, label) {
  let timer = null
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} 超时 ${ms}ms`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

/**
 * 取一份签到范围
 *
 * 好友列表走 `Bot.getFriendList()`（本地缓存，不发请求）；群成员优先用框架已缓存的
 * `Bot.gml`，没有才 `pickGroup(gid).getMemberMap()`。任何一个群取不到只跳过该群，
 * 全部群都取不到（或群列表为空）就返回 null 交给调用方不过滤。
 *
 * @param {{timeout?: number}} [options] 单群超时（毫秒）
 * @returns {Promise<{reachable: Set<string>, complete: boolean, groups: number, memberGroups: number, friends: number, failed: string[]}|null>}
 *   有部分名单可供签到时仍返回范围，只有 complete 为 true 才能判断离群。
 */
export async function collectScope ({ timeout = GROUP_TIMEOUT_MS } = {}) {
  const friends = new Set()
  let friendsReady = false
  try {
    const list = await Bot.getFriendList?.()
    if (!Array.isArray(list)) throw new Error('好友列表不可用')
    for (const qq of list) friends.add(String(qq))
    friendsReady = true
  } catch (err) {
    logger?.warn(`${LOG_PREFIX}[签到][范围] 读取好友列表失败: ${err.message}`)
  }

  let groupIds = []
  try {
    const list = await Bot.getGroupList?.()
    if (!Array.isArray(list)) throw new Error('群列表不可用')
    groupIds = list.map(String)
  } catch (err) {
    logger?.warn(`${LOG_PREFIX}[签到][范围] 读取群列表失败: ${err.message}`)
  }
  if (!groupIds.length) {
    logger?.warn(`${LOG_PREFIX}[签到][范围] 取不到群列表（适配器未就绪或未加入任何群），本轮不按范围过滤`)
    return null
  }

  // 框架缓存的群成员表：key 可能是数字也可能是字符串，两种都试
  let cached = null
  try { cached = Bot.gml || null } catch { cached = null }

  const reachable = new Set(friends)
  const failed = []
  let memberGroups = 0
  let consecutiveFails = 0
  for (const gid of groupIds) {
    const hit = cached instanceof Map ? (cached.get(gid) || cached.get(Number(gid))) : null
    if (hit instanceof Map && hit.size) {
      for (const uid of hit.keys()) reachable.add(String(uid))
      memberGroups++
      consecutiveFails = 0
      continue
    }
    try {
      const group = Bot.pickGroup(Number(gid))
      if (!group?.getMemberMap) throw new Error('适配器不支持 getMemberMap')
      const members = await withTimeout(group.getMemberMap(), timeout, `群 ${gid} 取成员表`)
      if (!(members instanceof Map) || !members.size) throw new Error('成员表不可用')
      for (const uid of members.keys()) reachable.add(String(uid))
      memberGroups++
      consecutiveFails = 0
    } catch (err) {
      failed.push(gid)
      consecutiveFails++
      logger?.warn(`${LOG_PREFIX}[签到][范围] 群 ${gid} 取成员表失败，已跳过该群: ${err.message}`)
      // 启动补跑时适配器常常还没就绪：连续几个群都失败就别再逐个等超时了
      if (consecutiveFails >= MAX_CONSECUTIVE_FAILS) {
        logger?.warn(`${LOG_PREFIX}[签到][范围] 连续 ${consecutiveFails} 个群取不到成员表，判定适配器未就绪，本轮不按范围过滤`)
        return null
      }
    }
  }

  if (!memberGroups) {
    logger?.warn(`${LOG_PREFIX}[签到][范围] ${groupIds.length} 个群全部取不到成员表，本轮不按范围过滤`)
    return null
  }
  if (!reachable.size) {
    logger?.warn(`${LOG_PREFIX}[签到][范围] 群成员与好友的并集为空，本轮不按范围过滤`)
    return null
  }

  return {
    reachable,
    complete: friendsReady && !failed.length,
    groups: groupIds.length,
    memberGroups,
    friends: friends.size,
    failed
  }
}

/**
 * 某个 QQ 是否在范围内（没有范围时一律放行）
 * @param {{reachable: Set<string>}|null} scope
 * @param {string|number} qq
 * @returns {boolean}
 */
export function inScope (scope, qq) {
  if (!scope) return true
  return scope.reachable.has(String(qq))
}
