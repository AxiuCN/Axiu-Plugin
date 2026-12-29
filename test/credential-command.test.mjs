/** 从主人命令走到临时 SQLite 和 SK 文件，核对实际清理范围。 */
import fs from 'node:fs'
import path from 'node:path'
import { checker, importMod, installFrameworkStubs, tmpFile } from './_helper.mjs'

const { check, finish } = checker()
installFrameworkStubs()
const dir = fs.mkdtempSync(tmpFile('credential-command-'))
process.env.AXIU_DB_STORAGE = path.join(dir, 'users.db')
process.env.AXIU_STOKEN_DIR = path.join(dir, 'sk')
process.env.AXIU_DATA_DIR = dir
process.env.AXIU_CONFIG_DIR = dir

let roleUid
globalThis.fetch = async () => ({
  ok: true,
  json: async () => ({ retcode: 0, data: { list: [{ game_biz: 'hk4e_cn', game_uid: roleUid }] } })
})
const { sequelize, MysUserDB, UserDB } = await importMod('model/db/index.js')
const { bindCk } = await importMod('model/mys/ckBind.js')
const { default: store } = await importMod('model/stokenStore.js')
const { CredentialApp } = await importMod('apps/credential.js')
const { keepFile } = await importMod('modules/signin/credentialAudit.js')
const app = new CredentialApp()
const users = []
let accountNo = 0

async function bind (owner) {
  accountNo++
  const id = String(91000000 + accountNo)
  const uid = String(110000000 + accountNo)
  roleUid = uid
  const ck = `ltuid=${id};cookie_token=fixture;`
  const { user } = await bindCk({ user_id: owner.qq }, ck)
  store.saveBingStoken(owner.qq, { [uid]: { uid, stuid: id, stoken: 'fixture' } })
  owner.accounts.push({ id, uid, ck })
  return user
}

async function createOwner () {
  const qq = String(725000 + users.length)
  const owner = { qq, manual: String(120000000 + users.length), accounts: [] }
  users.push(qq)
  owner.user = await bind(owner)
  await owner.user.addRegUid(owner.manual, 'gs')
  return owner
}

async function verify (name, owner, removed = false) {
  const { qq, manual, accounts } = owner
  const user = await UserDB.findByPk(qq)
  const sk = store.getOwnStoken(qq)
  const file = path.join(process.env.AXIU_STOKEN_DIR, `${qq}.yaml`)
  check(`${name}：用户与手动 UID 保留`, user?.games?.gs?.data?.[manual]?.type === 'reg')
  check(`${name}：SK ${removed ? '已删除' : '仍在'}`, removed
    ? !fs.existsSync(file)
    : accounts.every(({ uid, id }) => sk[uid]?.stuid === id && sk[uid]?.stoken === 'fixture'))
  for (const { id, ck } of accounts) {
    const row = await MysUserDB.findByPk(id)
    const bound = user?.ltuids?.split(',').includes(id)
    check(`${name}：CK ${id} 与归属${removed ? '已删除' : '仍在'}`, removed ? !row && !bound : row?.ck === ck && bound)
  }
}

// 上一场景的用户都在第一个群内，批量命令只能命中本场景的离群用户。
async function scenario (name, batch = false) {
  fs.rmSync(keepFile(), { force: true })
  const members = new Map(['730001', ...users].map(qq => [qq, {}]))
  const owner = await createOwner()
  const { qq } = owner
  const state = { friends: [], group: new Map([['730002', {}]]) }
  globalThis.Bot = {
    bots: {
      '10000': {
        adapter: { id: 'QQ' },
        get fl () {
          if (state.friendError) return null
          return new Map(state.friends.map(id => [String(id), {}]))
        },
        gl: new Map([[101, {}], [102, {}]]),
        gml: new Map(),
        pickGroup: gid => ({
          async getMemberMap () {
            if (gid === 101) return members
            if (state.groupError) throw new Error('第二个群不可用')
            return state.group
          }
        })
      }
    },
  }
  const master = String(950000 + users.length)
  async function send (msg) {
    const rule = app.rule.find(r => new RegExp(r.reg).test(msg))
    const replies = []
    await app[rule.fnc]({ msg, user_id: master, isPrivate: true, reply: async text => replies.push(String(text)) })
    return replies.join('\n')
  }
  async function preview (expected = true) {
    const reply = await send(batch ? '#清理离群凭证' : `#清理离群凭证 ${qq}`)
    check(`${name}：${expected ? '生成' : '拒绝'}确认预览`, !!reply && reply.includes('确认清理') === expected)
  }
  return { owner, state, send, preview }
}

try {
  for (const batch of [false, true]) {
    const mode = batch ? '批量' : '指定'
    for (const [reason, change] of [
      ['部分群读取失败', ({ state }) => { state.groupError = true }],
      ['好友读取失败', ({ state }) => { state.friendError = true }],
      ['保留名单损坏', () => fs.writeFileSync(keepFile(), '{')],
      ['回群', ({ state, owner }) => state.group.set(owner.qq, {})],
      ['成为好友', ({ state, owner }) => state.friends.push(owner.qq)],
      ['加入保留名单', ({ send, owner }) => send(`#保留凭证 ${owner.qq}`)]
    ]) {
      for (const before of [true, false]) {
        const name = `${mode}预览${before ? '前' : '后'}${reason}`
        const ctx = await scenario(name, batch)
        if (before) await change(ctx)
        await ctx.preview(!before)
        if (!before) await change(ctx)
        await ctx.send('确认清理')
        await verify(name, ctx.owner)
      }
    }

    const name = `${mode}清理正常离群账号`
    const { owner, send, preview } = await scenario(name, batch)
    const second = await createOwner()
    await preview()
    await verify(`${name}仅预览`, owner)
    await send('确认清理')
    await verify(name, owner, true)
    await verify(`${name}的另一人`, second, batch)
  }

  for (const next of ['无需清理', '群读取失败']) {
    const name = `第二次预览${next}后旧任务作废`
    const { owner, state, send, preview } = await scenario(name)
    await preview()
    state.groupError = next === '群读取失败'
    const reply = await send('#清理离群凭证 900009')
    check(name + '：没有第二份预览', !!reply && !reply.includes('确认清理'))
    state.groupError = false
    await send('确认清理')
    await verify(name, owner)
  }

  for (const replace of [false, true]) {
    const name = replace ? '预览后同一人换绑等量账号' : '预览后同一人新增账号'
    const { owner, send, preview } = await scenario(name)
    await preview()
    if (replace) {
      await owner.user.delMysUser(owner.accounts.pop().id)
      store.saveBingStoken(owner.qq, {})
    }
    await bind(owner)
    await send('确认清理')
    await verify(name, owner)
  }

  for (const rejoin of [true, false]) {
    const name = rejoin ? '批量预览后其中一人回群' : '批量预览后新增离群用户'
    const { owner, state, send, preview } = await scenario(name, true)
    const second = await createOwner()
    if (!rejoin) state.group.set(second.qq, {})
    await preview()
    if (rejoin) state.group.set(second.qq, {})
    else state.group.delete(second.qq)
    await send('确认清理')
    await verify(name + '，整批停止', owner)
    await verify(name + '，另一人也保留', second)
  }

  const { owner, send } = await scenario('保留名单损坏')
  for (const command of ['#保留凭证', '#取消保留凭证']) {
    const broken = `{"${owner.qq}":`
    fs.writeFileSync(keepFile(), broken)
    await send(`${command} ${owner.qq}`)
    check(`${command} 不覆盖损坏的原文件`, fs.readFileSync(keepFile(), 'utf8') === broken)
  }
} finally {
  await sequelize.close()
}
finish()
