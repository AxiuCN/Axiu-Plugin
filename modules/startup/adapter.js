/**
 * 等 OneBot 适配器就绪
 *
 * 启动层的任务要发消息（签到补跑的报告、genshin 切换提示），但启动那一刻适配器
 * 还没连上，直接发必然失败。这里轮询 `Bot.bots`，超时就放弃本次。
 * 框架的 stdin 控制台适配器也会注册一个假 bot（还带头尾齐全的假群、假好友），
 * 它不能收发 QQ 消息，也不能算业务适配器就绪。
 */

export const ADAPTER_WAIT_MS = 10 * 60 * 1000
export const ADAPTER_POLL_MS = 10 * 1000

/**
 * 是否为真实业务适配器（排除 stdin 控制台假 bot）
 * @param {object} bot
 * @returns {boolean}
 */
export function isRealAdapter (bot) {
  return !!bot && bot.adapter?.id !== 'stdin'
}

/**
 * 已连接的 [self_id, bot] 中的真实适配器列表
 * @param {object} [bot]
 * @returns {Array<[string, object]>}
 */
export function realAdapterBots (bot = globalThis.Bot) {
  return Object.entries(bot?.bots || {}).filter(([, item]) => isRealAdapter(item))
}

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
  const ready = () => realAdapterBots(bot).length > 0
  if (ready()) return true
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    await sleep(intervalMs)
    if (ready()) return true
  }
  return false
}
