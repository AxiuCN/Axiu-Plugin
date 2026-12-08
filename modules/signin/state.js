/**
 * 签到运行标记（Redis，按日）—— 断点重跑的唯一依据
 *
 * 进程内的批量锁重启就没了，唯一能跨重启的痕迹只有 Redis。这里只记一件事：
 * **当天这轮批量签到跑完没有**。写 done 的时机是「一轮结束且没有抛异常」，
 * 中途崩掉不写（下次启动才有得补）。
 */
import { cstParts } from '../../components/cst.js'

const KEY_ROOT = 'Axiu:signin:state'
const TTL_SECONDS = 7 * 24 * 3600

const pad2 = v => String(v).padStart(2, '0')

/**
 * 东八区日期（`2026-12-09`），与报告日期口径一致
 * @param {Date} [date]
 * @returns {string}
 */
export function signinDay (date = new Date()) {
  const p = cstParts(date)
  return `${p.y}-${pad2(p.m)}-${pad2(p.d)}`
}

/**
 * 当日状态键
 * @param {string} [day]
 * @returns {string}
 */
export function stateKey (day = signinDay()) {
  return `${KEY_ROOT}:${day}`
}

/**
 * 读当天状态
 * @param {string} [day]
 * @returns {Promise<object|null>} `{ done: true, at, reason, count }` 或 null
 */
export async function readState (day = signinDay()) {
  const raw = await redis.get(stateKey(day))
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

/**
 * 当天这轮批量是否已经跑过
 * @param {string} [day]
 * @returns {Promise<boolean>}
 */
export async function isDone (day = signinDay()) {
  return !!(await readState(day))?.done
}

/**
 * 标记当天这轮批量已完成
 * @param {string} [day]
 * @param {object} [info] 附带上轮信息（reason / count）
 * @returns {Promise<string>} 写入的原始值
 */
export async function markDone (day = signinDay(), info = {}) {
  const value = JSON.stringify({ done: true, at: Date.now(), ...info })
  await redis.set(stateKey(day), value, { EX: TTL_SECONDS })
  return value
}

const RESULTS_ROOT = 'Axiu:signin:results'
const CURSOR_ROOT = 'Axiu:signin:cursor'

/**
 * 当日逐人结果键（Hash：qq → 结果 JSON）
 * @param {string} [day]
 * @returns {string}
 */
export function resultsKey (day = signinDay()) {
  return `${RESULTS_ROOT}:${day}`
}

/**
 * 当日断点游标键（最后开始处理的 qq）
 * @param {string} [day]
 * @returns {string}
 */
export function cursorKey (day = signinDay()) {
  return `${CURSOR_ROOT}:${day}`
}

/**
 * 读当天已完成的逐人结果（按 qq 排序，保证报告稳定）
 * @param {string} [day]
 * @returns {Promise<object[]>}
 */
export async function readResults (day = signinDay()) {
  const raw = (await redis.hGetAll(resultsKey(day))) || {}
  const list = []
  for (const qq of Object.keys(raw)) {
    try {
      const item = JSON.parse(raw[qq])
      if (item?.qq) list.push(item)
    } catch { /* 单条坏了只丢这一条，不拖垮整轮 */ }
  }
  return list.sort((a, b) => String(a.qq).localeCompare(String(b.qq)))
}

/**
 * 记一个人的结果（断点重跑的续跑依据；同时让崩溃那轮的明细不丢）
 * @param {string} [day]
 * @param {object} result signUser 的返回值
 * @returns {Promise<boolean>}
 */
export async function saveResult (day = signinDay(), result = {}) {
  if (!result?.qq) return false
  const { qq, games, bbs, cloud } = result
  await redis.hSet(resultsKey(day), String(qq), JSON.stringify({ qq: String(qq), games, bbs, cloud }))
  await redis.expire(resultsKey(day), TTL_SECONDS)
  return true
}

/**
 * 记断点游标（最后开始处理的 qq），崩溃后能说出断在哪个人
 * @param {string} [day]
 * @param {string|number} qq
 * @returns {Promise<void>}
 */
export async function setCursor (day = signinDay(), qq = '') {
  if (!qq) return
  await redis.set(cursorKey(day), String(qq), { EX: TTL_SECONDS })
}

/**
 * 读断点游标
 * @param {string} [day]
 * @returns {Promise<string>} 没跑过返回空串
 */
export async function readCursor (day = signinDay()) {
  return (await redis.get(cursorKey(day))) || ''
}
