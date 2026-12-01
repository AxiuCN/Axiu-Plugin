/**
 * 账号删除操作 — 按「#uid 图序号」定位，级联规则与文档一致：
 *   删 uid：只删手动注册
 *   删 ck ：删 CK + 查询池（sk 保留，角色转 sk 来源）
 *   删 sk ：删 sk + 连带 CK + 查询池（角色一并消失）
 */
import stokenStore from '../stokenStore.js'
import { buildAccountView } from './accountView.js'

/**
 * 删除手动注册的 UID
 * @param {object} user NoteUser 实例
 * @param {object} row 视图行
 * @returns {Promise<void>}
 */
export async function deleteUid (user, row) {
  if (row.source !== 'reg') {
    throw new Error('该序号不是手动绑定的 UID；删除 CK / sk 请用 #删除ck / #删除sk')
  }
  user.delRegUid(row.uid, row.game)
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

  // 删 sk：同一 stoken 的多个角色条目会一并删除
  stokenStore.deleteStokenEntry(view.qq, anyUid)

  // 连带删 CK（存在才删）
  const { default: MysUser } = await import('./MysUser.js')
  const mys = user.mysUsers?.[stuid] || await MysUser.create(stuid)
  if (mys) {
    user.mysUsers[stuid] = mys
    await user.delMysUser(stuid)
  }
}

/** 在 sk 账号里按 uid 找 stuid */
function findStuid (view, row) {
  for (const acc of view.skAccounts) {
    if (acc.uids.some(u => u.uid === row.uid)) return acc.stuid
  }
  return ''
}
