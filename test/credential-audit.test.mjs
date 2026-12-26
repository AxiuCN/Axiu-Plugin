/**
 * 离群凭证体检（modules/signin/credentialAudit.js）
 *
 * 口径：离群 = 有 SK / CK 但 QQ 不在签到范围（群成员 ∪ 好友）；保留名单跳过；
 * 清理只删自有 SK 文件与名下 CK，Users 行与手动登记的 UID 保留。
 */
import fs from 'node:fs'
import path from 'node:path'
import YAML from 'yaml'
import { isDeepStrictEqual } from 'node:util'
import { checker, importMod, installFrameworkStubs, tmpFile } from './_helper.mjs'

const { check, finish } = checker()
installFrameworkStubs()

// 凭据与保留名单都写进临时目录，绝不碰仓库里的 data/
const stokenDir = tmpFile('credential-stoken')
fs.mkdirSync(stokenDir, { recursive: true })
const dataDir = tmpFile('credential-data')
fs.mkdirSync(dataDir, { recursive: true })
process.env.AXIU_STOKEN_DIR = stokenDir
process.env.AXIU_DATA_DIR = dataDir
process.env.AXIU_DB_STORAGE = tmpFile('credential-audit.db')

const audit = await importMod('modules/signin/credentialAudit.js')
const stokenStore = (await importMod('model/stokenStore.js')).default

/** 写一份自有 SK 文件 */
function writeStoken (qq, entries) {
  fs.writeFileSync(path.join(stokenDir, `${qq}.yaml`), YAML.stringify(entries), 'utf8')
}

/** 假 NoteUser：只需要 qq / mysUsers / _games / delMysUser */
function fakeUser (qq, ltuids = [], games = {}) {
  const user = {
    qq: String(qq),
    mysUsers: {},
    _games: games,
    deleted: [],
    async delMysUsers (ids, beforeCommit) {
      beforeCommit?.()
      for (const ltuid of ids) {
        delete user.mysUsers[ltuid]
        user.deleted.push(ltuid)
      }
    }
  }
  for (const ltuid of ltuids) user.mysUsers[String(ltuid)] = { ltuid: String(ltuid), ck: 'ck' }
  return user
}

/** 把用户数组包成 listUsers */
function listOf (users) {
  return async fn => { for (const user of users) await fn(user) }
}

const skEntry = (uid, stuid) => ({
  [uid]: { uid: String(uid), stuid: String(stuid), stoken: 'v2_abc', mid: 'm', ltoken: 'l', game: 'gs', region: 'cn_gf01' }
})

// QQ 用 8 位（保留名单按 5-12 位数字过滤，短号不合法）
const QQ = {
  in: '10000001',
  outCk: '10000002',
  noCred: '10000003',
  sk: '10000004',
  empty: '10000005',
  z: '10000009',
  y: '10000005',
  x: '10000002',
  far: '99999999'
}

console.log('=== 扫描 ===')
{
  const inScope = fakeUser(QQ.in, ['2001'])
  const outCk = fakeUser(QQ.outCk, ['2002'])
  const noCred = fakeUser(QQ.noCred)
  const reachable = new Set([QQ.in])
  const res = await audit.scanOrphans(reachable, { listUsers: listOf([inScope, outCk, noCred]) })
  check('只有离群且有凭据的人进名单', res.list.length === 1 && res.list[0].qq === QQ.outCk, JSON.stringify(res.list))
  check('离群账号数按 CK 计', res.accounts === 1 && res.list[0].ck === 1 && res.list[0].sk === 0, JSON.stringify(res.list[0]))
  check('有凭据人数不含无凭据的人', res.withCredentials === 2, String(res.withCredentials))
  check('范围内的人不进名单', !res.list.some(item => item.qq === QQ.in))
}

console.log('=== SK 与 CK 同一账号只算一个 ===')
{
  writeStoken(QQ.sk, skEntry('3001', '3001'))
  const user = fakeUser(QQ.sk, ['3001'])
  const res = await audit.scanOrphans(new Set([QQ.in]), { listUsers: listOf([user]) })
  check('同一账号双份凭据只计 1 个', res.list[0].accounts === 1, JSON.stringify(res.list[0]))
  check('SK 与 CK 分开计数', res.list[0].sk === 1 && res.list[0].ck === 1)
}

console.log('=== 保留名单 ===')
{
  audit.addKeep(QQ.outCk)
  check('保留名单写入后可读', !!audit.readKeep()[QQ.outCk])
  const res = await audit.scanOrphans(new Set([QQ.in]), { listUsers: listOf([fakeUser(QQ.outCk, ['2002'])]) })
  check('保留的人不进退群名单', res.list.length === 0 && res.withCredentials === 1, JSON.stringify(res))
  const map = audit.removeKeep(QQ.outCk)
  check('取消保留后名单为空', Object.keys(map).length === 0)
}

console.log('=== 范围不可信 ===')
{
  const res = await audit.scanOrphans(null, { listUsers: listOf([]) })
  check('没有范围时放弃体检（ok=false）', res.ok === false && res.reason === 'no-scope', JSON.stringify(res))
  const empty = await audit.scanOrphans(new Set(), { listUsers: listOf([]) })
  check('空范围同样放弃', empty.ok === false)
}

console.log('=== 排序 ===')
{
  const users = [fakeUser(QQ.z, ['1']), fakeUser(QQ.x, ['2']), fakeUser(QQ.y, ['3'])]
  const res = await audit.scanOrphans(new Set([QQ.far]), { listUsers: listOf(users) })
  check('按 QQ 升序', res.list.map(i => i.qq).join(',') === `${QQ.x},${QQ.y},${QQ.z}`, res.list.map(i => i.qq).join(','))
}

console.log('=== 清理 ===')
{
  writeStoken(QQ.sk, skEntry('3001', '3001'))
  const user = fakeUser(QQ.sk, ['3001', '3002'], { gs: { data: { 123456789: {} }, uid: '123456789' } })
  const before = JSON.stringify(user._games)
  const res = await audit.purgeOrphans([QQ.sk], { loadUser: async () => user })
  check('清理计数（账号 = SK 与 CK 的并集）', res.users === 1 && res.accounts === 2, JSON.stringify(res))
  check('SK 文件已删', !fs.existsSync(path.join(stokenDir, `${QQ.sk}.yaml`)))
  check('CK 账号逐个删除', user.deleted.join(',') === '3001,3002', user.deleted.join(','))
  check('Users 行与手动 UID 未动', JSON.stringify(user._games) === before)
  check('自有 SK 读取返回空', Object.keys(stokenStore.getOwnStoken(QQ.sk)).length === 0)
}

{
  const qq = '10000777'
  writeStoken(qq, { legacy: { uid: '123456789', stoken: 'v2_test' } })
  const user = fakeUser(qq, ['3001'])
  let refused = false
  try { await audit.purgeOrphans([qq], { loadUser: async () => user }) } catch { refused = true }
  check('未计入预览的无归属 SK 阻止整人清理', refused && !user.deleted.length &&
    stokenStore.getOwnStoken(qq).legacy?.uid === '123456789')
}

console.log('=== 清理：无凭据的人 ===')
{
  const user = fakeUser(QQ.empty)
  const res = await audit.purgeOrphans([QQ.empty], { loadUser: async () => user })
  check('没有凭据不计数', res.users === 0 && res.accounts === 0, JSON.stringify(res))
  check('不调用删除', user.deleted.length === 0)
}

console.log('=== 保留名单文件 ===')
{
  const file = audit.keepFile()
  try {
    for (const body of ['{坏 json', 'null', '[]', '{"bad":{}}', '{"12345678":null}']) {
      fs.writeFileSync(file, body)
      check('损坏的保留名单会中止体检', audit.readKeep() === null &&
        !(await audit.scanOrphans(new Set([QQ.in]), { listUsers: listOf([fakeUser(QQ.outCk, ['2002'])]) })).ok)
      check('增删保留名单均拒绝覆盖损坏原件', audit.addKeep(QQ.in) === null &&
        audit.removeKeep(QQ.in) === null && fs.readFileSync(file, 'utf8') === body)
    }
  } finally {
    fs.rmSync(file, { force: true })
  }
  check('没有保留文件时可按空名单使用', Object.keys(audit.readKeep()).length === 0)
}

console.log('=== 账号身份 ===')
{
  const scan = async ids => (await audit.scanOrphans(new Set([QQ.in]), {
    listUsers: listOf([fakeUser(QQ.outCk, ids)])
  })).list
  const original = await scan(['b', 'a'])
  check('顺序不同的同一组账号可复核', isDeepStrictEqual(original, await scan(['a', 'b'])))
  check('数量不变也能区分换绑后的账号', !isDeepStrictEqual(original, await scan(['a', 'c'])))
}

finish()
