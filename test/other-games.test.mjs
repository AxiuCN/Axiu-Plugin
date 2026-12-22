/**
 * 其他米哈游游戏（崩坏3 / 崩坏学园2 / 未定事件簿 / 星布谷地）—— 凭证与签到
 *
 * 覆盖：游戏注册表（含因缘精灵占位）、按游戏 UID 校验、角色列表落库 + region 缓存、
 * 新游戏命令前缀（accept 改写）与账号命令、签到接口/请求头、签到报告、
 * 新手账号视图、CK 状态降级、扫码 SK 归档、配置默认全开与锅巴开关。
 */
import fs from 'node:fs'
import path from 'node:path'
import { checker, importMod, installFrameworkStubs, tmpFile } from './_helper.mjs'

const { check, finish } = checker()
const dbFile = tmpFile('other-games.db')
fs.rmSync(dbFile, { force: true })
process.env.AXIU_DB_STORAGE = dbFile
const stokenDir = tmpFile('other-games-stoken')
fs.rmSync(stokenDir, { recursive: true, force: true })
fs.mkdirSync(stokenDir, { recursive: true })
process.env.AXIU_STOKEN_DIR = stokenDir
const cfgDir = tmpFile('other-games-config')
fs.rmSync(cfgDir, { recursive: true, force: true })
fs.mkdirSync(cfgDir, { recursive: true })
process.env.AXIU_CONFIG_DIR = cfgDir

const store = installFrameworkStubs()

/** 各 biz 的角色列表（getUserGameRolesByCookie 的桩数据） */
let rolesByBiz = {}
const calls = []
const ok = payload => ({
  ok: true,
  status: 200,
  json: async () => payload,
  text: async () => JSON.stringify(payload),
  headers: { getSetCookie: () => [] }
})
globalThis.fetch = async (url, options = {}) => {
  const u = String(url)
  calls.push({ url: u, options })
  if (u.includes('getUserGameRolesByCookie')) {
    const biz = /game_biz=([a-z0-9_]+)/.exec(u)?.[1]
    const list = biz ? (rolesByBiz[biz] || []) : Object.values(rolesByBiz).flat()
    return ok({ retcode: 0, data: { list } })
  }
  if (u.includes('/event/luna/')) {
    return ok({ retcode: 0, message: 'OK', data: { is_sign: true, total_sign_day: 1, first_bind: false } })
  }
  if (u.includes('getMultiTokenByLoginTicket')) {
    return ok({ retcode: 0, data: { list: [{ token: 'v2_new' }, { token: 'lt_new' }] } })
  }
  return ok({ retcode: 0, data: {} })
}

const { ready } = await importMod('model/db/index.js')
await ready()
const { default: MysUser } = await importMod('model/mys/MysUser.js')
const { default: NoteUser } = await importMod('model/mys/NoteUser.js')
const { buildAccountView, resolveRow } = await importMod('model/mys/accountView.js')
const { GAMES, PLANNED_GAMES, gameKeys, gameKeyOfBiz, isValidGameUid, gameKeyOfAlias, usesRegionCache, cnGameBizList } = await importMod('components/games.js')

const QQ = '80001'
const LTUID = '9479121'
rolesByBiz = {
  hk4e_cn: [{ game_biz: 'hk4e_cn', game_uid: '101062830', region: 'cn_gf01' }],
  bh3_cn: [
    { game_biz: 'bh3_cn', game_uid: '12369950', region: 'android01' },
    { game_biz: 'bh3_cn', game_uid: '224313977', region: 'pc01' }
  ],
  bh2_cn: [{ game_biz: 'bh2_cn', game_uid: '21112222', region: 'prod_gf_cn' }],
  nxx_cn: [{ game_biz: 'nxx_cn', game_uid: '123456789', region: 'cn_gf01' }],
  hyg_cn: [{ game_biz: 'hyg_cn', game_uid: '987654321', region: 'prod_gf_cn' }],
  // 新游戏只收国服：这条 global 角色不应被收进来
  bh3_global: [{ game_biz: 'bh3_global', game_uid: '12345678', region: 'os_usa' }]
}

const allRoles = rolesByBiz

console.log('=== 注册表 ===')
{
  check('7 个活跃游戏（顺序固定）', gameKeys().join(',') === 'gs,sr,zzz,bh3,bh2,wd,pet', gameKeys().join(','))
  check('因缘精灵只在占位表，不参与遍历', PLANNED_GAMES.length === 1 && PLANNED_GAMES[0].key === 'hna' && !gameKeys().includes('hna'))
  check('新游戏只收国服 biz',
    gameKeyOfBiz('bh3_cn') === 'bh3' && gameKeyOfBiz('bh2_cn') === 'bh2' &&
    gameKeyOfBiz('nxx_cn') === 'wd' && gameKeyOfBiz('hyg_cn') === 'pet' &&
    gameKeyOfBiz('bh3_global') === '' && gameKeyOfBiz('nxx_global') === '' && gameKeyOfBiz('abc_cn') === '')
  check('UID 规则按游戏（崩二 6~8、未定 8~9、星布 9、崩三 8~10）',
    isValidGameUid('12345678', 'bh2') && !isValidGameUid('12345', 'bh2') && !isValidGameUid('123456789', 'bh2') &&
    isValidGameUid('12345678', 'wd') && isValidGameUid('123456789', 'wd') && !isValidGameUid('1234567', 'wd') &&
    isValidGameUid('123456789', 'pet') && !isValidGameUid('12345678', 'pet') &&
    isValidGameUid('12345678', 'bh3') && isValidGameUid('123456789', 'bh3') && !isValidGameUid('1234567', 'bh3') &&
    isValidGameUid('123456789', 'gs'))
  check('中文别名映射到新游戏', gameKeyOfAlias('崩三') === 'bh3' && gameKeyOfAlias('崩二') === 'bh2' &&
    gameKeyOfAlias('未定') === 'wd' && gameKeyOfAlias('星布') === 'pet' && gameKeyOfAlias('星铁') === 'sr')
  check('注册表映射不认原型链名字', gameKeyOfBiz('constructor') === '' && gameKeyOfBiz('__proto__') === '' && gameKeyOfBiz('toString') === '')
  check('新旧游戏的区服来源标记', usesRegionCache('bh3') && usesRegionCache('bh2') && usesRegionCache('wd') && usesRegionCache('pet') &&
    !usesRegionCache('gs') && !usesRegionCache('sr') && !usesRegionCache('zzz'))
  check('国服 biz 列表由注册表生成（7 个）', cnGameBizList().length === 7 && cnGameBizList().includes('hyg_cn') && !cnGameBizList().includes('bh3_global'))
}

console.log('=== 角色列表落库 + region 缓存 ===')
{
  const mys = new MysUser(LTUID, { cache: false })
  await mys.initDB()
  mys.setCkData({ ck: `ltuid=${LTUID}; account_id=${LTUID};` })
  const ret = await mys.reqMysUid()
  check('reqMysUid 成功', ret.status === 0, JSON.stringify(ret))
  check('新游戏 UID 落库',
    mys.uids.bh3.join(',') === '12369950,224313977' && mys.uids.bh2.join(',') === '21112222' &&
    mys.uids.wd.join(',') === '123456789' && mys.uids.pet.join(',') === '987654321',
    JSON.stringify(mys.uids))
  check('新游戏的 global 角色不收', mys.uids.bh3.length === 2, String(mys.uids.bh3.length))
  check('region 写入缓存（崩三 android01 / 崩二 prod_gf_cn / 未定 cn_gf01 / 星布 prod_gf_cn）',
    store.strings.get('Axiu-Plugin:game-region:bh3:12369950') === 'android01' &&
    store.strings.get('Axiu-Plugin:game-region:bh3:224313977') === 'pc01' &&
    store.strings.get('Axiu-Plugin:game-region:bh2:21112222') === 'prod_gf_cn' &&
    store.strings.get('Axiu-Plugin:game-region:wd:123456789') === 'cn_gf01' &&
    store.strings.get('Axiu-Plugin:game-region:pet:987654321') === 'prod_gf_cn')

  // 只有不受支持的角色（如因缘精灵 abc_cn）→ 明确错误，而不是「没有角色」被误判成成功
  rolesByBiz = { abc_cn: [{ game_biz: 'abc_cn', game_uid: '123456789', region: 'prod_gf_cn' }] }
  const other = new MysUser('9479122', { cache: false })
  await other.initDB()
  other.setCkData({ ck: 'ltuid=9479122; account_id=9479122;' })
  const noRole = await other.reqMysUid()
  check('只绑了占位游戏 → 报错文案', noRole.status !== 0 && noRole.msg === '该账号尚未绑定支持的游戏角色', JSON.stringify(noRole))
  rolesByBiz = {}

  // addUid 按游戏规则校验
  const m2 = new MysUser('9479123', { cache: false })
  m2.setCkData({})
  m2.addUid('12345678', 'bh2')
  m2.addUid('12345', 'bh2')
  m2.addUid('1234567', 'wd')
  m2.addUid('12345678', 'wd')
  check('addUid 拒收不符规则的 UID', m2.uids.bh2.join(',') === '12345678' && m2.uids.wd.join(',') === '12345678', JSON.stringify(m2.uids))

  // 绑到用户上，账号视图出现新游戏分区
  const user = await NoteUser.create(QQ)
  await user.addMysUser(mys)
  const view = await buildAccountView(user)
  check('账号视图含 7 个分区', view.games.map(g => g.key).join(',') === 'gs,sr,zzz,bh3,bh2,wd,pet', view.games.map(g => g.key).join(','))
  check('新游戏行进入视图',
    view.games.find(g => g.key === 'bh2').uidList.length === 1 &&
    view.games.find(g => g.key === 'wd').uidList.length === 1 &&
    view.games.find(g => g.key === 'pet').uidList.length === 1 &&
    view.games.find(g => g.key === 'bh3').uidList.length === 2,
    JSON.stringify(view.games.map(g => [g.key, g.uidList.length])))

  console.log('=== 签到报告与状态 ===')
  const { getInfo } = await importMod('model/signin/gameSign.js')
  const { GAME_INFO } = await importMod('model/signin/client.js')
  check('GAME_INFO 与注册表 key 一一对应', Object.keys(GAME_INFO).sort().join(',') === [...GAMES.map(g => g.key)].sort().join(','), Object.keys(GAME_INFO).join(','))

  const cases = [
    ['bh3', '12369950', 'android01', '/event/luna/bh3/info', 'e202306201626331', 'https://webstatic.mihoyo.com', '', 'bbs/event/signin/bh3/'],
    ['bh2', '21112222', 'prod_gf_cn', '/event/luna/bh2/info', 'e202203291431091', 'https://webstatic.mihoyo.com', '', 'bbs/event/signin/bh2/'],
    ['wd', '123456789', 'cn_gf01', '/event/luna/nxx/info', 'e202202251749321', 'https://webstatic.mihoyo.com', '', 'bbs/event/signin/nxx/'],
    ['pet', '987654321', 'prod_gf_cn', '/event/luna/hyg/info', 'e202611241658231', 'https://act.mihoyo.com', 'hyg', '']
  ]
  for (const [game, uid, region, urlPath, actId, origin, signGame, refererPart] of cases) {
    calls.length = 0
    await getInfo({ uid, game, region, ck: 'ltuid=9479121;' })
    const call = calls.find(c => c.url.includes('/event/luna/'))
    const headers = call?.options?.headers || {}
    check(`${game} 签到 info 路径 / act_id / region`,
      !!call && call.url.includes(urlPath) && call.url.includes(`act_id=${actId}`) &&
      call.url.includes(`region=${region}`) && call.url.includes(`uid=${uid}`),
      call?.url || 'no call')
    check(`${game} 请求头：Origin / Referer / signgame`,
      headers.Origin === origin && (refererPart ? String(headers.Referer).includes(refererPart) : headers.Referer === 'https://act.mihoyo.com/') &&
      (signGame ? headers['x-rpc-signgame'] === signGame : !headers['x-rpc-signgame']),
      JSON.stringify({ Origin: headers.Origin, Referer: headers.Referer, signGame: headers['x-rpc-signgame'] }))
  }

  const { signUser } = await importMod('modules/signin/runner.js')
  const { summarize, chainLines, buildStatus } = await importMod('modules/signin/report.js')
  calls.length = 0
  const result = await signUser({ qq: QQ, user, config: { bbs: { enable: false }, pace: false } })
  check('signUser 新游戏已签（已签状态）',
    result.games.bh3?.total === 2 && result.games.bh3?.already === 2 &&
    result.games.bh2?.already === 1 && result.games.wd?.already === 1 && result.games.pet?.already === 1,
    JSON.stringify(result.games))
  const lunaCalls = calls.filter(c => c.url.includes('/event/luna/'))
  check('新游戏签到用缓存的区服（崩三 android01 / pc01）',
    lunaCalls.some(c => c.url.includes('/luna/bh3/info') && c.url.includes('region=android01')) &&
    lunaCalls.some(c => c.url.includes('/luna/bh3/info') && c.url.includes('region=pc01')),
    lunaCalls.filter(c => c.url.includes('bh3')).map(c => c.url).join(' | '))
  const agg = summarize([result])
  check('汇总含新游戏',
    agg.games.bh3.total === 2 && agg.games.bh2.total === 1 && agg.games.wd.total === 1 && agg.games.pet.total === 1,
    JSON.stringify(agg.games))
  const lines = chainLines(agg).join('\n')
  check('报告行按游戏名输出',
    lines.includes('崩坏3 2 个UID：已签 2') && lines.includes('崩坏学园2 1 个UID：已签 1') &&
    lines.includes('未定事件簿 1 个UID：已签 1') && lines.includes('星布谷地 1 个UID：已签 1'),
    lines)
  const status = buildStatus({ user, config: { games: { bh3: true } } })
  check('签到状态含新游戏行', status.includes('崩坏3：CK 已绑定，2 个 UID') && status.includes('未定事件簿：CK 已绑定，1 个 UID'), status)

  console.log('=== 只有新游戏角色的 CK 状态检查 ===')
  rolesByBiz = { bh3_cn: [{ game_biz: 'bh3_cn', game_uid: '12369950', region: 'android01' }] }
  const { checkCkStatus } = await importMod('model/mys/checkCkStatus.js')
  calls.length = 0
  const ckStatus = await checkCkStatus('ltuid=9479121;')
  check('只做角色列表校验，不请求体力接口',
    ckStatus.status === 0 && ckStatus.uids.join(',') === '12369950' && !calls.some(c => /luna|dailyNote|api\/note/.test(c.url)),
    JSON.stringify({ status: ckStatus.status, uids: ckStatus.uids }))

  // 新旧混合、老游戏 UID 字段为空：不能拿新游戏的 UID 当老游戏 UID 去查体力
  rolesByBiz = {
    hk4e_cn: [{ game_biz: 'hk4e_cn', game_uid: '', uid: '' }],
    bh3_cn: [{ game_biz: 'bh3_cn', game_uid: '12369950', region: 'android01' }]
  }
  calls.length = 0
  const mixed = await checkCkStatus('ltuid=9479121;')
  check('老游戏 UID 无效时不跨游戏借用 UID',
    mixed.status === 0 && mixed.uids.join(',') === '12369950' && !calls.some(c => /luna|dailyNote|api\/note/.test(c.url)),
    JSON.stringify({ status: mixed.status, uids: mixed.uids }))
}

console.log('=== 新游戏命令前缀 ===')
{
  const { GamePrefix } = await importMod('apps/gamePrefix.js')
  const app = new GamePrefix()
  const run = msg => { const e = { msg }; app.accept(e); return e }
  let e = run('!uid')
  check('!uid → #崩三uid', e.game === 'bh3' && e.msg === '#崩三uid', JSON.stringify(e))
  e = run('¥绑定uid 12345678')
  check('¥绑定uid → #崩二绑定uid', e.game === 'bh2' && e.msg === '#崩二绑定uid 12345678', JSON.stringify(e))
  e = run('&我的ck')
  check('&我的ck → #未定我的ck', e.game === 'wd' && e.msg === '#未定我的ck', JSON.stringify(e))
  e = run('，uid')
  check('，uid → #星布uid', e.game === 'pet' && e.msg === '#星布uid', JSON.stringify(e))
  e = run('#崩坏三删除sk1')
  check('中文全名也规范化', e.game === 'bh3' && e.msg === '#崩三删除sk1', JSON.stringify(e))
  e = run('!important')
  check('非 Axiu 命令不改写', e.game === undefined && e.msg === '!important', JSON.stringify(e))
  e = run('。uid')
  check('因缘精灵占位前缀（。 ）不处理', e.game === undefined && e.msg === '。uid', JSON.stringify(e))
  for (const msg of ['!签到', '¥签到状态', '&全部签到', '#崩三签到']) {
    const ev = run(msg)
    check(`${msg} 不被改写（没有按游戏的签到命令）`, ev.game === undefined && ev.msg === msg, JSON.stringify(ev))
  }

  for (const msg of ['!我的世界', '&查看帮助', '！删除好友', '¥绑定邮箱', '!uidXYZ']) {
    const ev = run(msg)
    check(`${msg} 不匹配完整账号命令时保留事件`, ev.msg === msg && ev.game === undefined)
  }
  check('大写 UID 与账号命令一致', run('!UID').msg === '#崩三UID')
  const { accountManager } = await importMod('apps/account.js')
  const account = new accountManager()
  const rules = account.rule.map(rule => new RegExp(rule.reg))
  const accepts = msg => rules.some(re => re.test(msg))
  check('账号命令规则认新游戏前缀（中文名）',
    ['#崩三uid', '#崩三uid1', '#崩二绑定uid 12345678', '#未定我的ck', '#未定我的sk', '#星布uid', '#崩坏学园2检查ck状态', '#未定删除sk1', '#崩三解绑uid1'].every(accepts))
  check('不该命中的仍不命中', !accepts('#星布uid 1') && !accepts('#崩三绑定uid abc'))

  const replies = []
  const mkEvent = msg => ({ user_id: '80002', msg, isPrivate: true, isGroup: false, reply: async m => replies.push(String(m)) })
  await account.bindUid(mkEvent('#崩二绑定uid 123456789'))
  check('崩二 UID 格式提示按游戏（9 位不合法）',
    replies.join(' ').includes('UID 格式不对（崩坏学园2 应为 6~8 位数字），例如 #崩二绑定uid 12345678'), replies.join(' '))
  replies.length = 0
  await account.bindUid(mkEvent('#崩三绑定uid 12369950'))
  check('崩三 UID 登记成功', (await NoteUser.create('80002')).getUid('bh3') === '12369950', replies.join(' '))
  replies.length = 0
  await account.bindUid(mkEvent('#星布绑定uid 987654321'))
  check('星布 UID 登记成功', (await NoteUser.create('80002')).getUid('pet') === '987654321', replies.join(' '))
}

console.log('=== 扫码 SK 归档（新游戏 biz） ===')
{
  rolesByBiz = {
    hk4e_cn: [{ game_uid: '100000001', region: 'cn_gf01', region_name: '天空岛' }],
    hkrpg_cn: [{ game_uid: '200000001', region: 'prod_gf_cn', region_name: '星穹列车' }],
    nap_cn: [{ game_uid: '105000001', region: 'prod_gf_cn', region_name: '新艾利都' }],
    bh3_cn: [{ game_uid: '12369950', region: 'android01', region_name: '安卓国服' }],
    bh2_cn: [{ game_uid: '21112222', region: 'prod_gf_cn', region_name: '崩坏学园2' }],
    nxx_cn: [{ game_uid: '123456789', region: 'cn_gf01', region_name: '未定事件簿' }],
    hyg_cn: [{ game_uid: '987654321', region: 'prod_gf_cn', region_name: '星布谷地' }]
  }
  const { default: QrUser } = await importMod('model/qrUser.js')
  const { default: stokenStore } = await importMod('model/stokenStore.js')
  const { listSkAccounts } = await importMod('model/mys/accountView.js')
  const e = {
    user_id: '80010',
    uid: '100000001',
    raw_message: 'stoken=v2_abc;',
    reply: async () => {},
    sk: new Map(Object.entries({ stuid: '9479121', stoken: 'v2_abc', ltoken: 'lt_x', mid: 'MID' }))
  }
  calls.length = 0
  await new QrUser(e).seachUid({ data: { cookie_token: 'ct' } })
  const bizCalls = calls.filter(c => c.url.includes('getUserGameRolesByCookie')).map(c => /game_biz=([a-z0-9_]+)/.exec(c.url)?.[1])
  check('扫码查了 7 个国服 biz',
    ['hk4e_cn', 'hkrpg_cn', 'nap_cn', 'bh3_cn', 'bh2_cn', 'nxx_cn', 'hyg_cn'].every(b => bizCalls.includes(b)), bizCalls.join(','))
  const file = await stokenStore.getUserStoken('80010')
  check('新游戏 SK 条目落盘并带 game 字段',
    file['12369950']?.game === 'bh3' && file['21112222']?.game === 'bh2' &&
    file['123456789']?.game === 'wd' && file['987654321']?.game === 'pet',
    JSON.stringify(Object.fromEntries(Object.entries(file).map(([k, v]) => [k, v.game]))))
  check('SK 的 region 也写入缓存', store.strings.get('Axiu-Plugin:game-region:bh3:12369950') === 'android01')
  const accs = await listSkAccounts('80010')
  check('SK 视图聚合 7 条角色', accs.length === 1 && accs[0].uids.length === 7, JSON.stringify(accs.map(a => a.uids.map(u => u.game))))

  const { default: PassportApi } = await importMod('model/mys/passportApi.js')
  const { findStokenByLtuid } = await importMod('model/mys/ckRefresh.js')
  for (const [game, biz, region, id] of [
    ['gs', 'hk4e_cn', 'cn_gf01', '80021'], ['sr', 'hkrpg_cn', 'prod_gf_cn', '80022']
  ]) {
    const uid = '123456789'
    const legacy = { uid, region, stuid: id, stoken: 'v2_old', mid: 'old' }
    const other = { ...legacy, game: 'bh3', stuid: '80023', stoken: 'v2_other' }
    const entries = { [uid]: legacy, [`bh3:${uid}`]: other }
    if (game === 'sr') entries[`sr:${uid}`] = { ...legacy, game }
    fs.writeFileSync(path.join(stokenDir, id + '.yaml'), JSON.stringify(entries))
    rolesByBiz = { [biz]: [{ game_uid: uid, region }] }
    const event = { ...e, user_id: id, sk: new Map(e.sk).set('stuid', id) }
    for (let i = 0; i < 2; i++) await new QrUser(event).seachUid({ data: { cookie_token: 'ct' } })
    const file = stokenStore.getOwnStoken(id)
    const refreshed = await findStokenByLtuid(id)
    check(`${game} 旧记录重绑不重复、自动刷新取新票且保留异游戏账号`,
      Object.keys(file).length === 2 && file[uid]?.stoken === 'v2_abc' &&
      refreshed?.stoken.stoken === 'v2_abc' && file[`bh3:${uid}`]?.stoken === 'v2_other')
  }

  const sameUid = '123456789'
  const gs = { uid: sameUid, stuid: '80025', stoken: 'v2_gs', game: 'gs' }
  const bh3 = { uid: sameUid, stuid: '80026', stoken: 'v2_bh3', game: 'bh3' }
  const passport = cookie => new PassportApi({ user_id: '80024', uid: sameUid, cookie })
  stokenStore.saveBingStoken('80024', { [sameUid]: bh3 })
  check('无 CK 时仅有异游戏同号 SK 不可用于原神', !passport().cookies)
  stokenStore.saveBingStoken('80024', { [`gs:${sameUid}`]: gs })
  check('原神请求头选中复合键', passport().getHeaders('authKey').Cookie.includes('stoken=v2_gs;'))
  check('已知 ltuid 时拒绝同号异账号', !passport('ltuid=80027;').cookies.includes('stoken='))
  stokenStore.deleteStokenEntry('80024', sameUid, bh3.stuid)
  check('删除纯键后复合键仍可用', passport().cookies.includes('stoken=v2_gs;'))

  // 跨游戏 UID 撞号：崩坏学园2 与未定事件簿同为 8 位，碰巧同号时不能互相覆盖
  rolesByBiz = {
    bh2_cn: [{ game_uid: '12345678', region: 'prod_gf_cn', region_name: '崩坏学园2' }],
    nxx_cn: [{ game_uid: '12345678', region: 'cn_gf01', region_name: '未定事件簿' }]
  }
  const e2 = {
    user_id: '80011',
    uid: '12345678',
    raw_message: 'stoken=v2_abc;',
    reply: async () => {},
    sk: new Map(Object.entries({ stuid: '9479121', stoken: 'v2_abc', ltoken: 'lt_x', mid: 'MID' }))
  }
  await new QrUser(e2).seachUid({ data: { cookie_token: 'ct' } })
  const file2 = await stokenStore.getUserStoken('80011')
  check('跨游戏同 UID 不互相覆盖',
    Object.values(file2).length === 2 && Object.values(file2).map(v => v.game).sort().join(',') === 'bh2,wd',
    JSON.stringify(Object.fromEntries(Object.entries(file2).map(([k, v]) => [k, v.game]))))
  check('后写条目落到复合键 `<game>:<uid>`', !!file2['12345678'] && !!file2['wd:12345678'], Object.keys(file2).join(','))
  const accs2 = await listSkAccounts('80011')
  check('撞号后两条都还能被 SK 视图识别',
    accs2.length === 1 && accs2[0].uids.length === 2 && new Set(accs2[0].uids.map(u => u.game)).size === 2,
    JSON.stringify(accs2.map(a => a.uids.map(u => [u.uid, u.game]))))

  // 同 QQ、不同 stuid、不同游戏、同 UID：读取与删除都必须区分账号，不能误删另一个账号
  const mkSk = (stuid, game, uid) => ({
    stuid, stoken: `v2_${stuid}`, ltoken: 'lt', mid: 'MID', uid, userId: '80012',
    is_sign: true, region_name: 'x', region: 'cn_gf01', game
  })
  stokenStore.saveBingStoken('80012', {
    '12345678': mkSk('1111111', 'bh2', '12345678'),
    'wd:12345678': mkSk('2222222', 'wd', '12345678')
  })
  const readB = new QrUser({ user_id: '80012', uid: '12345678', game: 'bh2' }).getStoken('80012')
  const readW = new QrUser({ user_id: '80012', uid: '12345678', game: 'wd' }).getStoken('80012')
  check('getStoken 按游戏+账号区分同 UID 条目',
    readB.stuid === '1111111' && readB.game === 'bh2' && readW.stuid === '2222222' && readW.game === 'wd',
    JSON.stringify({ b: [readB.stuid, readB.game], w: [readW.stuid, readW.game] }))
  const user12 = await NoteUser.create('80012')
  const { deleteSk } = await importMod('model/mys/accountOps.js')
  const oldFile = path.join(stokenDir, '80028.yaml')
  fs.writeFileSync(oldFile, JSON.stringify(gs))
  rolesByBiz = { hk4e_cn: [{ game_biz: 'hk4e_cn', game_uid: sameUid, region: 'cn_gf01' }] }
  const { bindCk } = await importMod('model/mys/ckBind.js')
  const { user: oldUser } = await bindCk({ user_id: '80028' }, `ltuid=${gs.stuid};cookie_token=test;`)
  const oldRow = (await resolveRow(oldUser, 1, 'gs')).row
  const remove = stokenStore.deleteStokenEntry
  let refused = false
  try {
    stokenStore.deleteStokenEntry = () => false
    await deleteSk(oldUser, oldRow)
  } catch (err) {
    refused = err.message.includes('保留 CK')
  } finally {
    stokenStore.deleteStokenEntry = remove
  }
  check('自有 SK 删除失败保留 CK', refused && oldUser.hasCk && fs.existsSync(oldFile))
  await deleteSk(oldUser, oldRow)
  check('顶层单条旧文件删除后才级联 CK', !oldUser.hasCk && !fs.existsSync(oldFile))
  // 指定崩坏学园2分区（等价于 #崩二删除sk1）按分区序号取行
  const foundB = await resolveRow(user12, 1, 'bh2')
  await deleteSk(user12, foundB.row)
  const left = stokenStore.getOwnStoken('80012')
  check('删 bh2 账号不会误删同 UID 的 wd 账号',
    Object.values(left).length === 1 && Object.values(left)[0].game === 'wd' && Object.values(left)[0].stuid === '2222222',
    JSON.stringify(Object.fromEntries(Object.entries(left).map(([k, v]) => [k, [v.game, v.stuid]]))))

  // stoken() 写入也要用复合键：已有 bh2 同 UID 条目时，wd 写回不能覆盖 bh2
  stokenStore.saveBingStoken('80013', { '12345678': mkSk('1111111', 'bh2', '12345678') })
  const e13 = {
    user_id: '80013', uid: '12345678', game: 'wd', stuid: '2222222',
    reply: async () => {},
    sk: new Map(Object.entries({ stuid: '2222222' }))
  }
  await new QrUser(e13).stoken('login_ticket=LT; account_id=2222222;', e13, 'wd')
  const file13 = stokenStore.getOwnStoken('80013')
  check('stoken() 写入不覆盖同 UID 的其它游戏条目',
    Object.values(file13).length === 2 && Object.values(file13).map(v => v.game).sort().join(',') === 'bh2,wd' &&
    !!file13['12345678'] && !!file13['wd:12345678'] && file13['12345678'].stoken === 'v2_1111111' &&
    file13['wd:12345678'].stuid === '2222222',
    JSON.stringify(Object.fromEntries(Object.entries(file13).map(([k, v]) => [k, [v.game, v.stuid, v.stoken]]))))

  // 旧版没有 game 字段的 SK：仍能按默认原神分区删除（delSytk/deleteStokenEntry 的 uid 兜底）
  stokenStore.saveBingStoken('80014', {
    '12345678': { stuid: '3333333', stoken: 'v2_legacy', ltoken: 'l', mid: 'm', uid: '12345678', userId: '80014', is_sign: true, region: 'cn_gf01', region_name: '天空岛' }
  })
  const user14 = await NoteUser.create('80014')
  const foundLegacy = await resolveRow(user14, 1, 'gs')
  check('无 game 字段的 SK 归入默认原神分区', foundLegacy?.row?.uid === '12345678' && foundLegacy?.row?.game === 'gs', JSON.stringify(foundLegacy?.row))
  await deleteSk(user14, foundLegacy.row)
  check('无 game 字段的 SK 能按默认分区删除', Object.keys(stokenStore.getOwnStoken('80014')).length === 0, JSON.stringify(stokenStore.getOwnStoken('80014')))

  // 旧版无 game 字段的星铁记录（region=prod_gf_cn）与新游戏 UID 撞号：不能当成未定/原神的 SK
  stokenStore.saveBingStoken('80015', {
    '12345678': { stuid: '4444444', stoken: 'v2_sr', ltoken: 'l', mid: 'm', uid: '12345678', userId: '80015', is_sign: true, region: 'prod_gf_cn', region_name: '星穹列车' }
  })
  const oldW = new QrUser({ user_id: '80015', uid: '12345678', game: 'wd' }).getStoken('80015')
  const oldGs = new QrUser({ user_id: '80015', uid: '12345678', game: 'gs' }).getStoken('80015')
  const oldSr = new QrUser({ user_id: '80015', uid: '12345678', game: 'sr' }).getStoken('80015')
  check('旧星铁记录不会当成未定/原神的同 UID 记录', Object.keys(oldW).length === 0 && Object.keys(oldGs).length === 0,
    JSON.stringify({ w: oldW.stuid, gs: oldGs.stuid }))
  check('旧星铁记录按 region 识别后仍能匹配星铁', oldSr.stuid === '4444444', String(oldSr.stuid))

  // 旧版无 game 字段的原神记录仍能按 region 匹配原神
  stokenStore.saveBingStoken('80016', {
    '21112222': { stuid: '6666666', stoken: 'v2_gs', ltoken: 'l', mid: 'm', uid: '21112222', userId: '80016', is_sign: true, region: 'cn_gf01', region_name: '天空岛' }
  })
  const oldGs2 = new QrUser({ user_id: '80016', uid: '21112222', game: 'gs' }).getStoken('80016')
  check('旧原神记录按 region 识别后仍能匹配原神', oldGs2.stuid === '6666666', String(oldGs2.stuid))

  console.log('=== 区服缓存缺失时回源角色列表 ===')
  const { signUser } = await importMod('modules/signin/runner.js')
  const originalSet = redis.set
  rolesByBiz = allRoles
  for (const key of store.strings.keys()) if (key.startsWith('Axiu-Plugin:game-region:')) store.strings.delete(key)
  calls.length = 0
  try {
    redis.set = async () => { throw new Error('read only') }
    const result = await signUser({ qq: QQ, config: { bbs: { enable: false }, pace: false } })
    check('区服缓存不可写时每账号只补拉一次，四个游戏均完成',
      calls.filter(c => c.url.includes('getUserGameRolesByCookie')).length === 1 &&
      ['bh3', 'bh2', 'wd', 'pet'].every(g => result.games[g]?.already > 0))
  } finally {
    redis.set = originalSet
  }
  const { ensureGameRegion } = await importMod('model/mys/gameRegion.js')
  store.strings.delete('Axiu-Plugin:game-region:bh3:12369950')
  rolesByBiz = { bh3_cn: [{ game_biz: 'bh3_cn', game_uid: '12369950', region: 'android01' }] }
  calls.length = 0
  const region = await ensureGameRegion({ game: 'bh3', uid: '12369950', ck: 'ltuid=9479121;' })
  check('无缓存时回源角色列表并写缓存',
    region === 'android01' && store.strings.get('Axiu-Plugin:game-region:bh3:12369950') === 'android01' &&
    calls.some(c => c.url.includes('getUserGameRolesByCookie')), region)
  calls.length = 0
  const again = await ensureGameRegion({ game: 'bh3', uid: '12369950', ck: 'ltuid=9479121;' })
  check('有缓存时不再发请求', again === 'android01' && calls.length === 0, String(calls.length))
}

console.log('=== 配置默认全开与锅巴开关 ===')
{
  const { getPluginConfig } = await importMod('components/config.js')
  const cfg = getPluginConfig()
  check('新游戏签到默认全开', ['bh3', 'bh2', 'wd', 'pet'].every(k => cfg.signin.games[k] === true), JSON.stringify(cfg.signin.games))
  const { getSchema } = await importMod('guoba/signin.js')
  const schema = getSchema()
  check('锅巴有四个新游戏开关',
    ['bh3', 'bh2', 'wd', 'pet'].every(k => schema.some(item => item.field === `signin.games.${k}`)))
}

finish()
