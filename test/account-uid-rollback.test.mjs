/** 真实写库失败后，UID 登记、主 UID 和关联 CK 应与数据库一致。 */
import fs from 'node:fs'
import path from 'node:path'
import { checker, importMod, installFrameworkStubs, tmpFile } from './_helper.mjs'

const { check, finish } = checker()
const dir = fs.mkdtempSync(tmpFile('uid-rollback-'))
Object.assign(process.env, {
  AXIU_DB_STORAGE: path.join(dir, 'accounts.db'),
  AXIU_CONFIG_DIR: dir,
  AXIU_STOKEN_DIR: dir
})
installFrameworkStubs()
const uid = '123456789'
const roles = ['hk4e_cn', 'bh3_cn'].map(game_biz => ({ game_biz, game_uid: uid }))
globalThis.fetch = async () => ({ ok: true, json: async () => ({ retcode: 0, data: { list: roles } }) })
const { UserDB, MysUserDB, sequelize } = await importMod('model/db/index.js')
const { default: NoteUser } = await importMod('model/mys/NoteUser.js')
const { accountManager } = await importMod('apps/account.js')
const { bindCk } = await importMod('model/mys/ckBind.js')
const app = new accountManager()
app.replyView = async () => {}

for (const [i, table] of ['Users', 'AxiuGamePreferences'].entries()) {
  const qq = String(836000 + i)
  const id = String(95800000 + i)
  const ck = `ltuid=${id};cookie_token=fixture;`
  const game = i ? 'bh3' : 'gs'
  const prefix = i ? '#崩三' : '#原神'
  const other = '223456789'
  const { user } = await bindCk({ user_id: qq }, ck)
  const event = msg => ({ user_id: qq, msg, reply: async () => {} })
  const change = async (adding, blocked) => {
    const e = event(prefix + (adding ? '绑定uid ' + uid : '删除uid1'))
    if (blocked) await sequelize.query(`CREATE TRIGGER refuse BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT, 'rollback'); END`)
    try {
      if (adding) await app.bindUid(e)
      else await app.delCmd(e)
    } catch (err) {
      if (!blocked || !err.parent?.message?.includes('rollback')) throw err
    } finally {
      if (blocked) await sequelize.query('DROP TRIGGER refuse')
    }
    return e.user
  }
  const registered = ds => ds.data[uid]?.type === 'reg'
  const verify = async (name, current, expected, main) => {
    const row = await UserDB.findByPk(qq)
    const ds = current.getGameDs(game)
    check(table + name + '：登记与主 UID 一致', [ds, current.db.games[game], row.games[game]]
      .every(v => registered(v) === expected && v.uid === main))
    check(table + name + '：CK 和归属不变', row.ltuids === id && (await MysUserDB.find(id)).ck === ck)
    if (i) {
      const [rows] = await sequelize.query('SELECT games FROM AxiuGamePreferences WHERE userId = ?', { replacements: [qq] })
      const prefs = JSON.parse(rows[0].games)[game]
      check(table + name + '：偏好表一致', registered(prefs) === expected && prefs.uid === main)
    }
  }

  await user.addRegUid(other, game)
  await verify('登记失败', await change(true, true), false, other)
  await verify('登记重试', await change(true, false), true, uid)
  await verify('撤销失败', await change(false, true), true, uid)
  const e = event('#星铁绑定uid ' + other)
  await app.bindUid(e)
  await verify('其他游戏随后写入', e.user, true, uid)
  await verify('撤销重试', await change(false, false), false, uid)

  // 历史关联中可能有同一 QQ 下未完整导入的另一账号。UID 命令不能顺手删掉它。
  const links = '95900000,' + id
  await UserDB.update({ ltuids: links }, { where: { id: qq } })
  e.user._delCache()
  const keptLinks = async () => (await UserDB.findByPk(qq)).ltuids === links
  await app.bindUid(event(prefix + '绑定uid ' + other))
  check(table + '：登记保留历史关联', await keptLinks())
  const select = event(prefix + 'uid1')
  await sequelize.query(`CREATE TRIGGER refuse BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT, 'rollback'); END`)
  try {
    await app.uidCmd(select)
  } catch (err) {
    if (!err.parent?.message?.includes('rollback')) throw err
  } finally {
    await sequelize.query('DROP TRIGGER refuse')
  }
  check(table + '：切换失败时主 UID 不变', select.user.getUid(game) === other &&
    select.user.db.games[game].uid === other && (await UserDB.findByPk(qq)).games[game].uid === other)
  await app.uidCmd(event(prefix + 'uid1'))
  check(table + '：重试切换保留历史关联', await keptLinks() && (await UserDB.findByPk(qq)).games[game].uid === uid)
  await app.delCmd(event(prefix + '删除uid2'))
  const after = await UserDB.findByPk(qq)
  check(table + '：撤销保留历史关联和有效 CK', after.ltuids === links && !after.games[game].data[other] &&
    (await MysUserDB.find(id)).ck === ck)
}

const manual = await NoteUser.create('836002')
manual.addRegUid(uid, 'gs', false)
check('延迟保存仍同步可见且未落库', manual.getUid('gs') === uid && !(await UserDB.findByPk(manual.qq)).games.gs.uid)
await manual.save()
check('显式保存后生效', (await UserDB.findByPk(manual.qq)).games.gs.uid === uid)

await sequelize.query("CREATE TRIGGER refuse BEFORE UPDATE ON Users BEGIN SELECT RAISE(ABORT, 'rollback'); END")
const warn = logger.warn
try {
  const failed = new Promise(resolve => { logger.warn = resolve })
  check('自动登记仍同步返回 UID', manual.autoRegUid(uid, 'sr') === uid && manual.getUid('sr') === uid)
  await failed
  check('自动登记失败后撤销未保存的 UID', !manual.hasUid(uid, 'sr') && !manual.getUid('sr') &&
    !(await UserDB.findByPk(manual.qq)).games.sr.uid)
} finally {
  logger.warn = warn
  await sequelize.query('DROP TRIGGER refuse')
}
await sequelize.close()
finish()
