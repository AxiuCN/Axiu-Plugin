/** 在原版和转发版的隔离 TRSS 副本中各运行一次。进程之间只保留临时数据库。 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { appRoot, importMod, installFrameworkStubs, tmpFile } from './_helper.mjs'

const db = tmpFile('dual-install.db')
if (!process.argv[2]) {
  fs.rmSync(db, { force: true })
  for (const step of ['bind', 'restart', 'verify']) {
    const proc = spawnSync(process.execPath, [process.argv[1], step], { stdio: 'inherit', timeout: 60000 })
    if (proc.status !== 0) process.exit(1)
  }
  fs.rmSync(db)
  console.log('双安装回归通过')
  process.exit(0)
}

installFrameworkStubs()
process.env.AXIU_DB_STORAGE = db
const roles = { gs: '100000001', sr: '200000001', zzz: '300000001' }
globalThis.fetch = async () => ({
  ok: true,
  json: async () => ({ retcode: 0, data: { list: [
    { game_biz: 'hk4e_cn', game_uid: roles.gs },
    { game_biz: 'hkrpg_cn', game_uid: roles.sr },
    { game_biz: 'nap_cn', game_uid: roles.zzz }
  ] } })
})
const { default: cfg } = await importMod('../../lib/config/config.js')
Object.defineProperty(cfg, 'db', { value: { dialect: 'sqlite', storage: db, logging: false } })
assert.equal(cfg.db.storage, db)
const { ready, UserDB } = await importMod('model/db/index.js')
await ready()
const { default: G } = await importMod('../genshin/model/mys/NoteUser.js')
const { default: GMysUser } = await importMod('../genshin/model/mys/MysUser.js')
const { default: A } = await importMod('model/mys/NoteUser.js')
const { bindCk } = await importMod('model/mys/ckBind.js')
const qq = '10000002'
// 独立的纯手动账号：原版 genshin 保存原神后，新游戏的选择仍须跨进程可读。
const manual = '10000003'
const rolesExtra = { bh3: '123456789', bh2: '12345678', wd: '123456789', pet: '123456789' }
if (process.argv[2] === 'bind') {
  const profile = await A.create(manual)
  for (const [game, uid] of Object.entries(rolesExtra)) profile.addRegUid(uid, game, false)
  await profile.save()
  const legacy = await G.create(manual)
  legacy.addRegUid('100000008', 'gs', false)
  await legacy.save()
} else {
  const profile = await A.create(manual)
  for (const [game, uid] of Object.entries(rolesExtra)) {
    assert.equal(profile.getUid(game), process.argv[2] === 'restart' ? uid : '')
  }
  if (process.argv[2] === 'verify') {
    console.log('新游戏手动登记删除后重启验证通过')
    process.exit(0)
  }
  for (const [game, uid] of Object.entries(rolesExtra)) await profile.delRegUid(uid, game)
  const legacy = await G.create(manual)
  legacy.addRegUid('100000007', 'gs', false)
  await legacy.save()
}
const before = await G.create(qq)
if (process.argv[2] === 'bind') {
  assert.equal(Boolean(before.hasCk), false)
  await GMysUser.create('90000001')
  const { user } = await bindCk({ user_id: qq }, 'ltuid=90000001;account_id=90000001;cookie_token=test;')
  user.addRegUid('200000009', 'sr', false)
  user.setMainUid(roles.sr, 'sr', false)
  await user.save()
}
const external = await G.create(qq)
assert.ok(external.hasCk)
assert.equal(external.getCkUid('sr'), roles.sr)
external.autoRegUid('100000002', 'gs')
const user = await A.create(qq)
const row = await UserDB.find(qq)
for (const [game, uid] of Object.entries(roles)) {
  assert.equal(external.getUid(game), uid)
  assert.equal(user.getUid(game), uid)
  assert.equal(row.games[game].uid, uid)
}
assert.ok(row.games.sr.data['200000009'])
if (process.argv[2] === 'restart') {
  external.addRegUid('100000009', 'gs', false)
  await external.save()
  const latest = await A.create(qq)
  assert.equal(latest.getUid('gs'), '100000009')
  await latest.delRegUid('100000009', 'gs')
  await latest.delRegUid('200000009', 'sr')
  const after = await G.create(qq)
  assert.equal(Boolean(after.hasUid('200000009', 'sr')), false)
  for (const [game, uid] of Object.entries(roles)) assert.equal(after.getUid(game), uid)
}
console.log(fs.existsSync(path.join(appRoot, 'plugins/genshin/model/mys/BaseModel.js')) ? '原版' : '转发版', process.argv[2], '通过')
process.exit(0)
