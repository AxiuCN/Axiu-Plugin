/**
 * 签到并发锁 —— 批量与单用户各一把，让路方向单向
 *
 * 批量任务（定时 / #全部签到）跑着时，单用户命令直接提示稍后再试；
 * 单用户命令跑着时**不阻塞**批量任务。定时任务拿不到批量锁时排队等待。
 */
// 锁挂在 globalThis 上：插件热重载会重新 import 本模块，模块级的锁会被重置，
// 而老实例可能还在跑一轮批量——那样新实例会以为没人跑，出现双跑。
const state = globalThis[Symbol.for('axiu.signin.lock')] ||= {
  batch: null,
  users: new Set()
}

/** 批量任务是否在跑 */
export function batchBusy () {
  return !!state.batch
}

/**
 * 尝试取得批量锁
 * @param {string} tag 任务标记（写日志用）
 * @returns {boolean}
 */
export function tryAcquireBatch (tag = 'batch') {
  if (state.batch) return false
  state.batch = tag
  return true
}

/** 释放批量锁 */
export function releaseBatch () {
  state.batch = null
}

/**
 * 排队等待批量锁
 * @param {string} tag
 * @param {number} [timeoutMs]
 * @param {number} [intervalMs]
 * @returns {Promise<boolean>} 是否拿到
 */
export async function acquireBatchWaiting (tag = 'batch', timeoutMs = 10 * 60 * 1000, intervalMs = 5000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (tryAcquireBatch(tag)) return true
    await new Promise(resolve => setTimeout(resolve, intervalMs))
  }
  return false
}

/**
 * 单用户锁
 * @param {string|number} qq
 * @returns {boolean}
 */
export function tryAcquireUser (qq) {
  // 批量任务在跑时单用户命令让路（与旧口径一致：提示稍后再试，不排队）
  if (state.batch) return false
  const key = String(qq)
  if (state.users.has(key)) return false
  state.users.add(key)
  return true
}

/**
 * 释放单用户锁
 * @param {string|number} qq
 */
export function releaseUser (qq) {
  state.users.delete(String(qq))
}

/** 单用户任务是否在跑 */
export function userBusy (qq) {
  return state.users.has(String(qq))
}
