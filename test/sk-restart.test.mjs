/** 在真实子进程中途退出，验证 SQLite 回滚和已提交两种状态。 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { checker, importMod, installFrameworkStubs, tmpFile } from './_helper.mjs'

const [phase, root, multi] = process.argv.slice(2)
const uid = '123456789'
const qq = '753000'
const id = '93600001'
if (!phase) {
  const { check, finish } = checker()
  for (const moment of ['before', 'after']) {
    for (const size of ['single', 'multi']) {
      const dir = fs.mkdtempSync(tmpFile('sk-restart-'))
      for (const step of [moment, 'verify-' + moment, 'verify-' + moment]) {
        const child = spawnSync(process.execPath, [process.argv[1], step, dir, size], { encoding: 'utf8', timeout: 30000 })
        check([moment, size, step].join(' '), child.status === (step === moment ? 88 : 0), child.stderr)
      }
    }
  }
  finish()
} else {
  installFrameworkStubs()
  process.env.AXIU_DB_STORAGE = path.join(root, 'models.db')
  process.env.AXIU_STOKEN_DIR = root
  const { ready, UserDB, MysUserDB, sequelize } = await importMod('model/db/index.js')
  await ready()
  const { default: store } = await importMod('model/stokenStore.js')
  const { accountManager } = await importMod('apps/account.js')
  const file = path.join(root, qq + '.yaml')
  const entries = { [uid]: { stuid: id, uid, game: 'gs', stoken: 'v2_test' } }
  if (multi === 'multi') entries.extra = { uid: '223456789', game: 'sr', stuid: '93600002', stoken: 'v2_other' }
  const raw = '# original\n' + JSON.stringify(entries)
  if (phase.startsWith('verify-')) {
    const kept = phase === 'verify-before'
    assert.equal(!!(await MysUserDB.find(id))?.ck, kept)
    assert.equal((await UserDB.findByPk(qq)).ltuids === id, kept)
    if (kept) assert.equal(fs.readFileSync(file, 'utf8'), raw)
    else assert.equal(store.getOwnStoken(qq)[uid], undefined)
    assert.deepEqual(store.getOwnStoken(qq).extra, entries.extra)
    assert(!fs.readdirSync(root).some(f => f.endsWith('.pending')))
    await sequelize.close()
    process.exit(0)
  }
  await MysUserDB.upsert({ ltuid: id, ck: 'ltuid=' + id + ';cookie_token=test;', uids: { gs: [uid] } })
  await UserDB.upsert({ id: qq, ltuids: id, games: { gs: { uid, data: {} } } })
  fs.writeFileSync(file, raw)
  const transaction = sequelize.transaction
  sequelize.transaction = async function (...args) {
    const run = args.pop()
    await transaction.call(this, ...args, async tx => {
      await run(tx)
      assert.equal(store.getOwnStoken(qq)[uid], undefined)
      if (phase === 'before') process.exit(88)
    })
    process.exit(88)
  }
  const app = new accountManager()
  app.replyView = async () => {}
  await app.delCmd({ user_id: qq, msg: '#删除sk1', reply: async () => {} })
  assert.fail('未到达预定中断点')
}
