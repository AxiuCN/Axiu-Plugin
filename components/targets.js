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
 * 随机等待（毫秒）
 *
 * 报告按「master → 各群」逐个发，相邻两条之间随机间隔，避免连续投递被适配器丢弃
 * （线上出现过 group message delivery was not confirmed）。
 * @param {number} [min] 下限
 * @param {number} [max] 上限
 * @returns {Promise<void>}
 */
export function sleepRandom (min = 3000, max = 7000) {
  const ms = min + Math.floor(Math.random() * Math.max(0, max - min))
  return new Promise(resolve => setTimeout(resolve, ms))
}
