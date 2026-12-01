/**
 * CK 绑定 — 把米游社 cookie 写进框架用户库（Users / MysUsers）
 *
 * 对齐 genshin `model/user.js` 的 bing() 写库部分：
 *   setCkData → reqMysUid（补全该账号的角色）→ NoteUser.addMysUser → 查询池
 * 与上游的差别：不经过命令层，也不发「绑定成功 + 使用说明」那套文案——回执由调用方决定。
 */
import NoteUser from './NoteUser.js'
import MysUser from './MysUser.js'
import MysUtil from './MysUtil.js'

/**
 * 绑定 cookie 到指定用户
 * @param {object} e 事件对象（取 user_id；会回写 e.user）
 * @param {string} ck 完整 cookie 串（须含 ltuid）
 * @returns {Promise<{ltuid: string, uids: object, user: NoteUser, mys: MysUser}>}
 * @throws {Error} cookie 不完整、校验失败、账号已归属其他 QQ
 */
export async function bindCk (e, ck) {
  const ltuid = MysUtil.getLtuid(ck)
  if (!ltuid) throw new Error('cookie 不完整（缺少 ltuid），请重新扫码')

  const mys = await MysUser.create(ltuid)
  if (!mys) throw new Error('账号记录创建失败，请稍后重试')

  mys.setCkData({ ck, ltuid })
  const ret = await mys.reqMysUid()
  if (ret.status !== 0) throw new Error(ret.msg || 'cookie 校验失败')

  const user = await NoteUser.create(e)
  await user.addMysUser(mys)
  // 归属校验拦下时不会挂载：该 CK 已属于其他 QQ
  if (!user.mysUsers?.[ltuid]) {
    throw new Error('该米游社账号已绑定其他 QQ，需原绑定者发送 #删除ck 后才能转移')
  }

  await mys.initCache()
  await user.save()
  return { ltuid, uids: mys.uids, user, mys }
}
