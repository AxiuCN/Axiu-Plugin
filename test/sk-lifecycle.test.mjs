/** 真实账号入口、SQLite、票据文件；只替代角色接口和图片回复。 */
import fs from 'node:fs'
import path from 'node:path'
import { checker, importMod, installFrameworkStubs, tmpFile } from './_helper.mjs'

const { check, finish } = checker()
const root = fs.mkdtempSync(tmpFile('lifecycle-'))
const own = path.join(root, 'own')
const external = path.join(root, 'external')
for (const dir of [own, external]) fs.mkdirSync(dir)
Object.assign(process.env, {
  AXIU_DB_STORAGE: path.join(root, 'test.db'),
  AXIU_STOKEN_DIR: own,
  AXIU_STOKEN_FALLBACK: external
})
installFrameworkStubs()
const uid = '123456789'
const other = '123456788'
const roles = [{ game_biz: 'hk4e_cn', game_uid: other }, { game_biz: 'hkrpg_cn', game_uid: uid }]
globalThis.fetch = async url => ({
  ok: true, json: async () => ({ retcode: 0, data: { list: String(url).includes('getUserGameRolesByCookie') ? roles : [] } })
})
const { ready, MysUserDB, UserDB, sequelize } = await importMod('model/db/index.js')
await ready()
const { bindCk } = await importMod('model/mys/ckBind.js')
const { findStokenByLtuid } = await importMod('model/mys/ckRefresh.js')
const { default: store } = await importMod('model/stokenStore.js')
const { accountManager } = await importMod('apps/account.js')
const app = new accountManager()
app.replyView = async () => {}
const { QrLoginApp } = await importMod('apps/qrLogin.js')
const scan = new QrLoginApp()
const mismatch = await scan._bindSkCK({ user_id: '712345', reply: () => {} }, {
  cookie: 'ltuid=93420001;cookie_token=test;',
  stoken: 'stuid=93420002;stoken=v2_test;ltoken=test;mid=test;'
})
check('扫码凭据账号不一致时在写 CK 前拒绝', !mismatch && !(await MysUserDB.find('93420001')))
let rejectedAlias = false
try {
  await bindCk({ user_id: '712345' }, 'ltuid=93420003;account_id_v2=93420004;cookie_token=test;')
} catch { rejectedAlias = true }
check('同一份 CK 中不同账号字段互相冲突时拒绝', rejectedAlias && !(await MysUserDB.find('93420003')))
let i = 0
async function fixture () {
  const qq = String(71500 + ++i)
  const id = String(93200000 + i)
  const { user } = await bindCk({ user_id: qq }, 'ltuid=' + id + ';cookie_token=test;')
  const row = { uid, stuid: id, stoken: 'v2_test' }
  const file = path.join(own, qq + '.yaml')
  const ext = path.join(external, qq + '.yaml')
  const replies = []
  const event = { user_id: qq, reply: text => replies.push(text) }
  const intact = async () => !!(await MysUserDB.find(id))?.ck &&
    (await UserDB.findByPk(qq)).ltuids === id && !!user.mysUsers[id]?.ck
  return { qq, id, row, file, ext, replies, event, intact }
}

for (const msg of ['#原神删除sk', '#删除sk', '#删除sk2']) {
  const { qq, row, event, intact } = await fixture()
  store.saveBingStoken(qq, { [uid]: row })
  await app.bindUid({ ...event, msg: '#原神绑定uid ' + uid })
  const handled = await app.delCmd({ ...event, msg })
  check(msg + ' 同号原神登记不能删除星铁旧票和 CK',
    handled === true && await intact() && store.getOwnStoken(qq)[uid]?.stuid === row.stuid)
}

for (const mode of ['仅外部', '双份', '自有损坏', '外部损坏', '别的账号']) {
  const { row, file, ext, replies, event, intact } = await fixture()
  const data = JSON.stringify({ [uid]: { ...row, game: 'sr' } })
  if (mode !== '仅外部') fs.writeFileSync(file, mode === '自有损坏' ? '[bad' : data)
  const raw = mode === '外部损坏' ? '[bad' : mode === '别的账号' ? data.replace(row.stuid, '99900111') : data
  fs.writeFileSync(ext, raw)
  const handled = await app.delCmd({ ...event, msg: '#删除sk' })
  check(mode + ' 不把命令交给下游，不修改外部文件', handled === true && fs.readFileSync(ext, 'utf8') === raw)
  check(mode + ' 仅明确无副本时允许级联', mode === '别的账号'
    ? !fs.existsSync(file) && !(await MysUserDB.find(row.stuid))
    : replies.length > 0 && await intact() && (mode === '仅外部' || fs.existsSync(file)))
}

{
  const { qq, row, file } = await fixture()
  const complete = { ...row, game: 'gs', uid: other, mid: 'test' }
  store.saveBingStoken(qq, { [uid]: { ...row, game: 'sr', stoken: '' } })
  store.saveBingStoken(qq, { ['gs:' + other]: complete })
  const hit = await findStokenByLtuid(row.stuid)
  check('自动刷新优先选同一条完整 v2 票', hit?.stoken?.mid === 'test' && hit.stoken.stoken === row.stoken)
  const before = fs.readFileSync(file, 'utf8')
  let rejected = false
  try { store.saveBingStoken(qq, { [uid]: { ...row, stuid: '99900222', game: 'gs' } }) } catch { rejected = true }
  check('直接写入不能覆盖其他账号的同键记录', rejected && fs.readFileSync(file, 'utf8') === before)
}

{
  const { qq, row, file, event, intact } = await fixture()
  store.saveBingStoken(qq, { [uid]: { ...row, game: 'sr' } })
  const before = fs.readFileSync(file, 'utf8')
  // 在事务回调结束、真正 COMMIT 前抛错，由 Sequelize 执行真实回滚。
  const transaction = sequelize.transaction
  let fired = false
  sequelize.transaction = function (...args) {
    const run = args.pop()
    return transaction.call(this, ...args, async tx => {
      await run(tx)
      fired = !fs.existsSync(file)
      throw new Error('injected pre-commit failure')
    })
  }
  try { await app.delCmd({ ...event, msg: '#删除sk' }) } finally { sequelize.transaction = transaction }
  check('提交前失败恢复原文件、CK、绑定和内存', fired && await intact() &&
    fs.existsSync(file) && fs.readFileSync(file, 'utf8') === before)
}
{
  const { qq, id, row, event } = await fixture()
  store.saveBingStoken(qq, { [uid]: { ...row, game: 'sr', mid: 'fixture' } })
  const { refreshCkByLtuid } = await importMod('model/mys/ckRefresh.js')
  const { default: QrUser } = await importMod('model/qrUser.js')
  const get = QrUser.prototype.getData
  QrUser.prototype.getData = async () => ({ data: { token: { token: 'new' } } })
  try {
    const ck = (await MysUserDB.find(id)).ck
    const refreshed = await refreshCkByLtuid(id, { ck })
    check('自动刷新能更新原账号', !!refreshed && (await MysUserDB.find(id)).ck === refreshed)
    await app.delCmd({ ...event, msg: '#删除ck' })
    const late = await refreshCkByLtuid(id, { ck: refreshed })
    check('残留 SK 不能让自动刷新重新建立已解绑的 CK', !late && !(await MysUserDB.find(id)) &&
      !(await UserDB.findByPk(qq)).ltuids && !!store.getOwnStoken(qq)[uid])
  } finally { QrUser.prototype.getData = get }
}
await sequelize.close()
finish()
