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
import { checker, importMod, installFrameworkStubs, tmpDir } from './_helper.mjs'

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
    return {
      ok: true,
      json: async () => ({ retcode: 0, data: { region: 'cn_gf01', list: [{ uid: '100000001' }] } })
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

  fetchMode = 'fail'
  const bad = await gacha.checkUrl({ authkey: 'abc', region: 'cn_gf01' })
  check('网络失败返回 boolean false', bad === false, String(bad))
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

finish()
