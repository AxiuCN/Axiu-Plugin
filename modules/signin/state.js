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
