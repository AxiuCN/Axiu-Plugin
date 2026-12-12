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
import { sequelize, UserDB } from '../db/index.js'
import { invalidateGenshin } from './BaseModel.js'
import stokenStore from '../stokenStore.js'

/**
 * 绑定 cookie 到指定用户
 * @param {object} e 事件对象（取 user_id；会回写 e.user）
 * @param {string} ck 完整 cookie 串（须含 ltuid）
 * @returns {Promise<{ltuid: string, uids: object, user: NoteUser, mys: MysUser}>}
 * @param {object} [sk] 扫码已换取的登录凭据
 */
export async function bindCk (e, ck, sk) {
  const ltuid = MysUtil.getLtuid(ck)
  if (!ltuid) throw new Error('cookie 不完整（缺少 ltuid），请重新扫码')

  if (sk && (sk.stuid !== String(ltuid) || !sk.stoken || !sk.ltoken)) throw new Error('扫码凭据不匹配，请重新扫码')

  // 校验前不改缓存，失败的重新登录不能挤掉其他 QQ 正在用的凭据。
  const pending = new MysUser(ltuid, true)
  await pending.initDB()
  pending.setCkData({ ck })
  const ret = await pending.reqMysUid(false)
  if (ret.status !== 0) throw new Error(ret.msg || 'cookie 校验失败')

  const user = await NoteUser.create(e)
  const next = Object.assign(Object.create(NoteUser.prototype), user, {
    db: await UserDB.find(user.qq),
    _games: structuredClone(user._games),
    mysUsers: { ...user.mysUsers }
  })
  let restoreSk
  try {
    await sequelize.transaction(async transaction => {
      await pending.db.saveDB(pending, transaction)
      await next.addMysUser(pending, transaction)
      if (sk) {
        const entries = Object.fromEntries(ret.roles.map(role => [
          role.uid, { ...role, ...sk, userId: user.qq, is_sign: true }
        ]))
        restoreSk = stokenStore.saveLogin(user.qq, entries)
      }
    })
  } catch (err) {
    restoreSk?.()
    throw err
  }

  const mys = new MysUser(ltuid)
  Object.assign(mys, pending)
  next.mysUsers[ltuid] = mys
  Object.assign(user, next)
  invalidateGenshin('mys', ltuid)
  invalidateGenshin('user', user.qq)
  // Redis 只是查询索引，失败后由按 UID 回查数据库的路径重建。
  await mys.initCache().catch(() => logger.warn('[Axiu-Plugin] 账号已绑定，查询池待重建'))
  return { ltuid, uids: mys.uids, user, mys }
}
