/**
 * 查询鉴权 — 取当前用户/目标用户的游戏 UID 与可用 CK
 *
 * 对齐 genshin `model/mys/mysInfo.js` 的 `getUid` / `checkUidBing` 行为，去掉命令层与提示文案：
 * 取不到 UID 时返回 false，由调用方决定回执（避免同一条命令回两条「请绑定」）。
 */
import NoteUser from './NoteUser.js'
import MysUser from './MysUser.js'

/**
 * 取查询目标 UID
 * @param {object} e 事件对象
 * @param {boolean} matchMsgUid 是否允许从消息正文/群名片里取 UID
 * @returns {Promise<string|false>} UID；取不到返回 false
 */
export async function getUid (e, matchMsgUid = true) {
  const game = e?.game || (e?.isSr ? 'sr' : 'gs')

  // @ 目标用户**必须最先判断**：@ 别人的查询不能把对方的 UID 登记到发送者名下。
  // miao 这类插件解析出目标 uid 后会回写 e.uid，若先命中下面「命令参数」那条分支，
  // autoRegUid 就会写错人（现场：A 查完 B 的面板，A 的 #uid 里出现了 B 的 UID）。
  if (e.at) {
    const atUser = await NoteUser.create(e.at)
    const uid = atUser.getUid(game)
    return uid ? String(uid) : false
  }

  const user = await NoteUser.create(e)
  // 事件上已带 UID（命令参数 / 消息内解析）：登记为主 UID
  if (e.uid && matchMsgUid) return user.autoRegUid(String(e.uid), game)

  const matchUid = text => {
    const re = game === 'zzz'
      ? /(1[0-9]|[1-9])[0-9]{8}|[1-9][0-9]{7}/
      : /(18|[1-9])[0-9]{8}/
    return re.exec(text || '')?.[0] || false
  }

  // 依次尝试：消息内 UID → 当前绑定 UID → 群名片内 UID
  let uid = matchMsgUid
    ? (matchUid(e.msg) || user.getUid(game) || matchUid(e.sender?.card))
    : user.getUid(game)

  if (!uid) return false
  return user.autoRegUid(String(uid), game)
}

/**
 * 按 UID 找可用的 CK（仅使用 UID 本人绑定的 CK）
 *
 * 兜底：`MysUsers.uids` 是按游戏记的，扫码/绑定只记了当时拉到的那个游戏时，
 * 另一个游戏的 UID 就查不到 CK（现场：账号有 CK、`uids.sr` 为空，星铁命令被误判「没有 CK」）。
 * 传了 `qq` 且该 QQ 名下**只有一个**带 CK 的米游社账号时，若那个账号在该游戏下没有任何 UID 记录，
 * 就用它。账号里已经记了该游戏的角色却不含此 UID，仍然拒绝——避免串号。
 * @param {string} uid 游戏 UID
 * @param {string} game 游戏标识
 * @param {string} [qq] 发起查询的 QQ（本人或被 @ 者），用于兜底
 * @returns {Promise<object|false>} MysUser 实例；无绑定 CK 时返回 false
 */
export async function checkUidBing (uid, game = 'gs', qq = '') {
  const ckUser = await MysUser.getByQueryUid(uid, game, true)
  if (ckUser && ckUser.ck) return ckUser
  if (!qq) return false
  try {
    const user = await NoteUser.create(String(qq))
    const mysList = Object.values(user?.mysUsers || {}).filter(mys => mys?.ck)
    if (mysList.length !== 1) return false
    const only = mysList[0]
    // 该账号在这个游戏下没有任何 UID 记录 → 属于登记缺口，可以借它查
    if ((only.uids?.[game] || []).length) return false
    return only
  } catch {
    return false
  }
}
