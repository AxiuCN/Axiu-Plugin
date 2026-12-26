/**
 * CK 绑定 — 把米游社 cookie 写进框架用户库（Users / MysUsers）
 *
 * 对齐 genshin `model/user.js` 的 bing() 写库部分：
 *   setCkData → reqMysUid（补全该账号的角色）→ NoteUser.addMysUser → 查询池
 * 与上游的差别：不经过命令层，也不发「绑定成功 + 使用说明」那套文案——回执由调用方决定。
 */
import NoteUser, { isCanonicalLtuid } from './NoteUser.js'
import MysUser from './MysUser.js'
import { sequelize } from '../db/index.js'
import { invalidateGenshin } from './BaseModel.js'

/**
 * 绑定 cookie 到指定用户
 * @param {object} e 事件对象（取 user_id；会回写 e.user）
 * @param {string} ck 完整 cookie 串（须含 ltuid）
 * @returns {Promise<{ltuid: string, uids: object, user: NoteUser, mys: MysUser}>}
 * @throws {Error} cookie 不完整、校验失败、账号已归属其他 QQ
 */
export async function bindCk (e, ck) {
  const ltuid = /(?:^|;)\s*ltuid=([^;]*)/.exec(ck)?.[1]?.trim()
  if (!ltuid) throw new Error('cookie 不完整（缺少 ltuid），请重新扫码')
  if (!isCanonicalLtuid(ltuid)) throw new Error('cookie 的 ltuid 格式不正确，请重新扫码')
  for (const [, id] of ck.matchAll(/(?:^|;)\s*(?:ltuid|account_id)(?:_v2)?=([^;]*)/g)) {
    if (id.trim() !== ltuid) throw new Error('cookie 的账号信息不一致，请重新扫码')
  }

  // create() 会复用查询中的实例，校验和写库只能改局部副本。
  const candidate = new MysUser(ltuid, { cache: false })
  await candidate.initDB()
  candidate.setCkData({ ck })
  const ret = await candidate.reqMysUid({ save: false })
  if (ret.status !== 0) throw new Error(ret.msg || 'cookie 校验失败')

  const qq = await NoteUser.resolveQq(e)
  const draft = new NoteUser(qq, { cache: false })
  await sequelize.transaction(async transaction => {
    await draft.initDB(false, transaction)
    await candidate.db.saveDB(candidate, transaction)
    await draft.addMysUser(candidate, transaction)
    if (draft.mysUsers[ltuid] !== candidate) {
      throw new Error('该米游社账号已绑定其他 QQ，需原绑定者发送 #删除ck 后才能转移')
    }
  })

  // 两张表都提交后再更新原实例，已持有对象的调用方也能看到新凭据。
  const mys = Object.assign(new MysUser(ltuid), candidate)
  draft.mysUsers[ltuid] = mys
  const user = Object.assign(new NoteUser(qq), draft)
  e.user = user
  invalidateGenshin('mys', ltuid)
  invalidateGenshin('user', qq)
  // 查询池在缓存未命中时可以从账号表恢复，不能把已落库的绑定报成失败。
  await mys.initCache().catch(() => logger.warn('[Axiu-Plugin] 账号已绑定，查询池待重建'))
  return { ltuid, uids: mys.uids, user, mys }
}
