/** 查询目标用户解析 — 支持 `@` 查询别人的数据，文案不暴露内部 UID
 *
 * 约定：
 * - 有 `e.at` 且不是自己 → 查被 @ 的人；否则查发送者
 * - @ 他人时按 QQ 直接建实例，**不继承调用方的 mainId / 事件对象缓存**，
 *   否则对方没有绑定时会被主号（或事件里的旧身份）带偏
 * - 失败文案只说「谁没绑定 / 谁没有该游戏角色」，绝不把 UID 写进群消息
 */
import NoteUser from '../model/mys/NoteUser.js'

/** 游戏显示名（文案用） */
const GAME_NAME = { gs: '原神', sr: '星铁', zzz: '绝区零' }

/**
 * 解析查询目标
 * @param {object} e 事件对象
 * @returns {Promise<{qq: string, user: object, isSelf: boolean}>}
 */
export async function resolveTarget (e) {
  const self = String(e?.user_id ?? '')
  const at = e?.at ? String(e.at) : ''
  if (!at || at === self) {
    return { qq: self, user: await NoteUser.create(e), isSelf: true }
  }
  return { qq: at, user: await NoteUser.create(at), isSelf: false }
}

/**
 * 把事件身份换成 `@` 目标（给「按目标账号读写」的命令用，如更新抽卡记录）
 *
 * 未 `@` / `@` 自己时**原样返回 e**，调用方不用写分支；`@` 他人时返回事件副本：
 * `user_id` / `user` 换成目标、`uid` 清空（发送者的命令参数不许串进来），
 * 其余字段（msg / group_id / reply / bot）沿用原事件，所以回执仍发回同一个会话。
 * @param {object} e 事件对象
 * @param {'gs'|'sr'|'zzz'} game 游戏
 * @returns {Promise<{target: object, event: object, uid: string, isSelf: boolean}>}
 */
export async function rebindTargetEvent (e, game = 'gs') {
  const self = String(e?.user_id ?? '')
  const at = e?.at ? String(e.at) : ''
  // 本人路径不调 resolveTarget：NoteUser.create(e) 会把 e.user 换成库里的实例，
  // 对已注入过用户的调用方（以及回归套件里的替身）是副作用，这里保持原样。
  if (!at || at === self) {
    return { target: { qq: self, user: e?.user, isSelf: true }, event: e, uid: String(e?.uid || ''), isSelf: true }
  }
  const user = await NoteUser.create(at)
  const event = Object.assign(Object.create(Object.getPrototypeOf(e)), e, {
    user_id: at,
    user,
    uid: '',
    at: ''
  })
  return { target: { qq: at, user, isSelf: false }, event, uid: String(user.getUid(game) || ''), isSelf: false }
}

/**
 * 「查不到目标用户数据」的提示
 *
 * 三种情况分开说，行动项只给真正能操作的人：
 * - 完全没绑米游社账号 → 自己才提示扫码
 * - 绑了账号但该游戏没有角色 / CK 里没记这个游戏 → 提示登录游戏或刷新 CK
 * - @ 别人时一律只说「对方」，不让发送者去扫码
 * @param {object} param
 * @param {boolean} param.isSelf 是否查询本人
 * @param {'gs'|'sr'|'zzz'} param.game 游戏
 * @param {boolean} param.hasCk 目标是否绑过任意米游社账号
 * @returns {string}
 */
export function noDataTip ({ isSelf = true, game = 'gs', hasCk = false } = {}) {
  const name = GAME_NAME[game] || '游戏'
  if (!hasCk) {
    return isSelf ? '尚未绑定Cookie，请发送 #扫码登录 绑定账号后重试' : '对方尚未绑定Cookie...'
  }
  return isSelf ? `尚未绑定${name}UID，请发送 #扫码登录 或 #刷新ck 绑定账号后重试` : `对方未绑定${name}账号...`
}