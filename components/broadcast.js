/**
 * 扫码登录结果广播 —— 生态约定：伪造一条「用户自己发的私聊消息」再 emit 回事件总线
 *
 * 依据 TRSS-Plugin `Apps/miHoYoLogin.js` 的 `makeMessage()`：登录成功后把
 * `stoken=…;stuid=…;mid=…` 与 cookie 串各当成一条私聊消息 emit 回去，
 * xiaoyao-cvs-plugin（rule `^(.*)stoken=(.*)$`）这类插件靠自己的「粘贴即绑定」规则接住，
 * 不需要任何跨插件 API。
 *
 * 本模块只负责发，不负责绑：Axiu 自己的数据在扫码流程里已经落盘。
 * 事件带 `axiuBroadcast` 标记，Axiu 的监听器据此跳过（`apps/bindInterop.js`），避免回环。
 */

/** 广播标记字段名 */
export const BROADCAST_FLAG = 'axiuBroadcast'

/**
 * 是否为本插件发出的广播事件
 * @param {object} e 事件对象
 * @returns {boolean}
 */
export function isAxiuBroadcast (e) {
  return e?.[BROADCAST_FLAG] === true
}

/**
 * 构造一条伪造的私聊事件
 * @param {object} e 原事件（取发送者信息）
 * @param {string} text 消息文本
 * @returns {object}
 */
function buildEvent (e, text) {
  return {
    self_id: e.self_id,
    message_id: e.message_id,
    user_id: e.user_id,
    sender: e.sender,
    friend: e.friend,
    // 别人的回执照常回给用户；Axiu 自己的监听器不回（见 apps/bindInterop.js）
    reply: (msg, quote, opts) => e.reply?.(msg, quote, opts),
    post_type: 'message',
    message_type: 'private',
    sub_type: 'friend',
    message: [{ type: 'text', text }],
    raw_message: text,
    [BROADCAST_FLAG]: true
  }
}

/**
 * 广播扫码登录结果
 * @param {object} e 原事件
 * @param {{stoken?: string, cookie?: string}} data 登录结果
 * @returns {number} 实际发出的事件条数（0 表示没有可发的内容）
 */
export function broadcastLogin (e, data = {}) {
  const texts = [data.stoken, data.cookie]
    .filter(text => typeof text === 'string' && text.length > 0)
  if (texts.length === 0) return 0

  const Bot = globalThis.Bot
  if (typeof Bot?.em !== 'function') {
    logger?.warn('[Axiu-Plugin][broadcast] Bot.em 不可用，跳过广播')
    return 0
  }

  for (const text of texts) {
    try {
      Bot.em('message.private.friend', buildEvent(e, text))
    } catch (err) {
      logger?.warn(`[Axiu-Plugin][broadcast] 广播失败: ${err.message}`)
    }
  }
  logger?.info(`[Axiu-Plugin][broadcast] 已广播 ${texts.length} 条登录结果`)
  return texts.length
}
