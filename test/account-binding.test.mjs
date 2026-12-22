/** 拒绝绑定与事务回滚必须保留原归属、账号行和已预热的查询对象。 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { checker, importMod, installFrameworkStubs, tmpFile } from './_helper.mjs'

const { check, finish } = checker()
installFrameworkStubs()
process.env.AXIU_DB_STORAGE = tmpFile('account-binding.db')
const dir = fs.mkdtempSync(tmpFile('account-sk-'))
process.env.AXIU_STOKEN_DIR = dir
process.env.AXIU_CONFIG_DIR = dir
fs.rmSync(process.env.AXIU_DB_STORAGE, { force: true })
let response
globalThis.fetch = async () => ({ ok: true, json: async () => response })
const { sequelize, MysUserDB, UserDB } = await importMod('model/db/index.js')
const { bindCk } = await importMod('model/mys/ckBind.js')
const { default: MysUser } = await importMod('model/mys/MysUser.js')
const { default: NoteUser } = await importMod('model/mys/NoteUser.js')

const owner = '930001'
const other = '930002'
const account = '91000021'
const uid = '123456781'
const extra = '123456782'
const ck = (id, value) => `ltuid=${id};cookie_token=${value};`
const old = ck(account, 'first')
const next = ck(account, 'second')
const roles = id => ({ retcode: 0, data: { list: [{ game_biz: 'hk4e_cn', game_uid: id }] } })
response = roles(uid)
const live = await bindCk({ user_id: owner }, old)
const cached = await MysUser.getByQueryUid(uid, 'gs', true)
const before = await MysUserDB.find(account)
async function unchanged (name) {
  const row = await MysUserDB.find(account)
  const query = await MysUser.getByQueryUid(uid, 'gs', true)
  check(name + '：保留热缓存和查询数据', [live.mys, cached, query].every(m => m.ck === old && !m.hasUid(extra)))
  check(name + '：保留数据库和唯一归属', row.ck === old && row.updatedAt.getTime() === before.updatedAt.getTime() &&
    !row.uids.gs.includes(extra) && (await NoteUser.findOwnersByLtuid(account)).join() === owner)
}

response = { retcode: -100 }
await assert.rejects(bindCk({ user_id: owner }, next), /失效/)
await unchanged('本人凭据失效')
response = roles(extra)
await assert.rejects(bindCk({ user_id: other }, next), /其他 QQ/)
await unchanged('另一人被拒')
check('被拒者不新增空账号行', !(await UserDB.findByPk(other)))

// 使用 SQLite 触发器，令第二张表写入失败，检查第一张表也撤销。
await sequelize.query("CREATE TRIGGER reject_owner BEFORE INSERT ON Users WHEN NEW.id = '930003' BEGIN SELECT RAISE(ABORT, 'test rollback'); END")
await assert.rejects(bindCk({ user_id: '930003' }, ck('91000022', 'new')))
check('写入归属失败时不遗留账号', !(await MysUserDB.find('91000022')) && !(await UserDB.findByPk('930003')))
await sequelize.query('DROP TRIGGER reject_owner')
await sequelize.query("CREATE TRIGGER reject_update BEFORE UPDATE ON MysUsers BEGIN SELECT RAISE(ABORT, 'test rollback'); END")
await assert.rejects(bindCk({ user_id: owner }, next))
await unchanged('账号表拒绝更新')
await sequelize.query('DROP TRIGGER reject_update')

response = roles('')
await assert.rejects(bindCk({ user_id: owner }, next), /角色/)
await unchanged('本次未取得有效角色')
response = roles(extra)
const bound = await bindCk({ user_id: owner }, next)
check('本人成功重绑同时刷新查询和数据库', (await MysUser.getByQueryUid(extra, 'gs', true)).ck === next &&
  (await MysUserDB.find(account)).ck === next && bound.user.getUid('gs') === uid)
check('首次写入失败后可以重新绑定', (await bindCk({ user_id: '930003' }, ck('91000022', 'new'))).user.qq === '930003')

const { QrLoginApp } = await importMod('apps/qrLogin.js')
const { default: QrUser } = await importMod('model/qrUser.js')
const app = new QrLoginApp()
const replies = []
const event = {
  user_id: other,
  friend: { makeForwardMsg: async list => list.map(x => x.message).join('\n') },
  reply: async text => replies.push(text)
}
const login = { cookie: next, stoken: `stuid=${account};stoken=v2_test;mid=local;ltoken=local;` }
const sk = path.join(dir, other + '.yaml')
fs.writeFileSync(sk, 'existing: {}\n')
let lookups = 0
QrUser.prototype.getData = async (action, params) => {
  lookups++
  if (action === 'exchange') return { data: { token: { token: 'second' } } }
  return params.biz === 'hk4e_cn' ? roles(extra) : { retcode: 0, data: { list: [] } }
}
const rejected = await app._bindSkCK(event, login)
check('扫码被拒不查写 SK，也不回成功标题', rejected === false && lookups === 0 &&
  fs.readFileSync(sk, 'utf8') === 'existing: {}\n' && replies.length === 1 && !replies[0].includes('成功'))
event.user_id = owner
const file = path.join(dir, owner + '.yaml')
fs.writeFileSync(file, 'bad: [')
check('SK 未保存时明确提示部分完成', await app._bindSkCK(event, login) === false &&
  replies.at(-1).includes('SK 未保存') && fs.readFileSync(file, 'utf8') === 'bad: [')
fs.unlinkSync(file)
check('扫码完成后才返回成功', await app._bindSkCK(event, login) === true &&
  replies.at(-1).includes('扫码登录成功') && fs.readFileSync(file, 'utf8').includes(extra))
// 扩展分区和共享 Users 行要么同时写成功，要么一起回滚。
await sequelize.query("CREATE TRIGGER reject_extra BEFORE INSERT ON AxiuGamePreferences BEGIN SELECT RAISE(ABORT, 'reject extra'); END")
const manual = await NoteUser.create('930019')
await assert.rejects(manual.addRegUid('12345678', 'bh2'))
check('扩展分区写失败时 Users 行一起回滚', !(await UserDB.find('930019')).games.bh2.uid)
await sequelize.query('DROP TRIGGER reject_extra')

finish()
