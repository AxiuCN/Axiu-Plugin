import { createRequire } from 'node:module'

// 与框架的 node-schedule 使用同一份解析器，兼容 pnpm 不提升间接依赖的安装方式。
const { parseExpression } = createRequire(import.meta.resolve('node-schedule'))('cron-parser')

/** 框架忽略旧版锅巴的第七段年份，保留五段（无秒）和六段的原义。 */
export function normalizeCron (cron) {
  const fields = String(cron ?? '').trim().split(/\s+/)
  if (fields.length === 7) fields.pop()
  return fields.join(' ')
}

/** 只计算下一次触发时间，不在框架中注册任务。 */
export function nextCronDate (expr, after = new Date()) {
  // cron-parser 会为缺失的字段填默认值，空串也能被解析成每分钟一次。
  const count = expr.split(' ').length
  if (count !== 5 && count !== 6) return null
  try {
    return parseExpression(expr, { currentDate: after }).next().toDate()
  } catch {
    return null
  }
}
