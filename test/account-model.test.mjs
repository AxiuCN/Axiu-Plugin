/**
 * 账号视图与删除级联（model/mys/accountView.js、accountOps.js、checkCkStatus.js）
 *
 * 覆盖：
 * - 视图：ck / sk / 手动注册三类来源、分区序号（每个游戏从 1 起）、当前 UID 标记
 * - 级联：删 ck 保留 sk；删 sk 连带 CK；删 uid 只删注册
 * - CK 状态：正常 / 只能查角色 / 只能查体力 / 失效 四档
 */
import fs from 'node:fs'
import path from 'node:path'
import { importMod, installFrameworkStubs, checker, pluginRoot, tmpDir } from './_helper.mjs'

const dbFile = path.join(tmpDir, 'account-model.db')
fs.rmSync(dbFile, { force: true })
process.env.AXIU_DB_STORAGE = dbFile

const stokenDir = path.join(tmpDir, 'stoken')
fs.rmSync(stokenDir, { recursive: true, force: true })
fs.mkdirSync(stokenDir, { recursive: true })
process.env.AXIU_STOKEN_DIR = stokenDir

/** 按 ltuid 末两位生成角色，保证各测试用户互不共用账号 */
const uidOf = (prefix, ltuid) => `${prefix}00000${ltuid.slice(-2)}`
const ROLES = {}
for (const ltuid of ['96000001', '96000009', '96000011', '96000012', '96000013', '96000014', '96000015', '96000016']) {
  const games = ['96000009', '96000012', '96000014'].includes(ltuid)
    ? [['hk4e_cn', '1'], ['hkrpg_cn', '2']]
    : [['hk4e_cn', '1'], ['hkrpg_cn', '2'], ['nap_cn', '3']]
  ROLES[ltuid] = games.map(([biz, p]) => ({ game_biz: biz, game_uid: uidOf(p, ltuid) }))
}

let failAt = ''
globalThis.fetch = async (url, options = {}) => {
  const u = String(url)
  const cookie = options?.headers?.Cookie || options?.headers?.cookie || ''
  const ltuid = /(?:ltuid|account_id)=(\d+)/.exec(cookie)?.[1]

  if (u.includes('binding/api/getUserGameRolesByCookie')) {
    return { ok: true, json: async () => ({ retcode: 0, data: { list: ROLES[ltuid] || [] } }) }
  }
  if (u.includes('device-fp/api/getFp')) {
    return { ok: true, json: async () => ({ retcode: 0, data: { device_fp: 'FP-STUB' } }) }
  }
  if (u.includes('dailyNote') || u.includes('api/note')) {
    if (failAt === 'note') return { ok: true, json: async () => ({ retcode: -100, message: '登录失效' }) }
    return { ok: true, json: async () => ({ retcode: 0, data: { current_resin: 1 } }) }
  }
  if (u.includes('character/list')) {
    if (failAt === 'character') return { ok: true, json: async () => ({ retcode: 1034, message: '验证码' }) }
    return { ok: true, json: async () => ({ retcode: 0, data: { list: [] } }) }
  }
  if (u.includes('calculate/v1/sync/avatar/detail')) {
    if (failAt === 'detail') return { ok: true, json: async () => ({ retcode: -1002, message: '伙伴不存在' }) }
    return { ok: true, json: async () => ({ retcode: 0, data: { avatar: {} } }) }
  }
  return { ok: true, json: async () => ({ retcode: 0, data: {} }) }
}

installFrameworkStubs()
const { check, finish } = checker()

const { default: NoteUser } = await importMod('model/mys/NoteUser.js')
const { getUid } = await importMod('model/mys/userAuth.js')
const { UserDB } = await importMod('model/db/index.js')
const { bindCk } = await importMod('model/mys/ckBind.js')
const { buildAccountView, resolveRow, resolveCurrentRow } = await importMod('model/mys/accountView.js')
const { deleteUid, deleteCk, deleteSk } = await importMod('model/mys/accountOps.js')
const { checkCkStatus } = await importMod('model/mys/checkCkStatus.js')
const { default: stokenStore } = await importMod('model/stokenStore.js')

const ckOf = ltuid => `ltuid=${ltuid};account_id=${ltuid};cookie_token=t;`
const skEntry = (ltuid, uid, region) => ({
  stuid: ltuid,
  stoken: 'v2_xyz',
  mid: 'MID1',
  uid,
  region,
  region_name: region.startsWith('prod') ? '星穹列车' : '天空岛'
})
const sourceOf = (view, uid) => view.rows.find(r => r.uid === uid)?.source

console.log('=== 视图：三类来源与序号 ===')
const QQ_VIEW = '60001'
await bindCk({ user_id: QQ_VIEW }, ckOf('96000001'))
await bindCk({ user_id: QQ_VIEW }, ckOf('96000009'))
// sk-only 账号：两个角色
await stokenStore.saveBingStoken(QQ_VIEW, {
  [uidOf('1', '96000019')]: skEntry('96000019', uidOf('1', '96000019'), 'cn_gf01'),
  [uidOf('2', '96000019')]: skEntry('96000019', uidOf('2', '96000019'), 'prod_gf_cn')
})
const viewUser = await NoteUser.create(QQ_VIEW)
viewUser.addRegUid('123456789', 'gs')
const view0 = await buildAccountView(viewUser)
{
  check('ck 来源被识别', sourceOf(view0, uidOf('1', '96000001')) === 'ck', JSON.stringify(view0.rows.map(r => r.uid + ':' + r.source)))
  check('sk 来源被识别（只有 sk 的账号）', sourceOf(view0, uidOf('1', '96000019')) === 'sk')
  check('注册来源被识别', sourceOf(view0, '123456789') === 'reg')
  check('同账号多角色按 stuid 聚合', view0.skAccounts.length === 1 && view0.skAccounts[0].uids.length === 2, JSON.stringify(view0.skAccounts))
  check('每个分区内序号从 1 连续', view0.games.every(g => g.uidList.every((r, i) => r.no === i + 1)),
    JSON.stringify(view0.games.map(g => [g.key, g.uidList.map(r => r.no)])))
  check('分区序号跨游戏重置（不是全图连续）',
    view0.games.slice(0, 3).map(g => g.uidList.length).join(',') === '4,3,1' &&
    view0.games[1].uidList[0].no === 1 && view0.games[2].uidList[0].no === 1 &&
    view0.games.slice(3).every(g => g.uidList.length === 0),
    JSON.stringify(view0.games.map(g => [g.key, g.uidList.length])))
  check('按分区序号取行', (await resolveRow(viewUser, 1, 'gs'))?.row?.uid === uidOf('1', '96000001'),
    JSON.stringify((await resolveRow(viewUser, 1, 'gs'))?.row))
  check('同一序号在不同分区是不同行',
    (await resolveRow(viewUser, 1, 'sr'))?.row?.uid === uidOf('2', '96000001'),
    JSON.stringify((await resolveRow(viewUser, 1, 'sr'))?.row))
  check('超出该分区条数时取不到（不会串到下一个游戏）',
    (await resolveRow(viewUser, 4, 'sr')) === null && (await resolveRow(viewUser, 5, 'gs')) === null)
  check('当前 UID 被标记', view0.rows.find(r => r.current)?.uid === String(viewUser.getUid('gs')))
}

console.log('=== 删 ck：保留 sk ===')
const QQ_CK = '60002'
await bindCk({ user_id: QQ_CK }, ckOf('96000011'))
await bindCk({ user_id: QQ_CK }, ckOf('96000012'))
await stokenStore.saveBingStoken(QQ_CK, {
  [uidOf('1', '96000012')]: skEntry('96000012', uidOf('1', '96000012'), 'cn_gf01'),
  [uidOf('2', '96000012')]: skEntry('96000012', uidOf('2', '96000012'), 'prod_gf_cn')
})
{
  const user = await NoteUser.create(QQ_CK)
  const view = await buildAccountView(user)
  await deleteCk(user, view.rows.find(r => r.uid === uidOf('1', '96000011')))

  const after = await buildAccountView(user)
  check('被删 CK 的角色消失', !after.rows.some(r => r.uid === uidOf('1', '96000011')))
  check('另一个 CK 不受影响', sourceOf(after, uidOf('1', '96000012')) === 'ck')
  const next = uidOf('1', '96000012')
  check('删除当前 CK 后选中剩余账号', (await resolveCurrentRow(user, 'gs'))?.row.uid === next)
  user._delCache()
  const reloaded = await NoteUser.create(QQ_CK)
  check('重读时各游戏独立顺延或清空', reloaded.getUid('sr') === uidOf('2', '96000012') && reloaded.getUid('zzz') === '')
  check('@ 查询使用新主 UID', await getUid({ at: QQ_CK, game: 'gs' }) === next)
  check('stoken 文件保留', Object.keys(await stokenStore.getUserStoken(QQ_CK)).length === 2)
}

console.log('=== 删 sk：连带 CK ===')
const QQ_SK = '60003'
await bindCk({ user_id: QQ_SK }, ckOf('96000013'))
await bindCk({ user_id: QQ_SK }, ckOf('96000014'))
await stokenStore.saveBingStoken(QQ_SK, {
  [uidOf('1', '96000014')]: skEntry('96000014', uidOf('1', '96000014'), 'cn_gf01'),
  [uidOf('2', '96000014')]: skEntry('96000014', uidOf('2', '96000014'), 'prod_gf_cn')
})
{
  const user = await NoteUser.create(QQ_SK)
  const view = await buildAccountView(user)
  await deleteSk(user, view.rows.find(r => r.uid === uidOf('1', '96000014')))

  const after = await buildAccountView(user)
  check('stoken 条目被清空', Object.keys(await stokenStore.getUserStoken(QQ_SK)).length === 0)
  check('连带 CK 被删除', !after.rows.some(r => r.ltuid === '96000014' && r.source === 'ck'))
  check('该账号角色消失', !after.rows.some(r => r.uid === uidOf('1', '96000014') || r.uid === uidOf('2', '96000014')))
  check('其他账号的 CK 不受影响', sourceOf(after, uidOf('2', '96000013')) === 'ck')
}

console.log('=== 删 uid：只删注册 ===')
const QQ_UID = '60004'
await bindCk({ user_id: QQ_UID }, ckOf('96000015'))
{
  const user = await NoteUser.create(QQ_UID)
  user.addRegUid('123456789', 'gs')
  const view = await buildAccountView(user)
  await deleteUid(user, view.rows.find(r => r.uid === '123456789'))

  const after = await buildAccountView(user)
  check('注册 UID 被删除', !after.rows.some(r => r.uid === '123456789'))
  check('CK 不受影响', sourceOf(after, uidOf('1', '96000015')) === 'ck')
  check('删除手动主 UID 后回到 CK 角色', (await resolveCurrentRow(user, 'gs'))?.row.uid === uidOf('1', '96000015'))

  let errCk
  try {
    await deleteUid(user, after.rows.find(r => r.uid === uidOf('1', '96000015')))
  } catch (err) {
    errCk = err
  }
  check('没有手动登记的 CK 行不能删除 UID', /不是手动绑定/.test(errCk?.message || ''), errCk?.message)
}

{
  const { default: CompatUser } = await importMod('compat/user.js')
  const { MysUserDB } = await importMod('model/db/index.js')
  const e = { user_id: '60901', msg: '#删除ck' }
  const user = new CompatUser(e)
  for (const id of ['96000901', '96000902']) {
    ROLES[id] = [{ game_biz: 'hk4e_cn', game_uid: '123450901' }]
    await bindCk(e, ckOf(id))
  }
  check('兼容入口删除有歧义的 CK 时保留两个账号', /归属/.test(await user.delCk()) &&
    (await MysUserDB.find('96000901'))?.ck && (await MysUserDB.find('96000902'))?.ck)
  await e.user.delMysUser('96000902')
  check('兼容入口仍能删除唯一的 CK', (await user.delCk()).includes('已删除') && !(await MysUserDB.find('96000901')))
}

console.log('=== CK 与手动登记同号：只撤销指定游戏的登记 ===')
for (const [i, order] of ['先登记', '先绑 CK'].entries()) {
  const { accountManager } = await importMod('apps/account.js')
  const { MysUserDB } = await importMod('model/db/index.js')
  const app = new accountManager()
  const qq = String(60007 + i)
  const ltuid = String(96000020 + i)
  const uid = uidOf('1', ltuid)
  ROLES[ltuid] = [{ game_biz: 'hk4e_cn', game_uid: uid }]
  const replies = []
  const e = { user_id: qq, reply: async msg => replies.push(msg) }
  let view
  app.replyView = async (_, current) => { view = current }
  const bind = () => bindCk(e, ckOf(ltuid))
  const register = () => app.bindUid({ ...e, msg: '#绑定uid ' + uid })
  for (const step of i ? [bind, register] : [register, bind]) await step()
  await app.bindUid({ ...e, msg: '#星铁绑定uid ' + uid })
  stokenStore.saveBingStoken(qq, { [uid]: skEntry(ltuid, uid, 'cn_gf01') })
  check(order + '：原神登记已落库', (await UserDB.find(qq)).games.gs.data[uid]?.type === 'reg')
  const del = { ...e, msg: '#删除uid1' }
  await app.delCmd(del)
  const { games } = await UserDB.find(qq)
  check(order + '：原神撤销登记并保留主 UID', !games.gs.data[uid] && games.gs.uid === uid)
  check(order + '：星铁同号登记不受影响', games.sr.data[uid]?.type === 'reg' && games.sr.uid === uid)
  check(order + '：保留当前 CK 行', view?.rows.some(r => r.game === 'gs' && r.uid === uid && r.source === 'ck' && r.current))
  check(order + '：回执说明保留 CK', /保留.*CK/.test(replies.at(-1)))
  await app.delCmd(del)
  check(order + '：再次删除只提示没有手动登记', /不是手动绑定/.test(replies.at(-1)))
  check(order + '：两次操作均保留 CK、归属和 SK', (await UserDB.find(qq)).ltuids === ltuid && (await MysUserDB.find(ltuid))?.ck === ckOf(ltuid) &&
    stokenStore.getOwnStoken(qq)[uid]?.stuid === ltuid)
  const { default: CompatUser } = await importMod('compat/user.js')
  const compat = new CompatUser(e)
  await register()
  await compat.delUid(1)
  check(order + '：兼容入口同样只删除手动登记', !(await UserDB.find(qq)).games.gs.data[uid] &&
    (await MysUserDB.find(ltuid))?.ck === ckOf(ltuid) && await compat.delUid(1) === false)
}

console.log('=== 删除唯一手动 UID 后立即重读 ===')
{
  const user = await NoteUser.create('60005')
  user.addRegUid('123456781', 'gs', false)
  await user.save()
  await deleteUid(user, (await resolveCurrentRow(user, 'gs')).row)
  check('删除完成时主 UID 已清空', (await UserDB.find(user.qq)).games.gs.uid === '')
  user._delCache()
  const reloaded = await NoteUser.create(user.qq)
  check('重读后列表和当前项均为空', !(await buildAccountView(reloaded)).rows.length && !(await resolveCurrentRow(reloaded)))
  check('@ 查询不再命中已删除 UID', await getUid({ at: user.qq, game: 'gs' }) === false)
}

console.log('=== #uidN：仅 SK 的角色保留序号并提示绑定 ===')
{
  const { accountManager } = await importMod('apps/account.js')
  const user = await NoteUser.create('60006')
  user.addRegUid('123456782', 'gs', false)
  await user.save()
  await stokenStore.saveBingStoken(user.qq, { 123456783: skEntry('96000018', '123456783', 'cn_gf01') })
  const app = new accountManager()
  const replies = []
  const e = { user_id: user.qq, msg: '#uid1', reply: async msg => replies.push(msg) }
  let view
  app.replyView = async (_, current) => { view = current }
  const row = (await buildAccountView(user)).rows[0]
  check('列表标明仅 SK 的行', row.no === 1 && row.skOnly)
  await app.uidCmd(e)
  check('仅 SK 时说明原因和绑定命令', /SK.*#绑定uid 123456783/.test(replies[0]))
  check('保留原主 UID', (await UserDB.find(user.qq)).games.gs.uid === '123456782')
  await app.bindUid({ ...e, msg: '#绑定uid 123456783' })
  await app.uidCmd({ ...e, msg: '#uid2' })
  check('已登记角色保留原序号，可先切回另一行', view?.rows[1].current && view.rows[0].uid === '123456783')
  await app.uidCmd(e)
  check('同一 UID 已手动登记时可以切换并保存', view?.rows[0].current && (await UserDB.find(user.qq)).games.gs.uid === '123456783')
  const del = { ...e, msg: '#删除uid1' }
  await app.delCmd(del)
  const saved = (await UserDB.find(user.qq)).games.gs
  check('撤销登记后选回另一行并落库', !saved.data['123456783'] && saved.uid === '123456782' && view?.rows[1].current)
  check('原序号恢复仅 SK，凭据仍在', view?.rows[0].skOnly && (await stokenStore.getUserStoken(user.qq))['123456783']?.stuid === '96000018')
  check('回执说明保留 SK', /保留.*SK/.test(replies.at(-1)))
  await app.delCmd(del)
  check('再次删除只提示没有手动登记', /仅有 SK.*没有.*手动登记/.test(replies.at(-1)))
}

console.log('=== CK 状态四档 ===')
{
  failAt = ''
  const ok = await checkCkStatus(ckOf('96000001'))
  check('正常', ok.status === 0 && ok.uids.length === 3, JSON.stringify(ok))

  failAt = 'detail'
  const s1 = await checkCkStatus(ckOf('96000001'))
  check('只能查角色（详情失败→1）', s1.status === 1, JSON.stringify(s1))

  failAt = 'character'
  const s2 = await checkCkStatus(ckOf('96000001'))
  check('只能查体力（角色失败→2）', s2.status === 2, JSON.stringify(s2))

  failAt = 'note'
  const s3 = await checkCkStatus(ckOf('96000001'))
  check('失效（便笺失败→3）', s3.status === 3, JSON.stringify(s3))
  failAt = ''
}


console.log('=== 无序号删除：当前生效账号 ===')
{
  const user = await NoteUser.create(QQ_VIEW)
  user.setMainUid('123456789', 'gs')
  const hit = await resolveCurrentRow(user)
  check('无序号取当前生效 UID 所在行', hit?.row?.uid === '123456789' && hit.row.current === true, JSON.stringify(hit?.row))

  // 原神优先：星铁也有主 UID 时仍取原神
  const gsRow = user.getUid('gs')
  user.setMainUid(uidOf('2', '96000001'), 'sr')
  const hit2 = await resolveCurrentRow(user)
  check('原神优先于星铁', hit2?.row?.uid === gsRow && hit2.row.game === 'gs')

  check('写了星铁前缀就只认星铁分区', (await resolveCurrentRow(user, 'sr'))?.row?.game === 'sr')

  // 只有原神主 UID 的用户：不写前缀仍能取到；写了星铁前缀不许跨区兜底
  const gsOnly = await NoteUser.create('60097')
  gsOnly.addRegUid('123456780', 'gs')
  check('只有原神主 UID 时不写前缀仍取原神', (await resolveCurrentRow(gsOnly))?.row?.uid === '123456780')
  check('该分区没有主 UID 时返回 null（不跨区兜底）', (await resolveCurrentRow(gsOnly, 'sr')) === null)

  const empty = await NoteUser.create('60099')
  check('没有生效账号时返回 null', (await resolveCurrentRow(empty)) === null)
}

console.log('=== 删除命令：非法序号不能回退到当前账号 ===')
{
  const { accountManager } = await importMod('apps/account.js')
  const { MysUserDB } = await importMod('model/db/index.js')
  const qq = '60017'
  const ltuid = '96000017'
  const uid = uidOf('1', ltuid)
  ROLES[ltuid] = [{ game_biz: 'hk4e_cn', game_uid: uid }]
  await bindCk({ user_id: qq }, ckOf(ltuid))
  await stokenStore.saveBingStoken(qq, { [uid]: skEntry(ltuid, uid, 'cn_gf01') })
  const app = new accountManager()
  app.replyView = async () => {}
  for (const msg of [
    '#删除sk0', '#删除sk00', '#删除ck0', '#原神解绑stoken+0', '#删除uid 0',
    '#删除sk+', '#删除sk++', '#解绑stoken +', '#删除ck+', '#删除uid +',
    '#删除uid++1', '#原神删除CK + +1', '#解绑stoken + + 1'
  ]) {
    const replies = []
    const handled = await app.delCmd({ user_id: qq, msg, reply: text => replies.push(text) })
    check(`${msg} 拒绝并拦截下游`, handled === true && replies[0]?.includes('序号从 1 开始'))
  }
  check('原 SK 文件保留', stokenStore.getOwnStoken(qq)[uid]?.stuid === ltuid)
  check('原 CK 和账号归属保留', (await MysUserDB.find(ltuid))?.ck === ckOf(ltuid) &&
    (await UserDB.findByPk(qq)).ltuids === ltuid)

  const event = { user_id: qq, reply: text => check(`意外的删除提示：${text}`, false) }
  await app.delCmd({ ...event, msg: '#删除ck' })
  check('省略序号仍删除当前 CK，保留 SK', !(await MysUserDB.find(ltuid)) && !!stokenStore.getOwnStoken(qq)[uid])
  const handled = await app.delCmd({ ...event, msg: '#删除sk + 1' })
  check('加号后有有效序号仍可删除 SK 并拦截下游', handled === true && !stokenStore.getOwnStoken(qq)[uid])
}

console.log('=== 删除命令的接线（静态约束） ===')
{
  const appSrc = fs.readFileSync(path.join(pluginRoot, 'apps/account.js'), 'utf8')
  check('带序号按分区取行', appSrc.includes("await resolveRow(user, index, cmdGame(e, match[1] || ''))"))
  check('ck/sk 不带序号走当前生效行', appSrc.includes('await resolveCurrentRow(user, namedGame)'))
  check('uid 不带序号仍然提示', appSrc.includes('请带上序号，例如 #删除uid1'))
  check('删 uid/ck 不放行（避免误触其它插件的同名命令）', !appSrc.includes('if (kind !== \'sk\')'))
}

console.log('=== 命令规则认游戏前缀（*uid / %uid 靠框架改写成 #星铁uid）===')
{
  // 框架把 * / % / 星铁 / 绝区零 一律改写成 #星铁 / #绝区零 开头的字面量，
  // 所以规则里必须有可选游戏组；漏了就会「命令没反应」（2026-12 现场问题）
  // 规则由注册表动态生成（新游戏加进来后仍是 6 条），直接取插件实例注册的 rule
  const { accountManager } = await importMod('apps/account.js')
  const app = new accountManager()
  const rules = app.rule.map(rule => new RegExp(rule.reg))
  const accepts = msg => rules.some(re => re.test(msg))

  check('抓到 6 条规则', rules.length === 6, String(rules.length))
  for (const msg of ['#uid', '#uid1', '#我的ck', '#我的sk', '#检查ck状态',
    '#删除uid1', '#删除ck1', '#删除sk1', '#删除stoken2',
    '#删除uid 1', '#删除ck 2', '#解绑uid1', '#解绑stoken1',
    '#绑定uid 123456789', '#绑定 123456789', '#绑定uid+123456789']) {
    check(`无前缀仍命中：${msg}`, accepts(msg), '')
  }
  for (const msg of ['#星铁uid', '#星铁uid1', '#绝区零uid', '#绝区零uid1',
    '#星铁删除uid1', '#绝区零删除sk1', '#星铁我的ck', '#星铁我的sk', '#绝区零检查ck状态',
    '#原神uid2', '#原神删除ck1',
    '#星铁绑定uid 200000001', '#绝区零绑定 100000001', '#绝区零删除uid 2', '#星铁解绑sk1']) {
    check(`带游戏名仍命中：${msg}`, accepts(msg), '')
  }
  for (const msg of ['#绑定uid 12345', '#绑定uid abc', '#绑定 12345', '#星铁uid 1', '#删除uid abc']) {
    check(`不该命中的不命中：${msg}`, !accepts(msg), '')
  }
}

console.log('=== 删除 SK：同一 QQ 跨游戏同号，旧 SK 缺失游戏和区服 ===')
{
  const { accountManager } = await importMod('apps/account.js')
  const { MysUserDB } = await importMod('model/db/index.js')
  const app = new accountManager()
  app.replyView = async () => {}
  const uid = '123456789'
  for (const [i, msg] of ['#删除sk1', '#删除sk'].entries()) {
    const qq = String(60100 + i)
    const a = String(96100000 + i)
    const b = String(96200000 + i)
    ROLES[a] = [{ game_biz: 'hk4e_cn', game_uid: uid }, { game_biz: 'hkrpg_cn', game_uid: '123456780' }]
    ROLES[b] = [{ game_biz: 'hkrpg_cn', game_uid: uid }]
    await bindCk({ user_id: qq }, ckOf(a))
    await bindCk({ user_id: qq }, ckOf(b))

    // B 的星铁旧票会被展示层归入原神。A 只有另一角色的票时，仍应按账号匹配。
    const old = { uid, stuid: b, stoken: 'v2_b' }
    const file = path.join(stokenDir, qq + '.yaml')
    fs.writeFileSync(file, JSON.stringify(old))
    const replies = []
    const e = { user_id: qq, msg, reply: text => replies.push(text) }
    check(`${msg} 目标无 SK 时拦截下游`, await app.delCmd(e) === true && replies[0]?.includes('没有绑定 sk'))
    check(`${msg} 不删除同号旧票和任一 CK`, stokenStore.getOwnStoken(qq)[uid]?.stuid === b &&
      !!(await MysUserDB.find(a)) && !!(await MysUserDB.find(b)))

    stokenStore.saveBingStoken(qq, { '123456780': skEntry(a, '123456780', 'prod_gf_cn') })
    check(`${msg} 目标有其他游戏的 SK 时正常删除并拦截下游`, await app.delCmd(e) === true)
    const left = Object.values(stokenStore.getOwnStoken(qq))
    check(`${msg} 仅保留 B 的旧票`, left.length === 1 && left[0].stuid === b)
    check(`${msg} 只级联 A 的 CK 和归属`, !(await MysUserDB.find(a)) &&
      (await MysUserDB.find(b))?.ck === ckOf(b) && (await UserDB.findByPk(qq)).ltuids === b)
  }
}

console.log('=== 删除 SK：缺票不删 CK，同账号混合条目不依赖顺序 ===')
{
  const { accountManager } = await importMod('apps/account.js')
  const { MysUserDB } = await importMod('model/db/index.js')
  const app = new accountManager()
  app.replyView = async () => {}
  const fallback = path.join(tmpDir, 'account-external')
  fs.mkdirSync(fallback, { recursive: true })
  const previous = process.env.AXIU_STOKEN_FALLBACK
  process.env.AXIU_STOKEN_FALLBACK = fallback
  try {
    const cases = [
      ['外部缺票', fallback, undefined],
      ['外部空票', fallback, ''],
      ['外部纯空白', fallback, '  '],
      ['外部非字符串', fallback, {}],
      ['自有纯空白', stokenDir, '  ']
    ]
    for (const [i, [label, dir, stoken]] of cases.entries()) {
      const qq = String(60200 + i)
      const id = String(96300000 + i)
      ROLES[id] = [{ game_biz: 'hk4e_cn', game_uid: '123456789' }]
      await bindCk({ user_id: qq }, ckOf(id))
      const file = path.join(dir, qq + '.yaml')
      const raw = JSON.stringify({ '223456789': { uid: '223456789', stuid: id, game: 'sr', stoken } })
      fs.writeFileSync(file, raw)
      const replies = []
      const e = { user_id: qq, msg: i % 2 ? '#删除sk' : '#删除sk1', reply: text => replies.push(text) }
      check(`${label} 拦截下游并提示无 SK`, await app.delCmd(e) === true && replies[0]?.includes('没有绑定 sk'))
      check(`${label} 保留 CK、归属和原文件`, (await MysUserDB.find(id))?.ck === ckOf(id) &&
        (await UserDB.findByPk(qq)).ltuids === id && fs.existsSync(file) && fs.readFileSync(file, 'utf8') === raw)
    }

    for (const [i, dir] of [stokenDir, stokenDir, fallback].entries()) {
      const qq = String(60300 + i)
      const id = String(96400000 + i)
      ROLES[id] = [{ game_biz: 'hk4e_cn', game_uid: '123456789' }]
      await bindCk({ user_id: qq }, ckOf(id))
      const missing = { 'gs:123456789': { uid: '123456789', stuid: id, game: 'gs' } }
      const valid = { 'sr:223456789': skEntry(id, '223456789', 'prod_gf_cn') }
      const raw = JSON.stringify(i === 1 ? { ...valid, ...missing } : { ...missing, ...valid })
      const file = path.join(dir, qq + '.yaml')
      fs.writeFileSync(file, raw)
      const handled = await app.delCmd({ user_id: qq, msg: '#删除sk1', reply: () => {} })
      check(`混合记录 ${i} 只允许自有来源级联并拦截下游`, handled === true &&
        (dir === fallback
          ? (await MysUserDB.find(id))?.ck === ckOf(id) && (await UserDB.findByPk(qq)).ltuids === id
          : !(await MysUserDB.find(id)) && !(await UserDB.findByPk(qq)).ltuids))
      check(`混合记录 ${i} 只清理自有文件`, dir === fallback
        ? fs.readFileSync(file, 'utf8') === raw
        : !fs.existsSync(file))
    }
  } finally {
    if (previous === undefined) delete process.env.AXIU_STOKEN_FALLBACK
    else process.env.AXIU_STOKEN_FALLBACK = previous
  }
}

console.log('=== 旧文件中票值相同也不能跨账号级联 ===')
{
  const qq = '60102'
  const uid = '123456789'
  const a = skEntry('96100002', uid, 'cn_gf01')
  const b = skEntry('96200002', uid, 'prod_gf_cn')
  stokenStore.saveBingStoken(qq, { [uid]: a, [`sr:${uid}`]: b })
  const user = await NoteUser.create(qq)
  await deleteSk(user, (await resolveRow(user, 1, 'gs')).row)
  const left = Object.values(stokenStore.getOwnStoken(qq))
  check('同票值但不同 stuid 的星铁条目保留', left.length === 1 && left[0].stuid === b.stuid)

  // 旧接口不传 stuid 时，仅清理同票值且同样没有账号标记的条目。
  stokenStore.saveBingStoken(qq, {
    [uid]: { uid, stoken: b.stoken },
    '123456780': { uid: '123456780', stoken: b.stoken }
  })
  check('无账号参数且跨游戏重号时拒绝删除', !stokenStore.deleteStokenEntry(qq, uid) &&
    Object.keys(stokenStore.getOwnStoken(qq)).length === 3)
  check('兼容按唯一 UID 删除未标记账号的旧票', stokenStore.deleteStokenEntry(qq, '123456780'))
  const kept = Object.values(stokenStore.getOwnStoken(qq))
  check('两条无标记旧票一并删除，保留带账号的同票条目', kept.length === 1 && kept[0].stuid === b.stuid)
}

console.log('=== 删 sk 不越界销毁别人名下的 CK ===')
{
  // QQ-A 持有 CK；QQ-B 只有同一个账号的 sk 条目（双绑 / 扫码后 CK 绑定被拒都会留下这种状态）
  const LT = '96000016'
  await bindCk({ user_id: '60011' }, ckOf(LT))
  await stokenStore.saveBingStoken('60012', {
    [uidOf('1', LT)]: skEntry(LT, uidOf('1', LT), 'cn_gf01')
  })
  const b = await NoteUser.create('60012')
  const viewB = await buildAccountView(b)
  const row = viewB.rows.find(r => r.uid === uidOf('1', LT))
  check('B 的视图里这一行来自 sk', row?.source === 'sk', JSON.stringify(row))
  await deleteSk(b, row)
  check('B 自己的 sk 条目被删掉', Object.keys(await stokenStore.getUserStoken('60012')).length === 0,
    JSON.stringify(Object.keys(await stokenStore.getUserStoken('60012'))))
  // 读库断言：NoteUser / MysUser 有实例缓存，看内存对象会掩盖「行被 destroy」
  const { MysUserDB } = await importMod('model/db/index.js')
  const aRow = await MysUserDB.find(LT)
  check('A 名下的 CK 记录还在', aRow && aRow.ck === ckOf(LT), JSON.stringify(aRow && aRow.ck))
}

console.log('=== #绑定uid：只登记、不建 CK ===')
{
  const { accountManager } = await importMod('apps/account.js')
  const app = new accountManager()
  const replies = []
  const mkEvent = msg => ({ user_id: '60021', msg, isPrivate: true, isGroup: false, reply: async m => replies.push(String(m)) })

  await app.bindUid(mkEvent('#绑定uid 123456789'))
  const u1 = await NoteUser.create('60021')
  check('UID 登记到原神分区', u1.getUid('gs') === '123456789', u1.getUid('gs'))
  check('没有任何 CK（只绑定不等于登录）', u1.hasCk === false)
  check('回执引导扫码而不是只说成功', replies.join(' ').includes('#扫码登录'), replies.join(' '))

  await app.bindUid(mkEvent('#星铁绑定uid 200000001'))
  const u2 = await NoteUser.create('60021')
  check('星铁前缀登记到星铁分区', u2.getUid('sr') === '200000001', u2.getUid('sr'))

  replies.length = 0
  await app.bindUid(mkEvent('#绑定uid 1234567'))
  check('位数不对给提示且不写库', replies.join(' ').includes('8~10 位数字') && (await NoteUser.create('60021')).getUid('gs') === '123456789',
    replies.join(' '))
}

console.log('=== @别人查面板：不会把对方的 UID 登记到自己名下 ===')
{
  // 现场：A 无任何绑定，@B（sk/ck/uid 齐全）查 B 的面板；随后 A 的 #uid 多出了 B 的 UID。
  // 原因：miao 取到目标 uid 后会 e.uid = uid，而 getUid 的第一分支把 e.uid 当成「命令参数」
  // 调了 autoRegUid —— 写的是**发送者** A 的用户行。
  const a = await NoteUser.create('61001')
  const b = await NoteUser.create('61002')
  b.addRegUid('100000999', 'gs')
  check('A 初始没有 UID', !a.getUid('gs'), String(a.getUid('gs')))

  const e = { user_id: '61001', at: '61002', msg: '#胡桃面板', game: 'gs', reply: async () => {} }
  const first = await getUid(e)
  check('@ 场景取到被 @ 者的 UID', first === '100000999', String(first))

  // miao 解析完会把 uid 回写到事件上，同一轮里还会再取一次
  e.uid = first
  const second = await getUid(e)
  check('回写后再取仍是对方的 UID', second === '100000999', String(second))
  check('A 名下没有被写上对方的 UID', !(await NoteUser.create('61001')).getUid('gs'),
    String((await NoteUser.create('61001')).getUid('gs')))
}

console.log('=== #uid 视图（genshin 原版 uid-list 字段）===')
{
  const { toUidListView } = await importMod('model/mys/accountView.js')
  const { createFacePicker, zzzFacePool } = await importMod('components/miaoAssets.js')

  // 绝区零头像池：临时目录里放一张正常图 + 一张 1 字节占位，验证只收正常文件
  const zzzDir = path.join(tmpDir, 'zzz-faces')
  fs.rmSync(zzzDir, { recursive: true, force: true })
  fs.mkdirSync(zzzDir, { recursive: true })
  fs.writeFileSync(path.join(zzzDir, 'IconRoleCrop01.webp'), Buffer.alloc(2048))
  fs.writeFileSync(path.join(zzzDir, 'IconRoleCrop02.webp'), Buffer.alloc(8))
  process.env.AXIU_ZZZ_FACE_DIR = zzzDir
  check('绝区零头像跳过 1 字节占位文件', zzzFacePool().length === 1 && zzzFacePool()[0].endsWith('IconRoleCrop01.webp'), JSON.stringify(zzzFacePool()))

  // 发牌器：一张图内不重复，发完一轮才重新洗牌
  {
    const pool = ['a.webp', 'b.webp', 'c.webp', 'd.webp']
    const pick = createFacePicker(pool, () => 0)
    const got = [pick(), pick(), pick(), pick()]
    check('发牌一轮内不重复', new Set(got).size === 4, got.join(','))
    check('发完一轮后还能继续发（重新洗牌）', pool.includes(pick()), '')
    const empty = createFacePicker([], () => 0)
    check('池子为空时返回空串（留白）', empty() === '', '')
  }

  const view = toUidListView({
    games: [
      {
        key: 'gs',
        name: '原神',
        currentUid: '100000001',
        uidList: [
          { uid: '100000001', no: 1, source: 'ck', name: '阿修', level: 60, face: 'f.png', banner: 'b.png' },
          { uid: '100000002', no: 2, source: 'reg' }
        ]
      },
      { key: 'sr', name: '星穹铁道', currentUid: '', uidList: [{ uid: '200000002', no: 1, source: 'reg' }] },
      { key: 'zzz', name: '绝区零', currentUid: '', uidList: [{ uid: '200000001', no: 1, source: 'sk' }] }
    ]
  })
  check('按游戏分组', view.uids.length === 3 && view.uids[0].key === 'gs', JSON.stringify(view.uids.map(g => g.key)))
  check('当前 uid 透传给模板', view.uids[0].uid === '100000001', view.uids[0].uid)
  check('CK 行标记 ck', view.uids[0].uidList[0].type === 'ck')
  check('注册行标记 reg', view.uids[0].uidList[1].type === 'reg')
  check('行号是分区序号（各区从 1 起，星铁/绝区零不接原神的号）', view.uids[0].uidList[1].no === 2 && view.uids[2].uidList[0].no === 1)
  check('绝区零仍用通用背景标记', view.uids[2].uidList[0].zzz_banner === true)
  check('面板信息透传', view.uids[0].uidList[0].name === '阿修' && view.uids[0].uidList[0].level === 60 && view.uids[0].uidList[0].face.endsWith('f.png'))
  check('头像给的是绝对路径（模板直接进 CSS url）', path.isAbsolute(view.uids[0].uidList[0].face), view.uids[0].uidList[0].face)
  check('无面板信息时给空串', view.uids[0].uidList[1].name === '' && view.uids[0].uidList[1].level === '')
  const gsOn = fs.existsSync(path.resolve(pluginRoot, '../miao-plugin/resources/meta-gs/character'))
  const srOn = fs.existsSync(path.resolve(pluginRoot, '../miao-plugin/resources/meta-sr/character'))
  check('没有真实头像时：原神行只用 meta-gs 的角色头像',
    gsOn ? /meta-gs\/character\/.+\/imgs\/face\.(webp|png)$/.test(view.uids[0].uidList[1].face) : view.uids[0].uidList[1].face === '',
    view.uids[0].uidList[1].face)
  check('星铁行只用 meta-sr（不借原神的池子）',
    srOn ? /meta-sr\/character\/.+\/imgs\/face\.(webp|png)$/.test(view.uids[1].uidList[0].face) : view.uids[1].uidList[0].face === '',
    view.uids[1].uidList[0].face)
  check('绝区零行用 ZZZ-Plugin 的方形头像', /IconRoleCrop01\.webp$/.test(view.uids[2].uidList[0].face), view.uids[2].uidList[0].face)
  // 一张图里多行不重复（池子够大时）
  if (gsOn) {
    const multi = toUidListView({
      games: [{
        key: 'gs',
        name: '原神',
        currentUid: '',
        uidList: [1, 2, 3, 4].map((n, i) => ({ uid: '10000000' + n, no: i + 1, source: 'reg' }))
      }]
    })
    const faces = multi.uids[0].uidList.map(r => r.face)
    check('同一张图内头像不重复', new Set(faces).size === faces.length, JSON.stringify(faces))
  }
  check('命令层改用原版模板', fs.readFileSync(path.join(pluginRoot, 'apps/account.js'), 'utf8').includes("render('html/user', 'uid-list'"))
  const tpl = fs.readFileSync(path.join(pluginRoot, 'resources/html/user/uid-list.html'), 'utf8')
  check('空态只引导 #扫码登录（不再教 *绑定123456789）',
    tpl.includes('「#扫码登录」') && !tpl.includes('请发送CK或通过'), '')
  check('有名字就显示（miao 数据里 level 常为空，别拿它当显示条件）',
    tpl.includes('if uid.name}}') && !tpl.includes('uid.name && uid.level'), '')
  check('仅 SK 的行提示先绑定再切换', toUidListView(view0).uids[0].uidList[2].skOnly && tpl.includes('{{if uid.skOnly}}'))
  check('等级为空时不拼 Lv.（避免出现「名字 Lv.」）',
    tpl.includes('{{if uid.level}} Lv.{{uid.level}}{{/if}}'), '')
  check('无面板数据时的提示仍保留（miao 面板没数据时就是这个分支）',
    tpl.includes('暂无uid信息'), '')
}

console.log('=== 非法 uid 行被过滤（库里残留的空串/半截 uid）===')
{
  const { buildAccountView, toUidListView } = await importMod('model/mys/accountView.js')
  const fakeUser = {
    qq: '40001',
    mysUsers: {
      90000001: { uids: { gs: ['', '100000001'], sr: ['200000001'] } }
    },
    _games: { gs: { data: { '': {}, '100000002': {} } } },
    getUid: game => (game === 'gs' ? '100000001' : '')
  }
  const view = await buildAccountView(fakeUser)
  check('空串 uid 不进入行列表', view.rows.every(row => row.uid !== ''), JSON.stringify(view.rows.map(r => r.uid)))
  check('非法 uid 的注册行也不进', !view.rows.some(row => row.uid === ''), JSON.stringify(view.rows.map(r => r.uid)))
  check('合法 uid 一个不少', view.rows.map(row => row.uid).sort().join(',') === '100000001,100000002,200000001', JSON.stringify(view.rows.map(r => r.uid)))
  const list = toUidListView(view)
  check('模板数据里没有空 uid（#uid 图不再出现空白行）',
    list.uids.every(g => g.uidList.every(item => /^\d{8,10}$/.test(item.uid))),
    JSON.stringify(list.uids.map(g => g.uidList.map(i => i.uid))))
}

finish()
