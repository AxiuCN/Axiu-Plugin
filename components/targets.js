/**
 * 发送目标筛选 —— 配置里的 masterQQ / 群号可能是占位符
 *
 * TRSS 的 `other.yaml` 允许 masterQQ 写成 `stdin`（控制台模式占位符），框架的 getter 会原样
 * 保留成字符串；直接 `Number()` 得到 NaN，适配器报 `user_id: expected a positive integer`。
 * 这里只留正整数字符串，其它（占位符、0、空串）由调用方记日志。
 */

/**
 * 从配置的目标列表里取出纯数字账号
 * @param {Array<string|number>|string|number} list 目标列表
 * @returns {string[]} 数字账号（字符串形态，保持原始位数）
 */
export function numericIds (list = []) {
  const arr = Array.isArray(list) ? list : [list]
  const out = []
  for (const value of arr) {
    const text = String(value ?? '').trim()
    if (/^[1-9]\d*$/.test(text) && !out.includes(text)) out.push(text)
  }
  return out
}

/**
 * 文本按长度切块（适配器的单条消息有上限，长报告要拆条）
 *
 * 只在换行处切，避免把一个 UID / 一句话劈成两半。
 * @param {string} text 原文
 * @param {number} [size] 每块上限（字符数）
 * @returns {string[]}
 */
export function chunkText (text, size = 1500) {
  const lines = String(text || '').split('\n')
  const chunks = []
  let buf = ''
  for (const line of lines) {
    if (buf && buf.length + line.length + 1 > size) {
      chunks.push(buf)
      buf = line
    } else {
      buf = buf ? `${buf}\n${line}` : line
    }
  }
  if (buf) chunks.push(buf)
  return chunks
}