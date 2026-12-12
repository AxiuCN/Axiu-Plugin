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