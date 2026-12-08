/**
 * 查询池重建 —— 插件启动时跑一次
 *
 * 「哪条 CK 查过哪个 UID」的池子是按日过期的 Redis 键，重启后必然是空的；
 * 不重建的话，只认本人 CK 的查询（#体力 / #探索 / #原石）会误判成「没有 CK」。
 * 只写 Redis、不联网；跨日那一半由 `MysUser.findCkByDb()` 在查询时兜底。
 */

/**
 * @param {{initUserCk?: Function, log?: object}} [deps]
 * @returns {Promise<{count: number}>} count = 重建了多少个账号
 */
export async function rebuildQueryPool ({ initUserCk, log = globalThis.logger } = {}) {
  const fn = initUserCk || (await import('../../../compat/mys/mysInfo.js')).default.initUserCk
  const count = await fn()
  log?.info?.(`[Axiu-Plugin][启动] 查询池已重建：${count} 个账号`)
  return { count }
}
