/**
 * 游戏区服缓存 —— 新游戏签到（luna）要用角色列表里的 role.region
 *
 * 原神/星铁/绝区零的 region 仍按 UID 前缀推断；新游戏（崩坏3 / 崩坏学园2 /
 * 未定事件簿 / 星布谷地）的 region 值（android01 / cn_gf01 / prod_gf_cn …）
 * 因游戏而异，必须用 getUserGameRolesByCookie 返回的 role.region。
 *
 * 写入时机：reqMysUid / qrUser.seachUid 拿到角色列表时顺手写 Redis；
 * 读取：签到 runner；缓存缺失时按账号补拉一次角色列表（只补 region，不回填 UID）。
 */
import { gameKeyOfBiz, usesRegionCache } from '../../components/games.js'
import { pickUid } from '../../components/mysFields.js'

const PREFIX = 'Axiu-Plugin:game-region:'
const keyOf = (game, uid) => `${PREFIX}${game}:${uid}`

/**
 * 写一条区服缓存（Redis 不可用/失败时静默，签到侧会再补拉）
 * @param {string} game
 * @param {string|number} uid
 * @param {string} region
 */
export async function saveGameRegion (game, uid, region) {
  if (!game || !uid || !region || !usesRegionCache(game)) return
  try {
    if (typeof redis !== 'undefined' && redis?.set) await redis.set(keyOf(game, uid), String(region))
  } catch { /* 缓存失败不影响主流程 */ }
}

/**
 * 读一条区服缓存
 * @param {string} game
 * @param {string|number} uid
 * @returns {Promise<string>}
 */
export async function getGameRegion (game, uid) {
  if (!game || !uid) return ''
  try {
    if (typeof redis === 'undefined' || !redis?.get) return ''
    return (await redis.get(keyOf(game, uid))) || ''
  } catch {
    return ''
  }
}

/**
 * 取区服；缓存缺失时用 CK 拉一次角色列表补齐所有游戏的缓存
 * @param {{game: string, uid: string, ck: string, regions?: Map}} p
 * @returns {Promise<string>} 取不到返回空串（调用方按失败处理）
 */
export async function ensureGameRegion ({ game, uid, ck, regions = new Map() }) {
  const key = keyOf(game, uid)
  if (regions.has(key)) return regions.get(key)
  const cached = await getGameRegion(game, uid)
  if (cached) return cached
  if (!ck) return ''
  try {
    const res = await fetch('https://api-takumi.mihoyo.com/binding/api/getUserGameRolesByCookie', {
      method: 'get',
      headers: { Cookie: ck },
      signal: AbortSignal.timeout(10000)
    })
    if (!res?.ok) return ''
    const json = await res.json()
    for (const role of json?.data?.list || []) {
      const roleGame = gameKeyOfBiz(role.game_biz)
      if (!roleGame || !usesRegionCache(roleGame)) continue
      const roleUid = pickUid(role, roleGame)
      if (!roleUid || !role.region) continue
      // 本轮直接使用角色接口结果，Redis 写失败不影响当前账号签到。
      regions.set(keyOf(roleGame, roleUid), String(role.region))
      await saveGameRegion(roleGame, roleUid, role.region)
    }
  } catch { /* 网络失败按取不到处理 */ }
  return regions.get(key) || ''
}
