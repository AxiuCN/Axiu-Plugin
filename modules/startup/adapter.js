/**
 * 等 OneBot 适配器就绪
 *
 * 启动层的任务要发消息（签到补跑的报告、genshin 切换提示），但启动那一刻适配器
 * 还没连上，直接发必然失败。这里轮询 `Bot.bots`，超时就放弃本次。
 */

export const ADAPTER_WAIT_MS = 10 * 60 * 1000
export const ADAPTER_POLL_MS = 10 * 1000

/**
 * @param {{timeoutMs?: number, intervalMs?: number, bot?: object, sleep?: Function}} [options]
 * @returns {Promise<boolean>} 就绪返回 true，超时 false
 */
export async function waitForAdapter ({
  timeoutMs = ADAPTER_WAIT_MS,
  intervalMs = ADAPTER_POLL_MS,
  bot = globalThis.Bot,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
} = {}) {
  const ready = () => Object.keys(bot?.bots || {}).length > 0
  if (ready()) return true
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    await sleep(intervalMs)
    if (ready()) return true
  }
  return false
}
