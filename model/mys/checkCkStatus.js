/**
 * CK 状态校验 — dailyNote → character → detail 三级（对齐 genshin MysUser.checkCkStatus）
 *
 * 只读：不回写 CK / UID，避免「检查一下状态」把账号数据改掉。
 */
import fetch from 'node-fetch'
import MysApi from './mysApi.js'
import { pickUid } from '../../components/mysFields.js'
import { GAME_BIZ } from '../../components/games.js'

const USER_GAME_URL = 'https://api-takumi.mihoyo.com/binding/api/getUserGameRolesByCookie'
/** 有体力/角色接口可做深度校验的游戏；新游戏没有这些接口，只校验角色列表可取 */
const NOTE_GAMES = new Set(['hk4e_cn', 'hk4e_global', 'hkrpg_cn', 'hkrpg_global', 'nap_cn', 'nap_global'])

/** 取账号角色列表（失败返回 null） */
async function fetchRoles (ck) {
  const res = await fetch(USER_GAME_URL, {
    method: 'get',
    headers: { Cookie: ck },
    signal: AbortSignal.timeout(10000)
  }).catch(() => null)
  if (!res?.ok) return null
  return await res.json().catch(() => null)
}

/**
 * 校验 CK 状态
 * @param {string} ck 完整 cookie
 * @returns {Promise<{status: number, uids: string[], msg: string}>}
 *   status：0 正常 / 1 可查角色但不能查详情 / 2 只能查体力 / 3 失效
 */
export async function checkCkStatus (ck) {
  if (!ck) return { status: 3, uids: [], msg: 'CK 为空' }

  const roleRes = await fetchRoles(ck)
  const list = (roleRes?.data?.list || []).filter(v => GAME_BIZ[v.game_biz])
  if (!list.length) {
    return { status: 3, uids: [], msg: roleRes?.message || 'CK 已失效，请重新扫码登录' }
  }

  // 同上：game_uid 可能为空，兜底取 uid 并丢掉空值（按各游戏的 UID 规则）
  const uids = list.map(v => pickUid(v, GAME_BIZ[v.game_biz])).filter(Boolean)
  // 优先用「UID 有效的老游戏角色」做深度校验；不能拿别的游戏的 UID 顶替（尤其新游戏 UID 形态与老游戏不同）
  const noteCandidates = list
    .filter(v => NOTE_GAMES.has(v.game_biz))
    .map(v => {
      const game = GAME_BIZ[v.game_biz]
      return { game, uid: pickUid(v, game) }
    })
    .filter(item => item.uid)
  // 没有可用的老游戏 UID（纯新游戏账号，或老游戏 UID 字段全为空）→ 降级为「角色列表可取即正常」
  if (!noteCandidates.length) return { status: 0, uids, msg: 'CK 状态正常' }
  const { game, uid: noteUid } = noteCandidates[0]
  const api = new MysApi(noteUid, ck, { game, log: false })

  const note = await api.getData('dailyNote')
  if (note?.retcode !== 0 || !note?.data) {
    return { status: 3, uids, msg: note?.message || 'CK 已失效，请重新扫码登录' }
  }

  const role = await api.getData('character')
  if (role?.retcode !== 0 || !role?.data) {
    return { status: 2, uids, msg: '当前 CK 可查询体力，无法查询角色' }
  }

  // 角色详情只有原神有对应端点
  if (game === 'gs') {
    const detail = await api.getData('detail', { avatar_id: 10000021 })
    if (detail?.retcode !== 0 || !detail?.data) {
      return { status: 1, uids, msg: '当前 CK 可查询体力与角色，无法查询角色详情' }
    }
  }

  return { status: 0, uids, msg: 'CK 状态正常' }
}
