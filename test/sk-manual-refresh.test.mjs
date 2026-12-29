/** 手动刷新允许用已有 SK 建 CK，但不能覆盖刷新途中完成的解绑或新登录。 */
import fs from 'node:fs'
import path from 'node:path'
import { checker, importMod, installFrameworkStubs, tmpFile } from './_helper.mjs'

const { check, finish } = checker()
const root = fs.mkdtempSync(tmpFile('sk-manual-'))
Object.assign(process.env, {
  AXIU_DB_STORAGE: path.join(root, 'users.db'),
  AXIU_STOKEN_DIR: root,
  AXIU_STOKEN_FALLBACK: path.join(root, 'external'),
  AXIU_CONFIG_DIR: root
})
installFrameworkStubs()
const uid = '123456789'
let interrupt
globalThis.fetch = async (url, options) => {
  if (String(url).includes('app/exchange')) {
    const body = JSON.parse(options.body)
    if (body.dst_token_type === 4) await interrupt?.('换票')
    const token = body.src_token.token === 'v2_first' ? 'old_job' : 'new_job'
    return { ok: true, status: 200, text: async () => JSON.stringify({ retcode: 0, data: { token: { token } } }) }
  }
  await interrupt?.('角色校验')
  const list = [{ game_biz: 'hk4e_cn', game_uid: uid }]
  return { ok: true, json: async () => ({ retcode: 0, data: { list } }) }
}

const { UserDB, MysUserDB, sequelize, ready } = await importMod('model/db/index.js')
await ready()
const { bindCk } = await importMod('model/mys/ckBind.js')
const { default: store } = await importMod('model/stokenStore.js')
const { accountManager } = await importMod('apps/account.js')
const { QrLoginApp } = await importMod('apps/qrLogin.js')
const account = new accountManager()
account.replyView = async () => {}
const qr = new QrLoginApp()
let n = 0

async function run (stage, action, skOnly = false) {
  const qq = String(772000 + ++n)
  const id = String(96340000 + n)
  const label = (skOnly ? '仅 SK' : '已有 CK') + ' ' + stage + action
  const save = stoken => store.saveBingStoken(qq, { [uid]: { uid, game: 'gs', stuid: id, mid: 'fixture', stoken } })
  const login = version => bindCk({ user_id: qq }, `ltuid=${id};cookie_token=${version};`)
  if (!skOnly) await login('first')
  save('v2_first')
  const read = async () => ({
    ck: (await MysUserDB.find(id))?.ck || '',
    linked: (await UserDB.findByPk(qq))?.ltuids === id,
    sk: store.getOwnStoken(qq)[uid]?.stoken || ''
  })
  let before
  interrupt = async phase => {
    if (phase !== stage) return
    interrupt = null
    if (action.startsWith('#')) {
      await account.delCmd({ msg: action, user_id: qq, reply: async () => {} })
    } else {
      if (action === '重登') await login('second')
      save('v2_second')
    }
    before = await read()
  }
  const replies = []
  const event = {
    user_id: qq, msg: '#刷新ck', isPrivate: true,
    friend: { makeForwardMsg: async nodes => nodes }, reply: async msg => replies.push(msg)
  }
  await qr.updCookie(event)
  interrupt = null
  const after = await read()
  const success = JSON.stringify(replies).includes('CK 刷新完成')
  if (!stage) {
    check(label + '可以正常刷新', success && after.linked && after.ck.includes('cookie_token=old_job;') &&
      after.sk === 'v2_first')
    return
  }
  const deleted = action.startsWith('#')
  const expectedSk = action === '#删除sk1' ? '' : deleted ? 'v2_first' : 'v2_second'
  const expectedLink = action === '重登' || (!skOnly && !deleted)
  check(label + '：中途操作已完成', before && before.sk === expectedSk && before.linked === expectedLink &&
    (before.linked ? before.ck.includes(action === '重登' ? 'token=second;' : 'token=first;') : !before.ck))
  check(label + '：旧刷新未改写 CK、SK 和归属', before && after.ck === before.ck &&
    after.linked === before.linked && after.sk === before.sk)
  check(label + '：不误报刷新成功', !success)
}

for (const skOnly of [false, true]) {
  await run('', '', skOnly)
  for (const stage of ['换票', '角色校验']) {
    for (const action of ['重登', '更换 SK', '#删除sk1']) await run(stage, action, skOnly)
    if (!skOnly) await run(stage, '#删除ck1')
  }
}

// 命令按账号依次换票，处理第一个账号期间撤销第二个 CK，不能在轮到它时重新建行。
{
  const qq = '772100'
  const ids = ['96341001', '96341002']
  for (const [i, id] of ids.entries()) {
    const role = String(123456780 + i)
    await bindCk({ user_id: qq }, `ltuid=${id};cookie_token=first;`)
    store.saveBingStoken(qq, { [role]: { uid: role, game: 'gs', stuid: id, mid: 'fixture', stoken: 'v2_first' } })
  }
  const { default: NoteUser } = await importMod('model/mys/NoteUser.js')
  let removed = false
  interrupt = async phase => {
    if (phase !== '换票') return
    interrupt = null
    await (await NoteUser.create(qq)).delMysUser(ids[1])
    removed = !(await MysUserDB.find(ids[1]))
  }
  await qr.updCookie({ user_id: qq, msg: '#刷新ck', isPrivate: true, reply: () => {}, friend: { makeForwardMsg: async m => m } })
  check('多账号刷新保留等待期间对后一账号的解绑', removed && !(await MysUserDB.find(ids[1])) &&
    (await UserDB.findByPk(qq)).ltuids === ids[0] && (await MysUserDB.find(ids[0])).ck.includes('old_job'))
}
await sequelize.close()
finish()
