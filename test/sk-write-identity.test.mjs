/** 扫码归档与 login_ticket 换票只能更新已确认属于同一账号的记录。 */
import fs from 'node:fs'
import path from 'node:path'
import { checker, importMod, installFrameworkStubs, tmpFile } from './_helper.mjs'

installFrameworkStubs()
const { check, finish } = checker()
const dir = fs.mkdtempSync(tmpFile('sk-write-'))
process.env.AXIU_STOKEN_DIR = dir
delete process.env.AXIU_STOKEN_FALLBACK
const uid = '123456789'
const a = '93001000'
const b = '93002000'
const legacy = { uid, stuid: b, stoken: 'v2_legacy' }
let roles = {}
let exchanges = 0
const refresh = []
globalThis.fetch = async (url, options) => {
  const u = new URL(url)
  let list = []
  if (u.pathname.endsWith('/exchange')) {
    const body = JSON.parse(options.body)
    refresh.push(body.src_token.token)
    return { ok: true, text: async () => JSON.stringify({ retcode: 0, data: { token: { token: 'ct' } } }) }
  }
  if (u.pathname.endsWith('/getUserGameRolesByCookie')) list = roles[u.searchParams.get('game_biz')] || []
  if (u.pathname.endsWith('/getMultiTokenByLoginTicket')) {
    exchanges++
    list = [{ token: 'v2_ticket' }, { token: 'lt_ticket' }]
  }
  return { ok: true, text: async () => JSON.stringify({ retcode: 0, data: { list } }) }
}
const { default: QrUser } = await importMod('model/qrUser.js')
const { default: store, selectStoken } = await importMod('model/stokenStore.js')
const { default: PassportApi } = await importMod('model/mys/passportApi.js')
let n = 0
function seed (entries) {
  const qq = String(85000 + n++)
  fs.writeFileSync(path.join(dir, qq + '.yaml'), JSON.stringify(entries))
  return qq
}
function scan (qq, token, stuid = a) {
  const sk = new Map(Object.entries({ stuid, stoken: token, ltoken: 'lt', mid: 'mid' }))
  const user = new QrUser({ user_id: qq, uid, sk, reply: async () => {} })
  return user.seachUid({ data: { cookie_token: 'ct' } })
}

for (const [game, biz, extra] of [['gs', 'hk4e_cn', {}], ['sr', 'hkrpg_cn', { region: 'prod_gf_cn' }]]) {
  roles = { [biz]: [{ game_uid: uid }] }
  const qq = seed({ [uid]: { ...legacy, ...extra } })
  const first = await scan(qq, 'v2_first')
  const second = await scan(qq, 'v2_second')
  const rows = store.getOwnStoken(qq)
  const saved = rows[`${game}:${uid}`]
  check(`${game} 同号旧票属于另一账号，重复扫码只更新新账号`,
    first && second && Object.keys(rows).length === 2 && rows[uid]?.stoken === legacy.stoken &&
    rows[uid]?.stuid === b && saved?.stuid === a && saved.stoken === 'v2_second')
  const event = { user_id: qq, game, uid }
  check(`${game} 扫码后按角色读回明确的账号，旧票不能遮住新票`,
    new QrUser(event).getStoken(qq).stuid === a && new PassportApi(event).cookies?.includes('stuid=' + a + ';'))
}

{
  const one = { ...legacy, game: 'gs', stuid: a }
  const another = { ...legacy, game: 'gs' }
  for (const entries of [[one, another], [another, one], [legacy, { ...legacy, stuid: a }]]) {
    const rows = { first: entries[0], second: entries[1] }
    check('同等可信的同号角色跨账号冲突时拒绝选票', !selectStoken(rows, { uid, game: 'gs' }) &&
      !selectStoken(rows, { uid }) && selectStoken(rows, { uid, game: 'gs', stuid: b })?.stuid === b)
  }
  check('明确角色缺票时不能借另一账号推断的同号旧票',
    !selectStoken({ first: legacy, second: { ...one, stoken: '' } }, { uid, game: 'gs' }))
}

roles = { hk4e_cn: [{ game_uid: uid }, { game_uid: '123456788' }] }
for (const [name, rows] of [
  ['显式游戏与角色相同但账号不同', { [uid]: { ...legacy, game: 'gs' } }],
  ['两个候选键都已被占用', { [uid]: legacy, [`gs:${uid}`]: { ...legacy, game: 'sr' } }]
]) {
  const qq = seed(rows)
  const result = await scan(qq, 'v2_conflict')
  check(name + '，整批拒绝且保留旧文件', result === false &&
    fs.readFileSync(path.join(dir, qq + '.yaml'), 'utf8') === JSON.stringify(rows))
}

roles = { hk4e_cn: [{ game_uid: uid }] }
{
  const qq = seed({ [uid]: { ...legacy, stuid: Number(a), region: 'cn_gf01' } })
  const ok = await scan(qq, 'v2_same')
  const rows = store.getOwnStoken(qq)
  check('同账号旧记录可原键升级', ok && Object.keys(rows).length === 1 &&
    rows[uid].game === 'gs' && rows[uid].stoken === 'v2_same')
}
{
  const qq = seed({ [uid]: { uid, stoken: 'v2_unknown' } })
  const ok = await scan(qq, 'v2_other')
  const rows = store.getOwnStoken(qq)
  check('不能按推断游戏覆盖缺少账号标记的记录',
    ok && rows[uid]?.stoken === 'v2_unknown' && rows[`gs:${uid}`]?.stuid === a)
}
{
  const qq = seed({ [uid]: { ...legacy, game: 'gs' } })
  const saved = await scan(qq, 'v2_missing', '')
  check('扫码缺少账号 ID 时拒绝归档', saved === false && store.getOwnStoken(qq)[uid]?.stuid === b)
}
{
  const qq = seed({ [uid]: legacy })
  const e = { user_id: qq, uid, game: 'gs' }
  const user = new QrUser(e)
  const ok = await user.stoken(`login_ticket=LT; account_id=${a};`, e)
  const rows = store.getOwnStoken(qq)
  check('login_ticket 先从 Cookie 确认账号，不借用同号旧票',
    ok && exchanges === 1 && rows[uid]?.stuid === b && rows[`gs:${uid}`]?.stuid === a)
  const before = exchanges
  const mismatch = await user.stoken(`login_ticket=LT; account_id=${a}; ltuid=${b};`, e)
  const wrong = await user.stoken(`login_ticket=LT; account_id=${a};`, { ...e, stuid: b })
  check('账号字段互相冲突时拒绝换票', mismatch === false && wrong === false && exchanges === before)
}
{
  const roles = {
    [uid]: { uid, game: 'gs', stuid: a },
    'sr:223456789': { uid: '223456789', game: 'sr', stuid: a, stoken: 'v2_good', mid: 'm' }
  }
  const qq = seed(roles)
  const refreshed = await new QrUser({ user_id: qq }).getRefreshedCookieAndStoken(qq)
  check('旧刷新接口只采用同一账号的完整票', refreshed?.stuid === a && refresh.join(',') === 'v2_good,v2_good')
  const mixed = seed({ ...roles, [uid]: { ...legacy, mid: 'other' } })
  const ambiguous = await new QrUser({ user_id: mixed }).getRefreshedCookieAndStoken(mixed)
  check('多账号未指定目标时不默认换第一张票', ambiguous === null && refresh.length === 2)
}
{
  const rows = { [uid]: { ...legacy, stuid: a, game: 'gs' }, [`sr:${uid}`]: { ...legacy, game: 'sr' } }
  const qq = seed(rows)
  const e = { user_id: qq, uid, game: 'gs', user: { getUid: () => uid }, reply: async () => {} }
  const user = new QrUser(e)
  check('旧删除接口没有确定归属时拒绝删除', await user.delSytk(dir + path.sep, e) === false)
  for (const [target, stuid] of [[uid, b], ['123456788', a]]) {
    const id = seed(rows)
    const wrong = await user.delSytk(dir, { ...e, user_id: id, uid: target, stuid })
    check('旧删除接口遇到游戏或 UID 不匹配时拒绝按账号回退，UID=' + target,
      !wrong && Object.keys(store.getOwnStoken(id)).length === 2)
  }
  const external = fs.mkdtempSync(tmpFile('sk-write-ext-'))
  process.env.AXIU_STOKEN_FALLBACK = external
  fs.writeFileSync(path.join(external, qq + '.yaml'), JSON.stringify({ [uid]: { ...legacy, stuid: a } }))
  const blocked = await user.delSytk(dir + path.sep, { ...e, stuid: a })
  check('旧删除接口存在外部副本时保留自己的记录', blocked === false && store.getOwnStoken(qq)[uid]?.stuid === a)
  delete process.env.AXIU_STOKEN_FALLBACK
  const removed = await user.delSytk(dir + path.sep, { ...e, stuid: a })
  const other = store.getOwnStoken(qq)
  check('旧删除接口保留同号同票值的其他账号', removed && Object.keys(other).length === 1 && other[`sr:${uid}`]?.stuid === b)
  const cloud = seed({ yuntoken: 'cloud' })
  await user.delSytk(dir + path.sep, { ...e, user_id: cloud }, 'yuntoken')
  check('云原神单独的 token 文件仍可删除', !fs.existsSync(path.join(dir, cloud + '.yaml')))
}
finish()
