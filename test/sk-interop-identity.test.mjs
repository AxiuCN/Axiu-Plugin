/** 验证原始账号字段，避免互通重组 cookie 时把冲突抹掉。 */
import fs from 'node:fs'
import path from 'node:path'
import { checker, installFrameworkStubs, importMod, tmpFile } from './_helper.mjs'

const { check, finish } = checker()
const dir = fs.mkdtempSync(tmpFile('interop-identity-'))
Object.assign(process.env, {
  AXIU_DB_STORAGE: path.join(dir, 'test.db'),
  AXIU_CONFIG_DIR: dir,
  AXIU_STOKEN_DIR: dir
})
installFrameworkStubs()
const uid = '123456789'
const roles = [{ game_biz: 'hk4e_cn', game_uid: uid }]
let requests = 0
globalThis.fetch = async url => {
  requests++
  const list = String(url).includes('getUserGameRolesByCookie') ? roles : []
  return { ok: true, json: async () => ({ retcode: 0, data: { list } }) }
}
const { ready, sequelize, UserDB, MysUserDB } = await importMod('model/db/index.js')
await ready()
const { BindInteropApp } = await importMod('apps/bindInterop.js')
const { QrLoginApp } = await importMod('apps/qrLogin.js')
const { bindCk } = await importMod('model/mys/ckBind.js')
const { default: QrUser } = await importMod('model/qrUser.js')
const { default: store } = await importMod('model/stokenStore.js')
QrUser.prototype.getData = async (name, params) => {
  requests++
  if (name === 'exchange') return { data: { token: { token: 'test' } } }
  return { retcode: 0, data: { list: params.biz === 'hk4e_cn' ? roles : [] } }
}
const app = new BindInteropApp()
const qq = '961000'
let replies = 0
const event = msg => ({ user_id: qq, isPrivate: true, msg, reply: () => { replies++ } })
const a = '93400101'
const b = '93400102'
const ck = 'cookie_token=test;ltoken=test'
const sk = 'stoken=v2_test;mid=test'
for (const [name, method, raw] of [
  ['CK 别名冲突', 'onCookie', `ltuid=${a};account_id_v2=${b};${ck}`],
  ['CK 重复键冲突', 'onCookie', `ltuid=${b};ltuid=${a};${ck}`],
  ['CK 空别名', 'onCookie', `ltuid=${a};account_id=;${ck}`],
  ['CK 登录票据账号冲突', 'onCookie', `ltuid=${a};login_uid=${b};${ck}`],
  ['v2 字段冲突', 'onCookie', `ltuid_v2=${a}; account_id_v2 = ${b};cookie_token_v2=test;ltoken_v2=test`],
  ['无 ltoken 的 CK 冲突', 'onCookie', `ltuid=${a};account_id=${b};cookie_token=test`],
  ['SK 别名冲突', 'onStoken', `stuid=${a};ltuid=${b};${sk}`],
  ['SK 重复键冲突', 'onStoken', `stuid=${b};stuid=${a};${sk}`],
  ['SK 格式错误', 'onStoken', `stuid=0${a};${sk}`]
]) {
  const before = requests
  const handled = await app[method](event(raw))
  check(name + '时静默接管，不换票、不查角色', handled && !replies && requests === before)
}
const beforeScan = requests
const scanEvent = { user_id: qq, reply: () => {}, friend: { makeForwardMsg: async list => list } }
const scanned = await new QrLoginApp()._bindSkCK(scanEvent, {
  cookie: `ltuid=${a};${ck}`,
  stoken: `stuid=${b};stuid=${a};${sk}`
})
check('扫码 SK 的重复账号冲突时不写 CK', !scanned && requests === beforeScan)
check('拒绝后没有 CK、SK 或用户关联', !(await UserDB.findByPk(qq)) &&
  !(await MysUserDB.find(a)) && !(await MysUserDB.find(b)) && !fs.existsSync(path.join(dir, qq + '.yaml')))

await app.onCookie(event(`ltuid=${a};ltuid=${a};account_id_v2=${a};${ck}`))
check('同值重复账号允许绑定', (await MysUserDB.find(a))?.ck.includes('ltuid_v2=' + a))
await app.onCookie(event(`account_id_v2=${b};cookie_token_v2=test;ltoken_v2=test`))
check('只有 v2 字段的 CK 仍能绑定', (await MysUserDB.find(b))?.ck.includes('ltuid=' + b))
await app.onStoken(event(`stuid=${a};ltuid=${a};${sk}`))
check('同账号 SK 仍能换票并静默保存', !replies && store.getOwnStoken(qq)[uid]?.stuid === a)
const saved = (await MysUserDB.find(a)).ck
let rejected = false
try {
  await bindCk({ user_id: qq }, `ltuid=${a};login_uid=${b};cookie_token=replace;`)
} catch (err) { rejected = /账号信息不一致/.test(err.message) }
check('直接绑定同样拒绝冲突，不覆盖现有 CK', rejected && (await MysUserDB.find(a)).ck === saved)

const getData = QrUser.prototype.getData
for (const [i, stage] of ['扫码查角色', '互通查角色', '互通换票'].entries()) {
  const user_id = String(965000 + i)
  const id = String(93500000 + i)
  const scan = new QrLoginApp()
  const login = version => scan._bindSkCK({ ...scanEvent, user_id }, {
    cookie: `ltuid=${id};cookie_token=${version};`,
    stoken: `stuid=${id};stoken=v2_${version};mid=test;ltoken=${version};`
  })
  let changed = false
  QrUser.prototype.getData = async function (type, params) {
    if (type === (i === 2 ? 'exchange' : 'userGameInfo')) {
      QrUser.prototype.getData = getData
      changed = await login('second')
    }
    return getData.call(this, type, params)
  }
  if (i === 0) check('旧扫码不广播成功', !await login('first'))
  else await app.onStoken({ ...event(`stuid=${id};stoken=v2_first;mid=test;`), user_id })
  QrUser.prototype.getData = getData
  check(stage + '期间重登保留新 CK 与 SK', changed &&
    (await MysUserDB.find(id)).ck.includes('cookie_token=second;') &&
    store.getOwnStoken(user_id)[uid]?.stoken === 'v2_second')
}
await sequelize.close()
finish()
