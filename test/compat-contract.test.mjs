/**
 * compat 契约（Axiu `compat/` ↔ genshin `model/` 的对外形状）
 *
 * 覆盖：
 * - 转发同一性：NoteUser / MysUser / DailyCache / MysApi 必须与 Axiu 自有类是**同一个类**
 * - 方法表：契约 P0/P1 列出的方法都在（缺一个第三方就会 `undefined is not a function`）
 * - base / User / GachaLog / MysInfo / GsCfg 的构造与关键行为
 * - 渲染层按契约降级：renderImg / screenData 明确抛错，不返回 undefined
 * - GachaLog.checkUrl 返回 boolean（genshin 语义），不是自有 store 的 {ok, reason}
 *
 * 不联网（fetch 打桩）、不碰真实 data/（AXIU_DB_STORAGE / AXIU_GACHA_DIR 指向临时目录）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { appRoot, checker, importMod, installFrameworkStubs, tmpDir } from './_helper.mjs'

const { check, finish } = checker()
installFrameworkStubs()

const dataRoot = path.join(tmpDir, 'compat')
fs.rmSync(dataRoot, { recursive: true, force: true })
process.env.AXIU_GACHA_DIR = path.join(dataRoot, 'gacha')
process.env.AXIU_DB_STORAGE = path.join(dataRoot, 'compat.db')
process.env.AXIU_STOKEN_DIR = path.join(dataRoot, 'stoken')

/* ==================== 网络桩 ==================== */

let fetchMode = 'ok'
globalThis.fetch = async (url) => {
  const u = String(url)
  if (fetchMode === 'fail') throw new Error('network down')
  if (u.includes('getGachaLog')) {
    const list = new URL(u).searchParams.get('page') === '1' ? [{ uid: '100000001', id: '1' }] : []
    return {
      ok: true,
      json: async () => ({ retcode: 0, data: { region: 'cn_gf01', list } })
    }
  }
  return { ok: true, json: async () => ({ retcode: 0, data: {} }) }
}

/* ==================== 【1】转发同一性 ==================== */

console.log('【1】转发同一性（compat 与自有类必须是同一个类）')
const noteUser = (await importMod('compat/mys/NoteUser.js')).default
const mysUser = (await importMod('compat/mys/MysUser.js')).default
const dailyCache = (await importMod('compat/mys/DailyCache.js')).default
const mysApi = (await importMod('compat/mys/mysApi.js')).default
const ownNoteUser = (await importMod('model/mys/NoteUser.js')).default
const ownMysUser = (await importMod('model/mys/MysUser.js')).default
const ownDailyCache = (await importMod('model/mys/DailyCache.js')).default
const ownMysApi = (await importMod('model/mys/mysApi.js')).default

check('NoteUser 是同一个类', noteUser === ownNoteUser)
check('MysUser 是同一个类', mysUser === ownMysUser)
check('DailyCache 是同一个类', dailyCache === ownDailyCache)
check('MysApi 是同一个类', mysApi === ownMysApi)

/* ==================== 【2】方法表 ==================== */

console.log('\n【2】方法表（契约 P0/P1）')
{
  const proto = ownNoteUser.prototype
  const instanceMethods = [
    'initDB', 'save', 'getUidMapList', 'getUidData', 'hasUid', 'getCkUid', 'getCkUidList',
    'getUid', 'getUidList', 'getMysUser', 'getGameDs', 'addRegUid', 'delRegUid', 'autoRegUid',
    'setMainUid', 'addMysUser', 'delCk', 'delMysUser', 'eachMysUser', 'eachAllMysUser'
  ]
  const missing = instanceMethods.filter(m => typeof proto[m] !== 'function')
  check('NoteUser 实例方法齐全', missing.length === 0, missing.join(','))

  const statics = ['create', 'forEach', 'findOwnersByLtuid']
  const missingStatic = statics.filter(m => typeof ownNoteUser[m] !== 'function')
  check('NoteUser 静态方法齐全', missingStatic.length === 0, missingStatic.join(','))

  const getters = ['uid', 'ckUids', 'cks', 'hasCk']
  const missingGetter = getters.filter(g => {
    const d = Object.getOwnPropertyDescriptor(proto, g)
    return !d || typeof d.get !== 'function'
  })
  check('NoteUser getter 齐全（含废弃告警接口）', missingGetter.length === 0, missingGetter.join(','))

  const mysMethods = ['initDB', 'save', 'getCkInfo', 'getUidData', 'hasUid', 'getUid', 'getUids', 'setCkData', 'disable', 'del', 'delWithUser', 'initCache']
  const missMys = mysMethods.filter(m => typeof ownMysUser.prototype[m] !== 'function')
  check('MysUser 实例方法齐全', missMys.length === 0, missMys.join(','))

  const mysStatics = ['create', 'forEach', 'getByQueryUid', 'delDisable', 'clearCache']
  const missMysStatic = mysStatics.filter(m => typeof ownMysUser[m] !== 'function')
  check('MysUser 静态方法齐全', missMysStatic.length === 0, missMysStatic.join(','))

  const cacheStatics = ['create', 'clearOutdatedData']
  const missCache = cacheStatics.filter(m => typeof ownDailyCache[m] !== 'function')
  check('DailyCache 静态方法齐全', missCache.length === 0, missCache.join(','))
}

/* ==================== 【3】base / User ==================== */

console.log('\n【3】base / User')
const Base = (await importMod('compat/base.js')).default
const User = (await importMod('compat/user.js')).default
{
  const e = { user_id: '40001' }
  const b = new Base(e)
  check('base 记录事件与 model', b.e === e && b.userId === '40001' && b.model === 'genshin')
  check('base.prefix 与 genshin 同形', b.prefix === 'Yz:genshin:genshin:')
  check('renderImg 明确抛错（渲染层降级）', await b.renderImg().then(() => false).catch(err => /模板/.test(err.message)))
  check('screenData 明确抛错', (() => { try { void b.screenData; return false } catch (err) { return /模板/.test(err.message) } })())
}
{
  const e = { user_id: '40001' }
  const u = new User(e)
  check('User 继承 base 并记录事件', u.e === e && u.userId === '40001')
  check('User.model = bingCk（Redis 前缀据此拼接）', u.model === 'bingCk' && u.prefix === 'Yz:genshin:bingCk:')
  check('原神 uidKey', u.uidKey === 'Yz:genshin:mys:qq-uid:40001', u.uidKey)
  check('星铁 uidKey', new User({ user_id: '40002', isSr: true }).uidKey === 'Yz:srJson:mys:qq-uid:40002')
  const nu = await u.user()
  check('user() 返回 NoteUser', nu instanceof ownNoteUser && nu.qq === '40001')
  check('bing() 存在', typeof u.bing === 'function')
}

/* ==================== 【3b】User 账号维护（P2） ==================== */

console.log('\n【3b】User 账号维护（P2，文本回执）')
{
  const replies = []
  const e = { user_id: '40011', msg: '#uid', isSr: false, reply: async m => replies.push(String(m)) }
  const u = new User(e)

  await u.showUid()
  check('showUid 文本列出三个游戏', /原神/.test(replies.at(-1) || '') && /星穹铁道/.test(replies.at(-1) || ''), replies.at(-1))
  check('无绑定时显示暂无', /暂无/.test(replies.at(-1) || ''), replies.at(-1))

  replies.length = 0
  await u.delUid(1)
  check('delUid 序号不存在时提示', /序号/.test(replies.at(-1) || ''), replies.at(-1))
  replies.length = 0
  await u.toggleUid(1)
  check('toggleUid 序号不存在时提示', /序号/.test(replies.at(-1) || ''), replies.at(-1))
  replies.length = 0
  await u.myCk()
  check('myCk 未绑定时引导扫码', /#扫码登录/.test(replies.at(-1) || ''), replies.at(-1))
  replies.length = 0
  await u.checkCkStatus()
  check('checkCkStatus 未绑定时说明', /未绑定/.test(replies.at(-1) || ''), replies.at(-1))

  const delMsg = await u.delCk()
  check('delCk 无 CK 时返回文案', typeof delMsg === 'string' && /删除失败/.test(delMsg), delMsg)

  // bingUid：从消息取 UID 并登记，随后刷新列表
  replies.length = 0
  const e2 = { user_id: '40011', msg: '#绑定uid 100000001', isSr: false, reply: async m => replies.push(String(m)) }
  const u2 = new User(e2)
  await u2.bingUid()
  check('bingUid 登记消息里的 UID', (replies.at(-1) || '').includes('100000001'), replies.at(-1))
  replies.length = 0
  await u2.showUid()
  check('showUid 能看到已登记 UID', (replies.at(-1) || '').includes('100000001'), replies.at(-1))

  check('resetCk 不抛错', await u.resetCk().then(() => true).catch(() => false))
  check('历史迁移/管理方法为显式未提供', await u.loadOldDataV2() === false && await u.userAdmin() === false && await u.bindNoteUser() === false)
}

/* ==================== 【4】GachaLog ==================== */

console.log('\n【4】GachaLog（存储层）')
const GachaLog = (await importMod('compat/gachaLog.js')).default
{
  const gs = new GachaLog({ user_id: '40001' })
  check('原神路径与 genshin 一致', gs.path.replace(/\\/g, '/').endsWith('/gachaJson/40001/'), gs.path)
  check('authkey 缓存键与 genshin 一致', gs.urlKey === 'Yz:genshin:gachaLog:url:')
  check('uidKey 与 genshin 一致', gs.uidKey === 'Yz:genshin:mys:qq-uid:40001')

  gs.uid = '100000001'
  gs.type = 301
  const records = [{ id: '2', name: 'B' }, { id: '1', name: 'A' }]
  gs.writeJson(records)
  check('写盘后可读回（新在前）', gs.readJson().list.map(r => r.id).join(',') === '2,1')
  check('readJson 返回 { list, ids }', Array.isArray(gs.readJson().list) && gs.readJson().ids.get('2') === '2')

  const merged = gs.mergeGachaData([{ id: '2', name: 'old' }], [{ id: '3', name: 'new' }, { id: '2', name: 'new2' }])
  check('mergeGachaData 按 id 去重且新在前', merged.map(r => r.id).join(',') === '3,2' && merged[1].name === 'new2',
    JSON.stringify(merged))
}
{
  const sr = new GachaLog({ user_id: '40002', isSr: true })
  check('星铁路径与 genshin 一致', sr.path.replace(/\\/g, '/').endsWith('/srJson/40002/'), sr.path)
}
{
  // getUid：没有记录时 false；有记录时取最近写入的 UID
  const empty = new GachaLog({ user_id: '40007' })
  check('无记录时 getUid 返回 false', await empty.getUid() === false)
  const g = new GachaLog({ user_id: '40008' })
  g.uid = '100000088'
  g.type = 301
  g.writeJson([{ id: '1' }])
  const found = new GachaLog({ user_id: '40008' })
  check('有记录时 getUid 取到 UID', await found.getUid() === '100000088', String(found.uid))
}
{
  const gacha = new GachaLog({ user_id: '40003' })
  const ok = await gacha.checkUrl({ authkey: 'abc' })
  check('checkUrl 返回 boolean true', ok === true, String(ok))
  check('checkUrl 成功时取到 uid', gacha.uid === '100000001', String(gacha.uid))
  const replies = []
  const link = new GachaLog({ user_id: '40003', msg: 'getGachaLog?authkey=abc&region=cn_gf01', reply: async m => replies.push(m) })
  link.pools = link.pools.slice(0, 1)
  check('有效链接更新卡池并保存记录', await link.logUrl() === true && link.readJson().ids.has('1'))
  check('进度和完成回执都有内容', replies.length === 2 && replies.every(Boolean))

  fetchMode = 'fail'
  const bad = await gacha.checkUrl({ authkey: 'abc', region: 'cn_gf01' })
  check('网络失败返回 boolean false', bad === false, String(bad))
  replies.length = 0
  check('链接失败时保留具体原因', await link.logUrl() === false && /获取数据错误/.test(replies[0]))
  fetchMode = 'ok'
}

/* ==================== 【5】MysInfo ==================== */

console.log('\n【5】MysInfo（P0 静态入口）')
const MysInfo = (await importMod('compat/mys/mysInfo.js')).default
{
  const statics = ['getUid', 'getSelfUid', 'init', 'get', 'checkUidBing', 'initCache', 'initPubCk', 'initUserCk']
  const miss = statics.filter(m => typeof MysInfo[m] !== 'function')
  check('静态方法齐全（含 P1 初始化入口）', miss.length === 0, miss.join(','))
  check('MysInfo.tips 静态字段', typeof MysInfo.tips === 'string' && MysInfo.tips.length > 0, String(MysInfo.tips))
  check('initCache 不抛错', await MysInfo.initCache().then(() => true).catch(() => false))
  check('initPubCk 空操作返回 0', await MysInfo.initPubCk() === 0)
  check('initUserCk 空操作返回 0', await MysInfo.initUserCk() === 0)
  check('构造保存事件与空 ckInfo',
    (() => {
      const info = new MysInfo({ user_id: '40001' })
      return info.e.user_id === '40001' && info.uid === '' && info.ckInfo.ck === ''
    })())
  check('checkAuth 认出 dailyNote', new MysInfo({}).checkAuth('dailyNote') === true)
  check('checkAuth 不认未知接口', new MysInfo({}).checkAuth('unknown_api') === false)

  const e = { user_id: '40009', msg: '#体力' }
  check('无绑定时 getUid 返回 false', await MysInfo.getUid(e) === false)
  check('无绑定时 init 返回 false', await MysInfo.init(e, 'dailyNote') === false)
  check('无绑定时 get 返回 false', await MysInfo.get(e, 'dailyNote') === false)
  check('checkUidBing 无账号时 false', await MysInfo.checkUidBing('100000001', 'gs') === false)
}

console.log('\n【5a】@ 别人时用目标账号的 CK（不能拿发送者的账号）')
{
  const { default: NoteUser } = await importMod('model/mys/NoteUser.js')
  const { default: MysUser } = await importMod('model/mys/MysUser.js')
  const seed = async (qq, ltuid, uid) => {
    const user = await NoteUser.create(qq)
    const mys = await MysUser.create(ltuid)
    mys.setCkData({ ck: `ltuid=${ltuid};account_id=${ltuid};cookie_token=z;` })
    mys.addUid(uid, 'gs')
    await mys.save()
    await user.addMysUser(mys)
  }
  await seed('40021', '9700021', '100000021')
  await seed('40022', '9700022', '100000022')
  await NoteUser.create('40023')

  const self = await MysInfo.getSelfUid({ user_id: '40021', msg: '#mys更新面板' })
  check('本人查询取自己的 UID', self === '100000021', String(self))
  const atOther = await MysInfo.getSelfUid({ user_id: '40021', at: '40022', msg: '#mys更新面板' })
  check('@ 别人时取目标账号的 UID', atOther === '100000022', String(atOther))
  const noMsg = await MysInfo.getSelfUid({ user_id: '40021' })
  check('没有消息文本时直接 false（后台调用不猜 UID）', noMsg === false, String(noMsg))
  const noCk = await MysInfo.getSelfUid({ user_id: '40021', at: '40023', msg: '#mys更新面板' })
  check('目标没绑 CK 时不回落到发送者', noCk === false, String(noCk))
}

/* ==================== 【5b】checkCode（验证码与错误码） ==================== */

console.log('\n【5b】checkCode（验证码 / 错误码 / 来源记录）')
{
  const replies = []
  const mkInfo = (handler) => {
    const e = { user_id: '40001', reply: async m => replies.push(String(m)) }
    if (handler) e.runtime = { handler }
    const info = new MysInfo(e)
    info.uid = '100000001'
    return info
  }

  const res0 = { retcode: 0, data: { list: [{ id: 1 }] } }
  const out0 = await mkInfo().checkCode(res0, 'character')
  check('retcode 0 原样返回', out0 === res0)
  check('character 把 data.list 映射成 avatars', Array.isArray(out0.data.avatars) && out0.data.avatars.length === 1)

  let called = null
  const handler = {
    has: key => key === 'mys.req.err',
    call: async (key, ev, args) => { called = args; return { retcode: 0, data: { ok: 1 } } }
  }
  const out = await mkInfo(handler).checkCode({ retcode: 1034, message: '验证码' }, 'dailyNote', { id: 'api' }, { a: 1 })
  check('验证码交给 mys.req.err', called?.type === 'dailyNote' && called?.mysApi?.id === 'api', JSON.stringify(called))
  check('过码成功后采用 handler 的返回', out.retcode === 0 && out.data.ok === 1, JSON.stringify(out))

  replies.length = 0
  await mkInfo().checkCode({ retcode: 1034 }, 'dailyNote')
  check('无 handler 时提示验证码', /验证码/.test(replies[0] || ''), replies.join('|'))

  replies.length = 0
  let delCalled = false
  const info3 = mkInfo()
  info3.ckUser = { addQueryUid: async () => {}, delCk: async () => { delCalled = true } }
  await info3.checkCode({ retcode: 10001, message: '登录失效' }, 'dailyNote')
  check('CK 失效提示扫码', /#扫码登录/.test(replies[0] || ''), replies.join('|'))
  check('CK 失效不删 CK（交给 ckRefresh）', delCalled === false)

  let queryUid = null
  const info4 = mkInfo()
  info4.ckUser = { addQueryUid: async uid => { queryUid = uid } }
  await info4.checkCode({ retcode: 0 }, 'dailyNote')
  check('成功时记录查询来源', queryUid === '100000001', String(queryUid))

  replies.length = 0
  await mkInfo().checkCode({ retcode: 10041 }, 'dailyNote', {}, {}, true)
  check('isTask 不回复用户', replies.length === 0, replies.join('|'))

  const out6 = await mkInfo().checkCode({ retcode: -5003 }, 'bbs_sign')
  check('签到 -5003 视为成功', out6.retcode === 0, String(out6.retcode))
}

/* ==================== 【5c】MysInfo.get 走 checkCode ==================== */

console.log('\n【5c】MysInfo.get 交给 checkCode')
{
  const replies = []
  const handler = {
    has: key => key === 'mys.req.err',
    call: async () => ({ retcode: 0, data: { passed: true } })
  }
  const e = { user_id: '40001', reply: async m => replies.push(String(m)), runtime: { handler } }

  const info = new MysInfo(e)
  info.uid = '100000001'
  info.ckInfo = { ck: 'ltuid=1;', uid: '100000001', qq: '40001', ltuid: '1', type: 'ck' }
  info.ckUser = { addQueryUid: async () => {} }

  const raw = mysApi.prototype.getData
  const initBackup = MysInfo.init
  MysInfo.init = async () => info
  mysApi.prototype.getData = async () => ({ retcode: 1034, message: '验证码' })

  const res = await MysInfo.get(e, 'dailyNote')
  check('get 把结果交给 checkCode（验证码被处理）', res?.retcode === 0 && res.data?.passed === true, JSON.stringify(res))

  mysApi.prototype.getData = async () => ({ retcode: 0, data: { ok: 1 } })
  const ok = await MysInfo.get(e, 'dailyNote')
  check('正常结果原样返回', ok?.retcode === 0 && ok.data.ok === 1, JSON.stringify(ok))

  const multi = await MysInfo.get(e, { dailyNote: {}, detail: {} })
  check('批量请求逐条 checkCode', Array.isArray(multi) && multi.length === 2 && multi.every(r => r.retcode === 0), JSON.stringify(multi))

  mysApi.prototype.getData = raw
  MysInfo.init = initBackup
  check('get 期间无需回复用户', replies.length === 0, replies.join('|'))
}

/* ==================== 【4b】GachaLog 统计与更新（P2） ==================== */

console.log('\n【4b】GachaLog 统计与更新（P2）')
{
  const mkRec = (id, rank, name, itemType, time) => ({ id: String(id), uid: '100000012', name, item_type: itemType, rank_type: String(rank), gacha_type: '301', time })
  const seed = new GachaLog({ user_id: '40012', msg: '#角色记录' })
  seed.uid = '100000012'
  seed.type = 301
  seed.writeJson([
    mkRec(4, 5, '胡桃', '角色', '2024-05-01 10:00:00'),
    mkRec(3, 3, '三星', '武器', '2024-04-01 10:00:00'),
    mkRec(2, 5, '莫娜', '角色', '2024-03-01 10:00:00'),
    mkRec(1, 4, '四星武器', '武器', '2024-02-01 10:00:00')
  ])

  const g = new GachaLog({ user_id: '40012', msg: '#角色记录' })
  g.uid = '100000012'
  const pool = g.getPool()
  check('getPool 从消息判定角色池', pool.type === 301 && pool.typeName === '角色', JSON.stringify(pool))
  check('getPool 判定武器池', new GachaLog({ user_id: '40012', msg: '#武器记录' }).getPool().type === 302)
  check('getPool 判定集录池', new GachaLog({ user_id: '40012', msg: '#集录记录' }).getPool().type === 500)
  check('getPool 星铁光锥池', new GachaLog({ user_id: '40012', isSr: true, msg: '#星铁光锥记录' }).getPool().type === 12)

  g.type = 301
  const stats = g.analyse()
  check('analyse 字段对齐 genshin', stats.allNum === 4 && stats.fiveNum === 2 && stats.fourNum === 1,
    JSON.stringify({ a: stats.allNum, f: stats.fiveNum, four: stats.fourNum }))
  check('analyse 的五星带 icon / abbrName / 间隔',
    typeof stats.fiveLog[0].icon === 'string' && !!stats.fiveLog[0].abbrName && stats.fiveLog[0].num === 2,
    JSON.stringify(stats.fiveLog.map(f => [f.name, f.num, f.abbrName])))
  check('analyse 带 type / game', stats.type === 301 && stats.game === 'gs', JSON.stringify({ t: stats.type, g: stats.game }))

  const data = await g.getLogData()
  check('getLogData 返回统计与池信息', data && data.type === 301 && data.typeName === '角色' && data.allNum === 4,
    JSON.stringify(data && { t: data.type, n: data.allNum }))

  // 没有缓存 authkey 时 updateLog 返回 false
  check('无 authkey 时 updateLog 返回 false', await g.updateLog() === false)

  const replies = []
  const ge = new GachaLog({ user_id: '40013', reply: async m => replies.push(String(m)) })
  await ge.setFetchFullLog(true)
  check('setFetchFullLog 写入标记并回执', await ge.isFetchFullLog() === true && /开启/.test(replies[0] || ''), replies.join('|'))
  await ge.setFetchFullLog(false)
  check('关闭后标记清除', await ge.isFetchFullLog() === false && /关闭/.test(replies[1] || ''), replies.join('|'))
}

/* ==================== 【5d】MysInfo 公共 CK（P2） ==================== */

console.log('\n【5d】MysInfo 公共 CK')
{
  const pub = await MysInfo.initPubCk()
  check('initPubCk 没配置时返回 0', pub === 0, String(pub))
  const users = await MysInfo.initUserCk()
  check('initUserCk 返回数字且不抛错', typeof users === 'number', String(users))
  const map = await MysInfo.getBingCkUid()
  check('getBingCkUid 返回 UID → CK 映射', map && typeof map === 'object' && !Array.isArray(map), JSON.stringify(map).slice(0, 60))
}

/* ==================== 【6】GsCfg ==================== */

console.log('\n【6】GsCfg')
const gsCfg = (await importMod('compat/gsCfg.js')).default
{
  const set = gsCfg.getConfig('mys', 'set')
  check('getConfig 返回合并对象', set && typeof set === 'object', JSON.stringify(set).slice(0, 80))
  check('compat 默认值：stokenPath 指向 Axiu', set.stokenPath === 'plugins/Axiu-Plugin/data/stoken/', set.stokenPath)
  check('compat 默认值：cookieDoc 存在', /^https?:/.test(set.cookieDoc || ''))
  check('同 app.name 命中缓存（同一对象）', gsCfg.getConfig('mys', 'set') === set)
  check('未知配置返回空对象', Object.keys(gsCfg.getConfig('nope', 'nope')).length === 0)
  check('getMsgUid 取消息内 UID', gsCfg.getMsgUid('#体力 100000001') === '100000001' && gsCfg.getMsgUid('无') === false)

  const role = gsCfg.getRole('#胡桃')
  check('getRole 同步返回（不是 Promise）', !(role instanceof Promise), String(role))
  check('getRole 命中角色', role && role.name === '胡桃' && String(role.roleId) === '10000046', JSON.stringify(role))
  check('getRole 未命中返回 false', gsCfg.getRole('#不存在的角色') === false)
  check('roleNameToID 同步返回', gsCfg.roleNameToID('胡桃') === 10000046, String(gsCfg.roleNameToID('胡桃')))
  check('roleIdToName 同步返回', gsCfg.roleIdToName(10000046) === '胡桃', String(gsCfg.roleIdToName(10000046)))

  const bing = await gsCfg.getBingCk('gs')
  check('getBingCk 返回 { ck, ckQQ, noteCk }',
    bing && typeof bing.ck === 'object' && typeof bing.ckQQ === 'object' && typeof bing.noteCk === 'object',
    JSON.stringify(Object.keys(bing || {})))

  // P1 / 废弃方法：第三方会按 genshin 语义调用，缺了就 TypeError
  check('getYaml 读默认值（不合并）', gsCfg.getYaml('mys', 'set', 'defSet').stokenPath === 'plugins/Axiu-Plugin/data/stoken/')
  check('getFilePath 指到兼容默认值', /compat[\\/]defSet[\\/]mys[\\/]set\.yaml$/.test(gsCfg.getFilePath('mys', 'set', 'defSet')),
    gsCfg.getFilePath('mys', 'set', 'defSet'))
  const gachaSet = gsCfg.getGachaSet()
  check('getGachaSet 返回合并后的对象', gachaSet && typeof gachaSet === 'object' && !Array.isArray(gachaSet), JSON.stringify(gachaSet).slice(0, 80))
  check('cpCfg 不抛错', gsCfg.cpCfg() === undefined)
  const deprecated = ['getBingCkSingle', 'saveBingCk', 'getAllAbbr', 'getWeaponDataByWeaponHash', 'getElementByRoleName',
    'getSkillDataByskillId', 'fightPropIdToName', 'getRoleTalentByTalentId', 'getAbbr']
  const missDep = deprecated.filter(m => typeof gsCfg[m] !== 'function')
  check('废弃方法仍在（返回空值而不是 TypeError）', missDep.length === 0, missDep.join(','))
  check('getBingCkSingle 返回空对象', JSON.stringify(gsCfg.getBingCkSingle()) === '{}')
}


/* ==================== 【7】miao 别名回调：优先级与不递归 ==================== */

{
  const { Meta } = await import(pathToFileURL(path.join(appRoot, 'plugins/miao-plugin/components/index.js')).href)
  let atlasAlias = null
  try {
    atlasAlias = await import(pathToFileURL(path.join(appRoot, 'plugins/Atlas-Plugin/modules/aliasApi.js')).href)
  } catch (err) {
    console.log('⏭ 跳过 Atlas 相关断言：Atlas 不可加载（' + (err?.message || err) + '）')
  }
  if (atlasAlias) {
    check('Atlas 别名契约是 v2（resolveCanonical 存在）', atlasAlias.ALIAS_API_VERSION >= 2 && typeof atlasAlias.resolveCanonical === 'function', String(atlasAlias.ALIAS_API_VERSION))
  }

  // **逐字复刻** miao AvatarCard 注册的回调（含 roleRet.name 不判空）——回调返回 false 就会 TypeError
  const fired = []
  Meta.addAliasFn('gs', 'char', (txt) => {
    fired.push(txt)
    const roleRet = gsCfg._getRole ? gsCfg._getRole(txt) : gsCfg.getRole(txt)
    if (roleRet.name) return roleRet.name
  })

  // ① 未命中的整串（带命令后缀）不得递归、不得抛错，且要放行给 miao 后续处理
  for (const input of ['#胡桃面板', '#阿罗夏面板']) {
    let err = null
    const started = Date.now()
    let ret
    try { ret = gsCfg.getRole(input) } catch (e) { err = e }
    const cost = Date.now() - started
    check(`${input} 不递归、不抛错（${cost}ms）`, !err && cost < 2000, err ? err.message : '')
    check(`${input} 放行（getRole 返回 false）`, ret === false, JSON.stringify(ret))
  }

  // ② 回调拿到的必须是对象：miao 直接读 .name
  const miss = gsCfg._getRole('不存在的角色ZZZ')
  check('未命中返回空对象而不是 false', miss && typeof miss === 'object' && miss.name === undefined, JSON.stringify(miss))
  check('miao 回调读 .name 不抛错', (() => { try { return gsCfg._getRole('不存在的角色ZZZ').name === undefined } catch { return false } })())

  // ③ Atlas 优先：已知别名走 Atlas 也能拿到规范名（Atlas 的 gi 表里 雷神 → 雷电将军）
  if (atlasAlias) {
    const byAtlas = gsCfg._charFromAtlas('雷神')
    check('Atlas 解析别名（雷神 → 雷电将军）', byAtlas && byAtlas.name === '雷电将军', JSON.stringify(byAtlas))
  }

  // ④ Atlas 缺失时的退化路径：只查 miao 自己的表
  const byMiao = gsCfg._charFromMiao('雷神')
  check('miao 纯表兜底（雷神 → 雷电将军）', byMiao && byMiao.name === '雷电将军', JSON.stringify(byMiao))

  // ⑤ Atlas 独有别名：找一条 miao 的表里没有、Atlas 能给出规范名的，证明「扩展」真的生效
  const miaoMeta = Meta.create('gs', 'char')
  const miaoKeys = new Set([...Object.keys(miaoMeta.data), ...Object.keys(miaoMeta.alias), ...Object.keys(miaoMeta.alias2 || {})])
  let atlasOnly = null
  for (const key of (atlasAlias ? atlasAlias.getAliasMap('gi').keys() : [])) {
    if (miaoKeys.has(key)) continue
    const hit = atlasAlias.resolveCanonical(key, 'gi', { type: 'character' })
    if (hit?.canonical && miaoKeys.has(String(hit.canonical).toLowerCase())) { atlasOnly = [key, hit.canonical]; break }
  }
  if (atlasOnly) {
    const got = gsCfg._getRole(atlasOnly[0])
    check(`Atlas 独有别名可用（${atlasOnly[0]} → ${atlasOnly[1]}）`, got && got.name === atlasOnly[1], JSON.stringify(got))
  } else if (atlasAlias) {
    console.log('⏭ 跳过：Atlas 的 gi 别名表里没有「miao 不认识、但规范名 miao 认识」的样例')
  }

  // ⑥ 正常路径不受影响
  check('getRole 仍能解析真实角色', (gsCfg.getRole('#胡桃') || {}).name === '胡桃', JSON.stringify(gsCfg.getRole('#胡桃')))
}
finish()
