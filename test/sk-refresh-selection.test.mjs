/** 真实扫码入库后，自动续票只能使用当前绑定对应的 SK。 */
import fs from 'node:fs'
import path from 'node:path'
import { checker, importMod, installFrameworkStubs, tmpFile } from './_helper.mjs'

const { check, finish } = checker()
const root = fs.mkdtempSync(tmpFile('sk-selection-'))
const external = path.join(root, 'external')
fs.mkdirSync(external)
Object.assign(process.env, {
  AXIU_DB_STORAGE: path.join(root, 'users.db'),
  AXIU_STOKEN_DIR: root,
  AXIU_STOKEN_FALLBACK: external,
  AXIU_CONFIG_DIR: root
})
installFrameworkStubs()
const roles = [{ game_biz: 'hk4e_cn', game_uid: '123456789' }, { game_biz: 'hkrpg_cn', game_uid: '223456789' }]
let partial = false
const calls = []
globalThis.fetch = async (url, options) => {
  const u = new URL(url)
  const biz = u.searchParams.get('game_biz')
  // 第二次扫码时，模拟 SK 归档只拿到星铁角色，旧原神条目仍在文件里。
  const list = roles.filter(r => !biz || (biz === r.game_biz && !(partial && biz === 'hk4e_cn')))
  let payload = { retcode: 0, data: { list } }
  if (u.pathname.endsWith('/exchange')) {
    const token = JSON.parse(options.body).src_token.token
    calls.push(token)
    payload = token === 'v2_new' ? { retcode: 0, data: { token: { token: 'fresh' } } } : { retcode: -100 }
  }
  return { ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload) }
}

const { QrLoginApp } = await importMod('apps/qrLogin.js')
const { buildV2Cookie } = await importMod('components/mysCookie.js')
const { refreshCkByLtuid } = await importMod('model/mys/ckRefresh.js')
const { MysUserDB, UserDB, sequelize } = await importMod('model/db/index.js')
const { default: store } = await importMod('model/stokenStore.js')
const app = new QrLoginApp()

for (const [i, mode] of ['冷却中重登', '冷却中转移', '主号后别名', '别名后主号', '重登仅返回星铁', '自有空票'].entries()) {
  const qq = String(774000 + i)
  const other = String(775000 + i)
  const id = String(96100000 + i)
  const cookie = v => buildV2Cookie({ stuid: id, mid: 'mid', ltoken: v, cookieToken: v })
  const refresh = v => refreshCkByLtuid(id, { ck: cookie(v) })
  const login = async (user_id, v) => {
    const e = { user_id, reply: async () => {}, friend: { makeForwardMsg: async list => list } }
    const ok = await app._bindSkCK(e, {
      cookie: cookie(v), stoken: `stuid=${id};stoken=v2_${v};ltoken=${v};mid=mid;`
    })
    check(mode + '：扫码保存 ' + v, ok && (await MysUserDB.find(id)).ck === cookie(v))
    return e.user
  }
  if (mode.includes('别名')) await redis.set('Yz:NoteUser:mainId:' + other, qq)
  if (mode !== '自有空票') {
    const user = await login(mode === '别名后主号' ? other : qq, 'old')
    if (mode.startsWith('冷却')) {
      calls.length = 0
      check(mode + '：连续失败只尝试一次换票', !await refresh('old') && !await refresh('old') && calls.length === 2)
      if (mode === '冷却中转移') await user.delMysUser(id)
    }
  }
  partial = mode === '重登仅返回星铁'
  const target = mode === '冷却中转移' || mode === '主号后别名' ? other : qq
  const unrelated = { stuid: '96660000', game: 'gs', uid: '122233344', stoken: 'v2_other', mid: 'other', ltoken: 'other' }
  if (partial) store.saveBingStoken(qq, { [unrelated.uid]: unrelated })
  await login(target, 'new')
  if (partial) {
    const rows = store.getOwnStoken(qq)
    check('未返回的原神角色保留原游戏和 UID，改用本次完整登录票', rows['123456789']?.game === 'gs' &&
      rows['123456789'].uid === '123456789' && rows['123456789'].stoken === 'v2_new' && rows['123456789'].ltoken === 'new')
    check('其他账号的票和角色信息不变', JSON.stringify(rows[unrelated.uid]) === JSON.stringify(unrelated))
  }
  partial = false
  if (mode === '自有空票') {
    const file = path.join(root, qq + '.yaml')
    fs.copyFileSync(file, path.join(external, qq + '.yaml'))
    const rows = store.getOwnStoken(qq)
    for (const row of Object.values(rows)) row.stoken = ''
    fs.writeFileSync(file, JSON.stringify(rows))
  }
  calls.length = 0
  const fresh = await refresh('new')
  check(mode + '：立即用新票续期并写回当前归属', calls.length === 2 && calls.every(t => t === 'v2_new') &&
    fresh?.includes('cookie_token=fresh;') && (await MysUserDB.find(id)).ck === fresh &&
    (await UserDB.findByPk(mode === '冷却中转移' ? other : qq)).ltuids === id)
}
// 星铁曾在记录账号快照前单独选票，导致同 CK 转移时旧票写入新账号。
{
  const { default: MysSrApi } = await importMod('model/mys/mysSrApi.js')
  const { bindCk } = await importMod('model/mys/ckBind.js')
  const id = '96100100'
  const ck = `ltuid=${id};cookie_token=first;`
  const bind = async qq => {
    const { user } = await bindCk({ user_id: qq }, ck)
    const uid = '223456789'
    store.saveBingStoken(qq, { [uid]: { uid, game: 'sr', stuid: id, mid: 'mid', stoken: 'v2_new' } })
    return user
  }
  const former = await bind('777001')
  let transferred = false
  UserDB.addHook('afterFind', 'move-owner', async (_, options) => {
    if (options.transaction) return
    UserDB.removeHook('afterFind', 'move-owner')
    await former.delMysUser(id)
    await bind('777002')
    transferred = true
  })
  const api = new MysSrApi('223456789', ck)
  let retried = false
  api.getData = async () => { retried = true; return { retcode: 0 } }
  await api._refreshCkAndRetry({ reply: () => {} }, { retcode: 10001 }, 'index', {})
  UserDB.removeHook('afterFind', 'move-owner')
  check('星铁选票期间同 CK 转移不写回、不重试', transferred && !retried &&
    (await MysUserDB.find(id)).ck === ck && (await UserDB.findByPk('777002')).ltuids === id)
}
await sequelize.close()
finish()
