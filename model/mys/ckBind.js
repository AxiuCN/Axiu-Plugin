/**
 * CK 绑定 — 把米游社 cookie 写进框架用户库（Users / MysUsers）
 *
 * 对齐 genshin `model/user.js` 的 bing() 写库部分：
 *   setCkData → reqMysUid（补全该账号的角色）→ NoteUser.addMysUser → 查询池
 * 与上游的差别：不经过命令层，也不发「绑定成功 + 使用说明」那套文案——回执由调用方决定。
 */
import NoteUser, { isCanonicalLtuid } from './NoteUser.js'
import MysUser from './MysUser.js'
import { MysUserDB, sequelize } from '../db/index.js'
import { invalidateGenshin } from './BaseModel.js'
import { clearRefreshFailure } from './ckRefresh.js'

// 直接检查原串。先转 Map 会覆盖重复键，重建 v2 cookie 又会抹掉别名之间的差异。
export function credentialAccount (raw) {
  let account = ''
  let hasAccount = false
  const fields = /(?:^|;)\s*((?:ltuid|account_id)(?:_v2)?|stuid|uid|login_uid)\s*=([^;]*)/g
  for (const [, key, value] of String(raw || '').matchAll(fields)) {
    const id = value.trim()
    if (!isCanonicalLtuid(id) || (account && account !== id)) return ''
    // login_uid 只用于核对登录票据，单独出现不作为互通绑定的账号。
    if (key !== 'login_uid') hasAccount = true
    account = id
  }
  return hasAccount ? account : ''
}

/** 换票前独立读取原账号行，不让后续登录改写校验依据。 */
export async function prepareBinding (ltuid) {
  if (!isCanonicalLtuid(ltuid)) throw new Error('账号格式不正确，请重新扫码')
  const candidate = new MysUser(ltuid, { cache: false })
  await candidate.initDB()
  return candidate
}

/**
 * 绑定 cookie 到指定用户
 * @param {object} e 事件对象（取 user_id；会回写 e.user）
 * @param {string} ck 完整 cookie 串（须含 ltuid）
 * @param {{candidate?: MysUser, checkTicket?: () => Promise<boolean>}} [options] 换票前的账号与原票复核
 * @returns {Promise<{ltuid: string, uids: object, user: NoteUser, mys: MysUser, binding: object}>}
 * @throws {Error} cookie 不完整、校验失败、账号已归属其他 QQ
 */
export async function bindCk (e, ck, { candidate, checkTicket } = {}) {
  const ltuid = /(?:^|;)\s*ltuid=([^;]*)/.exec(ck)?.[1]?.trim()
  if (!ltuid) throw new Error('cookie 不完整（缺少 ltuid），请重新扫码')
  if (credentialAccount(ck) !== ltuid) throw new Error('cookie 的 ltuid 格式不正确或账号信息不一致，请重新扫码')

  candidate ??= await prepareBinding(ltuid)
  if (String(candidate.ltuid) !== ltuid) throw new Error('换票账号不一致，请重新扫码')
  candidate.setCkData({ ck })
  const ret = await candidate.reqMysUid({ save: false })
  if (ret.status !== 0) throw new Error(ret.msg || 'cookie 校验失败')

  const qq = await NoteUser.resolveQq(e)
  const draft = new NoteUser(qq, { cache: false })
  await sequelize.transaction(async transaction => {
    await draft.initDB(false, transaction)
    // Sequelize 更新一条已经删除的记录时可能返回成功，随后保存用户就会留下悬空关联。
    const original = candidate.db
    const current = await MysUserDB.findByPk(ltuid, { transaction })
    if (original.isNewRecord ? current : !current || current.ck !== original.ck || current.device !== original.device) {
      throw new Error('绑定已变更，请重新查看账号列表')
    }
    if (checkTicket && !await checkTicket()) throw new Error('SK 已变更，请重新查看账号列表')
    await candidate.db.saveDB(candidate, transaction)
    await draft.addMysUser(candidate, transaction)
    if (draft.mysUsers[ltuid] !== candidate) {
      throw new Error('该米游社账号已绑定其他 QQ，需原绑定者发送 #删除ck 后才能转移')
    }
  })

  // 两张表都提交后再更新原实例，已持有对象的调用方也能看到新凭据。
  const binding = candidate.bindingSnapshot()
  clearRefreshFailure(ltuid)
  const mys = Object.assign(new MysUser(ltuid), candidate)
  draft.mysUsers[ltuid] = mys
  const user = Object.assign(new NoteUser(qq), draft)
  e.user = user
  invalidateGenshin('mys', ltuid)
  invalidateGenshin('user', qq)
  // 查询池在缓存未命中时可以从账号表恢复，不能把已落库的绑定报成失败。
  await mys.initCache().catch(() => logger.warn('[Axiu-Plugin] 账号已绑定，查询池待重建'))
  return { ltuid, uids: mys.uids, user, mys, binding }
}
