/**
 * 账号删除操作 — 按「#uid 图序号」定位，级联规则与文档一致：
 *   删 uid：只删手动注册
 *   删 ck ：删 CK + 查询池（sk 保留，角色转 sk 来源）
 *   删 sk ：删 sk + 连带 CK + 查询池（角色一并消失）
 */
import stokenStore, { selectStoken } from '../stokenStore.js'

/**
 * 删除手动注册的 UID
 * @param {object} user NoteUser 实例
 * @param {object} row 视图行
 * @returns {Promise<void>}
 */
export async function deleteUid (user, row) {
  // 合并视图优先显示 CK 或 SK，撤销登记要查该游戏的原始记录。
  if (user.getGameDs(row.game).data[row.uid]?.type !== 'reg') {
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
  if (row.ambiguous) throw new Error('无法确认该角色的账号归属，已停止删除')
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
  if (row.ambiguous) throw new Error('无法确认该角色的游戏或账号归属，已停止删除，请先核对绑定')
  // CK 行与 SK 行共用账号 ID。旧票缺少游戏标记时，按角色 UID 反查可能选中别的账号。
  const stuid = row.source === 'ck' ? row.ltuid : row.stuid
  if (!stuid) throw new Error('该序号没有绑定 sk')
  // 视图能列出只有角色信息的旧记录。级联前须确认该账号确有票，外部来源也一样。
  const own = stokenStore.getOwnStoken(user.qq, { forUpdate: true })
  stokenStore.assertNoExternalCopy(user.qq, stuid)
  if (!selectStoken(own, { stuid })) throw new Error('该序号没有绑定 sk')
  const remove = () => {
    if (!stokenStore.deleteStokenEntry(user.qq, row.uid, stuid)) {
      throw new Error('删除 sk 失败，已保留 CK，请稍后重试')
    }
  }
  // 仅有 SK 时没有权力处理其他 QQ 名下的 CK。
  if (!user.mysUsers?.[stuid]) return remove()
  await stokenStore.removeWithAccounts(user.qq, stuid, remove, beforeCommit => user.delMysUser(stuid, beforeCommit))
}
