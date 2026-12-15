/**
 * 按会话类型拼 `@` 段
 *
 * OneBot v11 的私聊**不允许** at 元素（`retcode 1400: message element "at" cannot be sent in a private chat`），
 * 私聊里 @ 也没有意义；群聊保留「@ 发送者 + 内容」的原体验。
 * @param {object} e 事件对象
 * @param {...any} content 消息内容（文本 / 图片 / 消息段）
 * @returns {any[]} 发出去的消息数组
 */
export function withAt (e, ...content) {
  const isPrivate = e?.isPrivate === true || e?.message_type === 'private'
  if (isPrivate) return content
  const at = globalThis.segment?.at?.(e?.user_id)
  return at ? [at, ...content] : content
}
