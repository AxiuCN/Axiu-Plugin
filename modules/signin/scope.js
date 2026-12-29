/**
 * 签到范围 —— 机器人所在全部群的成员 ∪ 全部好友
 *
 * 只统计真实适配器：TRSS 的 stdin 控制台适配器会注册一个假 bot（假群、假好友、假成员表都叫
 * `stdin`），它不能算业务适配器就绪，也不能进入签到范围。
 *
 * 只服务「批量签到」与「离群凭证体检」：范围外的用户不签、不发请求、不进分母；
 * 手动 `#签到` 不受限制。取不到范围时返回 `null`，调用方必须按「不过滤」处理——
 * 宁可多签，也不能因为一次成员表超时把所有人跳过。
 *
 * strict 模式（启动补签用）：群/好友名单走适配器自己的实时接口，成员缓存缺失时也实时拉取；
 * 任一适配器、群或好友读取失败直接抛 ScopeNotReadyError，由调用方等待重试。
 */
import { LOG_PREFIX } from '../../components/constants.js'
import { realAdapterBots } from '../startup/adapter.js'

/** 单个群取成员表的超时：群多时不能一个群把整轮拖死 */
const GROUP_TIMEOUT_MS = 20000

/** 非严格模式：连续这么多个群取不到成员表，判定适配器未就绪，整轮放弃（启动补跑时最常见） */
const MAX_CONSECUTIVE_FAILS = 3

/** 启动补签使用：本次范围还不可信，需要等待重试 */
export class ScopeNotReadyError extends Error {
  constructor (message) {
    super(message)
    this.name = 'ScopeNotReadyError'
    this.code = 'scope_not_ready'
  }
}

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

/** Map 的键列表；不是 Map 返回 null（表示名单未加载/不可用） */
function mapKeys (map) {
  return map instanceof Map ? [...map.keys()] : null
}

/** 兼容数字 / 字符串群号查 Map（gml 可能用其中一种做键） */
function mapGetFlexible (map, key) {
  if (!(map instanceof Map)) return undefined
  if (map.has(key)) return map.get(key)
  const text = String(key)
  if (map.has(text)) return map.get(text)
  const number = Number(text)
  if (Number.isFinite(number) && map.has(number)) return map.get(number)
  return undefined
}

/** 该适配器缓存里的成员表；没有或为空返回 null，交给调用方实时拉取 */
function cachedMembers (bot, gid) {
  const members = mapGetFlexible(bot?.gml, gid)
  return members instanceof Map && members.size ? members : null
}

/**
 * 从适配器实时接口读群、好友名单（不走框架首轮连接时的后台缓存）
 * @param {object} bot 适配器注册到 Bot.bots 的 bot 对象
 * @param {number} timeout 单次调用超时
 * @param {string} label 日志名
 * @returns {Promise<{groups: any[], friends: any[]}>}
 */
async function readLiveLists (bot, timeout, label) {
  if (typeof bot?.getGroupList !== 'function') throw new ScopeNotReadyError(`${label} 不支持群列表查询`)
  if (typeof bot?.getFriendList !== 'function') throw new ScopeNotReadyError(`${label} 不支持好友列表查询`)
  let groups = null
  let friends = null
  try {
    groups = await withTimeout(Promise.resolve().then(() => bot.getGroupList()), timeout, `${label} 群列表`)
  } catch (err) {
    throw new ScopeNotReadyError(`${label} 群列表: ${err?.message ?? err}`)
  }
  try {
    friends = await withTimeout(Promise.resolve().then(() => bot.getFriendList()), timeout, `${label} 好友列表`)
  } catch (err) {
    throw new ScopeNotReadyError(`${label} 好友列表: ${err?.message ?? err}`)
  }
  if (!Array.isArray(groups)) throw new ScopeNotReadyError(`${label} 群列表不是数组`)
  if (!Array.isArray(friends)) throw new ScopeNotReadyError(`${label} 好友列表不是数组`)
  return { groups, friends }
}

/**
 * 取一份签到范围
 *
 * 真实适配器的名单优先用各自已有缓存；strict 模式改走适配器实时接口，并禁止部分成功。
 * 任何一个群取不到成员表只跳过该群（非严格），全部群都取不到（或群列表为空）就返回 null
 * 交给调用方不过滤。
 *
 * @param {{timeout?: number, strict?: boolean}} [options]
 *   timeout 单群/单次接口超时；strict 启动补签口径，名单或任一成员表读取失败即抛 ScopeNotReadyError
 * @returns {Promise<{reachable: Set<string>, complete: boolean, groups: number, memberGroups: number,
 *   friends: number, failed: string[], adapters: string[]}|null>}
 *   有部分名单可供签到时仍返回范围，只有 complete 为 true 才能判断离群。
 */
export async function collectScope ({ timeout = GROUP_TIMEOUT_MS, strict = false } = {}) {
  const bots = realAdapterBots()
  if (!bots.length) {
    logger?.warn(`${LOG_PREFIX}[签到][范围] 没有可用的真实适配器，本轮不按范围过滤`)
    return null
  }

  const adapters = [...new Set(bots.map(([id, bot]) => String(bot?.adapter?.id || id)))]
  const reachable = new Set()
  const friendSet = new Set()
  const failed = []
  const groups = []
  let friendsReady = true
  let listsReady = true

  for (const [botId, bot] of bots) {
    const label = String(bot?.adapter?.id || botId)
    let lists
    if (strict) {
      lists = await readLiveLists(bot, timeout, label)
    } else {
      const gl = mapKeys(bot?.gl)
      const fl = mapKeys(bot?.fl)
      if (gl === null) {
        listsReady = false
        logger?.warn(`${LOG_PREFIX}[签到][范围] 适配器 ${label} 群列表未加载`)
      }
      if (fl === null) {
        friendsReady = false
        logger?.warn(`${LOG_PREFIX}[签到][范围] 适配器 ${label} 好友列表未加载`)
      }
      lists = { groups: gl || [], friends: fl || [] }
    }
    for (const qq of lists.friends) friendSet.add(String(qq))
    for (const gid of lists.groups) groups.push({ bot, gid, label })
  }

  if (!groups.length) {
    logger?.warn(`${LOG_PREFIX}[签到][范围] 取不到真实群列表（适配器未就绪或机器人未加入任何群），本轮不按范围过滤`)
    return null
  }

  let memberGroups = 0
  let consecutiveFails = 0
  for (const { bot, gid, label } of groups) {
    const cached = cachedMembers(bot, gid)
    if (cached) {
      for (const uid of cached.keys()) reachable.add(String(uid))
      memberGroups++
      consecutiveFails = 0
      continue
    }
    try {
      const group = typeof bot.pickGroup === 'function' ? bot.pickGroup(gid) : null
      if (!group?.getMemberMap) throw new Error('适配器不支持获取群成员')
      const members = await withTimeout(group.getMemberMap(), timeout, `${label} 群 ${gid} 成员表`)
      if (!(members instanceof Map) || !members.size) throw new Error('成员表不可用')
      for (const uid of members.keys()) reachable.add(String(uid))
      memberGroups++
      consecutiveFails = 0
    } catch (err) {
      if (strict) throw new ScopeNotReadyError(`${label} 群 ${gid}: ${err?.message ?? err}`)
      failed.push(String(gid))
      consecutiveFails++
      logger?.warn(`${LOG_PREFIX}[签到][范围] 群 ${gid} 取成员表失败，已跳过该群: ${err.message}`)
      // 正常运行时启动适配器尚未就绪：连续几个群都失败就别再逐个等超时了
      if (consecutiveFails >= MAX_CONSECUTIVE_FAILS) {
        logger?.warn(`${LOG_PREFIX}[签到][范围] 连续 ${consecutiveFails} 个群取不到成员表，判定适配器未就绪，本轮不按范围过滤`)
        return null
      }
    }
  }

  for (const qq of friendSet) reachable.add(qq)
  if (!memberGroups) {
    logger?.warn(`${LOG_PREFIX}[签到][范围] ${groups.length} 个群全部取不到成员表，本轮不按范围过滤`)
    return null
  }
  if (!reachable.size) {
    logger?.warn(`${LOG_PREFIX}[签到][范围] 群成员与好友的并集为空，本轮不按范围过滤`)
    return null
  }

  return {
    reachable,
    complete: friendsReady && listsReady && failed.length === 0,
    groups: groups.length,
    memberGroups,
    friends: friendSet.size,
    failed,
    adapters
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
