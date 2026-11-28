/**
 * 米游社的日期口径 —— 一律按 **UTC+8** 计
 *
 * 米游社的时间戳与「期数/刷新日」都是东八区墙上时间。直接用 `new Date()` 的
 * `getFullYear()/getMonth()/getDate()` 会跟着**服务器时区**走：在 UTC 主机上，
 * 04:00（UTC+8）的刷新点会落到前一天 20:00，期数、按月统计、日志分文件都会差一期/一天。
 *
 * 用法：
 * - 解析带时钟的时间字符串时显式写 `+08:00`（本模块的 `CST_TZ`）
 * - 需要「东八区的年月日时分」时用 `cstParts()`，不要再调本地时区的 getter
 */

/** UTC+8 相对 UTC 的偏移（毫秒） */
export const CST_OFFSET_MS = 8 * 60 * 60 * 1000

/** 拼 `+08:00` 后缀用（`new Date('2024-06-16T04:00:00' + CST_TZ)`） */
export const CST_TZ = '+08:00'

/**
 * 把任意时刻转成「UTC+8 墙上时间」的 Date —— 之后用 `getUTC*` 读即得东八区数值
 * @param {Date|number|string} [date] 默认当前时刻
 * @returns {Date}
 */
export function toCst (date = new Date()) {
  const d = date instanceof Date ? date : new Date(date)
  return new Date(d.getTime() + CST_OFFSET_MS)
}

/**
 * 东八区的年月日时分秒
 * @param {Date|number|string} [date]
 * @returns {{y:number,m:number,d:number,h:number,mi:number,s:number}}
 */
export function cstParts (date = new Date()) {
  const d = toCst(date)
  return {
    y: d.getUTCFullYear(),
    m: d.getUTCMonth() + 1,
    d: d.getUTCDate(),
    h: d.getUTCHours(),
    mi: d.getUTCMinutes(),
    s: d.getUTCSeconds()
  }
}

const pad2 = (v) => String(v).padStart(2, '0')

/** `20241129`（期号键用） */
export function cstYmdCompact (date = new Date()) {
  const p = cstParts(date)
  return `${p.y}${pad2(p.m)}${pad2(p.d)}`
}

/** `2024.11.29` */
export function cstYmdDotted (date = new Date(), sep = '.') {
  const p = cstParts(date)
  return `${p.y}${sep}${pad2(p.m)}${sep}${pad2(p.d)}`
}

/** `2024.11.29 20:32:43` */
export function cstDateTime (date = new Date(), sep = '.') {
  const p = cstParts(date)
  return `${p.y}${sep}${pad2(p.m)}${sep}${pad2(p.d)} ${pad2(p.h)}:${pad2(p.mi)}:${pad2(p.s)}`
}

/** `11-29 20:32:43` */
export function cstMdHms (date = new Date()) {
  const p = cstParts(date)
  return `${pad2(p.m)}-${pad2(p.d)} ${pad2(p.h)}:${pad2(p.mi)}:${pad2(p.s)}`
}

/** `11月` */
export function cstMonthLabel (date = new Date()) {
  return `${cstParts(date).m}月`
}