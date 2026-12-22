/**
 * 账号删除操作 — 按「#uid 图序号」定位，级联规则与文档一致：
 *   删 uid：只删手动注册
 *   删 ck ：删 CK + 查询池（sk 保留，角色转 sk 来源）
 *   删 sk ：删 sk + 连带 CK + 查询池（角色一并消失）
 */
import stokenStore from '../stokenStore.js'
import { buildAccountView } from './accountView.js'
import { LOG_PREFIX } from '../../components/constants.js'

/**
 * 删除手动注册的 UID
 * @param {object} user NoteUser 实例
 * @param {object} row 视图行
 * @returns {Promise<void>}
 */
export async function deleteUid (user, row) {
  // 同一 UID 同时有 SK 和手动登记时，列表去重后仍是 SK 行。
  if (user.getUidData(row.uid, row.game)?.type !== 'reg') {
    if (row.source === 'sk') throw new Error('该角色仅有 SK，没有可撤销的手动登记')
    throw new Error('该序号不是手动绑定的 UID；删除 CK / sk 请用 #删除ck / #删除sk')
  }
  await user.delRegUid(row.uid, row.game)
}

/**
 * 删除 CK（保留 sk）
 * @param {object} user NoteUser 实例
 * @param {object} row 视图行
 * @returns {Promise<void>}
 */
export async function deleteCk (user, row) {
  if (row.source !== 'ck' || !row.ltuid) {
    throw new Error('该序号没有绑定 CK')
  }
  await user.delMysUser(row.ltuid)
}

/**
 * 删除 sk（连带该账号的 CK）
 * @param {object} user NoteUser 实例
 * @param {object} row 视图行
 * @returns {Promise<void>}
 */
export async function deleteSk (user, row) {
  const view = await buildAccountView(user)
  const stuid = row.stuid || findStuid(view, row)
  if (!stuid) throw new Error('该序号没有绑定 sk')

  const acc = view.skAccounts.find(a => String(a.stuid) === String(stuid))
  const anyUid = acc?.uids?.[0]?.uid
  if (!anyUid) throw new Error('未找到 sk 条目，请重新扫码登录')

  // 删 sk：按 stuid 定位账号（跨游戏同 UID 时不能只看 UID），同一 stoken 的多个角色条目会一并删除
  // 外部插件的 SK 交给下游删除，自有文件出错时不能继续删 CK。
  if (view.skSource === 'axiu' && !stokenStore.deleteStokenEntry(view.qq, anyUid, stuid)) {
    throw new Error('删除 sk 失败，已保留 CK，请稍后重试')
  }

  // 连带删 CK：只删「自己名下」那份记录。
  // QQ 有 sk 条目不等于该账号的 CK 记在自己名下（双绑、或扫码后 CK 绑定被拒都会留下这种状态），
  // 这种情况下只删 sk，不去销毁别人名下的账号记录。
  if (user.mysUsers?.[stuid]) {
    await user.delMysUser(stuid)
  } else {
    logger?.warn(`${LOG_PREFIX}[账号管理] ltuid:${stuid} 的 CK 不在当前 QQ 名下，只删 sk 条目`)
  }
}

/** 在 sk 账号里按 uid + 游戏找 stuid（同 UID 跨游戏/跨账号时不能只凭 uid） */
function findStuid (view, row) {
  for (const acc of view.skAccounts) {
    if (acc.uids.some(u => u.uid === row.uid && (!row.game || !u.game || u.game === row.game))) return acc.stuid
  }
  return ''
}
