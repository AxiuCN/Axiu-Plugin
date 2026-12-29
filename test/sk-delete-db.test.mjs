/** 真实 SQLite 触发器覆盖删除回滚、缓存、扩展分区和多账号清理。 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { checker, importMod, installFrameworkStubs, tmpFile } from './_helper.mjs'

const { check, finish } = checker()
const dir = fs.mkdtempSync(tmpFile('sk-delete-db-'))
process.env.AXIU_DB_STORAGE = path.join(dir, 'users.db')
process.env.AXIU_STOKEN_DIR = dir
process.env.AXIU_CONFIG_DIR = dir
let failBackup = false
installFrameworkStubs({
  beforeWrite (key) {
    if (failBackup && key.includes('del-detail')) throw new Error('backup failed')
  }
})
let roles
globalThis.fetch = async () => ({ ok: true, json: async () => ({ retcode: 0, data: { list: roles } }) })
const { sequelize, UserDB, MysUserDB } = await importMod('model/db/index.js')
const { default: NoteUser } = await importMod('model/mys/NoteUser.js')
const { default: MysUser } = await importMod('model/mys/MysUser.js')
const { bindCk } = await importMod('model/mys/ckBind.js')

let n = 0
async function bind (qq, index = ++n) {
  const id = String(91020000 + index)
  const uid = String(120000000 + index)
  roles = ['hk4e_cn', 'bh3_cn'].map(game_biz => ({ game_biz, game_uid: uid }))
  const { user, mys } = await bindCk({ user_id: qq }, `ltuid=${id};cookie_token=fixture;`)
  return { user, mys, id, uid, index }
}

for (const step of ['DELETE ON MysUsers', 'UPDATE ON Users', 'DELETE ON AxiuGamePreferences', 'redis', 'file', 'duplicate']) {
  const qq = String(741000 + n)
  const { user, mys, id, uid } = await bind(qq)
  if (step === 'duplicate') await UserDB.upsert({ id: '749999', ltuids: id, games: {} })
  const sql = step.includes(' ON ')
  if (sql) await sequelize.query(`CREATE TRIGGER refuse BEFORE ${step} BEGIN SELECT RAISE(ABORT, 'delete test'); END`)
  failBackup = step === 'redis'
  let failed = false
  let called = 0
  try {
    await user.delMysUser(id, () => {
      called++
      if (step === 'file') throw new Error('file failed')
    })
  } catch (err) {
    failed = sql ? err.parent?.message?.includes('delete test') : true
  } finally {
    if (sql) await sequelize.query('DROP TRIGGER refuse')
    failBackup = false
  }
  const row = await UserDB.findByPk(qq)
  const [prefs] = await sequelize.query('SELECT games FROM AxiuGamePreferences WHERE userId = ?', { replacements: [qq] })
  check(step + '：拒绝时没有提前删文件', failed && called === Number(step === 'file'))
  check(step + '：账号、归属和分区偏好均保留', !!(await MysUserDB.find(id))?.ck &&
    row.ltuids === id && row.games.gs.uid === uid && JSON.parse(prefs[0]?.games || '{}').bh3?.uid === uid)
  check(step + '：原实例与查询池仍可用', user.mysUsers[id]?.ck && user.getUid('gs') === uid &&
    user.getUid('bh3') === uid && String(await mys.getQueryLtuid(uid)) === id)
  user._delCache()
  mys._delCache()
  const reread = await NoteUser.create(qq)
  check(step + '：清缓存后凭据与主 UID 一致', reread.mysUsers[id]?.ck && reread.getUid('bh3') === uid)
}

const first = await bind('742000')
const second = await bind('742000')
const { user } = second
const ids = [first.id, second.id]
const extra = '125678912'
await first.mys.addQueryUid(extra)
let called = 0
await sequelize.query(`CREATE TRIGGER refuse BEFORE DELETE ON MysUsers WHEN OLD.ltuid = ${second.id} BEGIN SELECT RAISE(ABORT, 'batch'); END`)
try {
  await assert.rejects(user.delMysUsers(ids, () => { called++ }), err => err.parent?.message?.includes('batch'))
} finally {
  await sequelize.query('DROP TRIGGER refuse')
}
check('同一 QQ 批量清理不会只清一部分', !called && (await MysUserDB.find(first.id))?.ck &&
  (await MysUserDB.find(second.id))?.ck && ids.every(id => user.mysUsers[id]?.ck))
await user.delMysUsers(ids, () => { called++ })
check('同一 QQ 清理触发一次文件回调', called === 1 && !user.hasCk && !user.getUid('bh3'))
const rebind = await bind('742001', second.index)
check('重绑另一账号不接管原账号查询记录', !(await rebind.mys.getQueryLtuid(extra)))
const restored = await bind('742002', first.index)
check('同账号转移后恢复其自己的查询记录', String(await restored.mys.getQueryLtuid(extra)) === first.id)

const account = await bind('743000')
const remove = redis.zRemRangeByScore
let attempted = false
try {
  redis.zRemRangeByScore = async () => { attempted = true; throw new Error('cleanup failed') }
  await account.user.delMysUser(account.id)
} finally {
  redis.zRemRangeByScore = remove
}
check('提交后查询池清理失败不会留下半套凭据', attempted && !(await MysUserDB.find(account.id)) &&
  !(await UserDB.findByPk('743000')).ltuids && !account.user.hasCk && !account.mys.ck)
check('残留查询映射不能返回已删除账号', !(await MysUser.getByQueryUid(account.uid, 'gs', true)) &&
  !(await account.mys.getQueryLtuid(account.uid)))

const old = await bind('744000')
await UserDB.upsert({ id: '744001', ltuids: old.id, games: {} })
await assert.rejects(old.mys.delWithUser(), /归属/)
await UserDB.update({ ltuids: '' }, { where: { id: '744000' } })
await assert.rejects(old.user.delMysUser(old.id), /归属/)
check('旧入口和过期缓存不能误删其他 QQ 的账号', !!(await MysUserDB.find(old.id))?.ck)
await old.mys.delWithUser()
check('旧入口按当前数据库归属清除关联', !(await MysUserDB.find(old.id)) &&
  !(await UserDB.findByPk('744001')).ltuids)
const partial = await bind('744002')
const links = partial.id + ',91999999'
await UserDB.update({ ltuids: links }, { where: { id: '744002' } })
await assert.rejects(partial.user.delMysUser(partial.id), /归属/)
check('未选中账号缺失时不能连带清空其关联', (await UserDB.findByPk('744002')).ltuids === links &&
  !!(await MysUserDB.find(partial.id))?.ck)
const orphan = await bind('745000')
await UserDB.update({ ltuids: '' }, { where: { id: '745000' } })
await orphan.mys.disable()
await MysUser.delDisable()
check('无归属的禁用 CK 仍能清理', !(await MysUserDB.find(orphan.id)))

async function refuses (action) {
  try { await action() } catch (err) { return /归属|其他 QQ|ltuid/.test(err.message) }
  return false
}

const former = await bind('746000')
await former.user.delMysUser(former.id)
const current = await bind('746001', former.index)
check('旧的已删除实例不能再次删除转移后的 CK', await refuses(() => former.mys.delWithUser()) &&
  !!(await MysUserDB.find(current.id))?.ck && (await UserDB.findByPk('746001')).ltuids === current.id)

for (const target of ['746010', '746011']) {
  const previous = await bind('746010')
  const stale = new MysUser(previous.id, { cache: false })
  await stale.initDB()
  await previous.user.delMysUser(previous.id)
  const next = await bind(target, previous.index)
  check('同一份 CK 重绑后拒绝独立旧实例清理 ' + target, stale.ck === next.mys.ck &&
    await refuses(() => stale.delWithUser()) && await refuses(() => next.user.delMysUser(stale)))
  check('新账号行、归属和查询池保持可用 ' + target, (await MysUserDB.find(next.id))?.ck === next.mys.ck &&
    (await UserDB.findByPk(target)).ltuids === next.id && String(await next.mys.getQueryLtuid(next.uid)) === next.id)
  await next.mys.delWithUser()
  check('新实例仍能正常解绑 ' + target, !(await MysUserDB.find(next.id)) && !(await UserDB.findByPk(target)).ltuids)
}

const rotated = await bind('746002')
const detached = new MysUser(rotated.id, { cache: false })
await detached.initDB()
const updated = `ltuid=${rotated.id};cookie_token=next;`
await bindCk({ user_id: '746002' }, updated)
check('旧的独立实例不能删除已更新的 CK', await refuses(() => detached.del()) &&
  (await MysUserDB.find(rotated.id))?.ck === updated)
const alternate = await bind('746003')
const cached = (await MysUser.create(alternate.id)) === alternate.mys
const fresh = new MysUser(alternate.id, { cache: false })
await fresh.initDB()
await fresh.del()
// 与原版 genshin 并存时不共享实例，旧引用无法枚举，但不应再有删除权限。
check('独立实例主动删除后调用者、共享缓存和数据库都清空', !fresh.ck && (!cached || !alternate.mys.ck) &&
  !(await MysUserDB.find(alternate.id)) && !(await MysUser.create(alternate.id)).ck)
check('另一份旧引用不能再次执行删除', await refuses(() => alternate.mys.del()))

const canonical = await bind('747000')
const alias = '0' + canonical.id
const attempt = (qq, id) => bindCk({ user_id: qq }, `ltuid=${id};cookie_token=changed;`)
check('拒绝前导零 ltuid 别名', await refuses(() => attempt('747001', alias)) &&
  !(await UserDB.findByPk('747001')) && (await MysUserDB.find(canonical.id)).ck === canonical.mys.ck)
await UserDB.upsert({ id: '747002', ltuids: alias, games: {} })
check('归属查询覆盖历史别名', (await NoteUser.findOwnersByLtuid(canonical.id)).includes('747002'))
check('历史别名不能绕过删除归属检查', await refuses(() => canonical.user.delMysUser(canonical.id)) &&
  !!(await MysUserDB.find(canonical.id))?.ck)
const shared = await bind('748000')
const original = shared.mys.ck
await UserDB.upsert({ id: '748001', ltuids: shared.id, games: {} })
for (const who of ['748000', '748001']) {
  check('重复归属时拒绝已有绑定者更新 CK ' + who, await refuses(() => attempt(who, shared.id)) &&
    (await MysUserDB.find(shared.id)).ck === original && shared.mys.ck === original)
}
await UserDB.upsert({ id: '749000', ltuids: '91999998', games: {} })
check('绑定另一账号时保留历史悬空关联', await refuses(() => attempt('749000', '91999997')) &&
  !(await MysUserDB.find('91999997')) && (await UserDB.findByPk('749000')).ltuids === '91999998')
await sequelize.close()
finish()
