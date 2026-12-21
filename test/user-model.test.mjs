/**
 * 用户模型（model/db + model/mys）—— 与 genshin 共用框架库的契约
 *
 * 覆盖：
 * - 三张表的列与 genshin 一致（共用同一份 data/db/data.db）
 * - 扫码绑定链路：MysUser.setCkData → reqMysUid → NoteUser.addMysUser → 查询池
 * - 归属校验：同一个 CK 不会被挂到第二个 QQ
 * - UID 映射形状（getUidMapList / getUidData）与当日缓存键
 *
 * 库文件走 AXIU_DB_STORAGE 指向临时目录，不碰仓库里的真实库。
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { importMod, installFrameworkStubs, checker, mod, tmpFile } from './_helper.mjs'

const dbFile = tmpFile('user-model.db')
fs.rmSync(dbFile, { force: true })
process.env.AXIU_DB_STORAGE = dbFile

// fetch 桩必须在 import 模型之前：框架的 node-fetch 是 `export default global.fetch` 的薄封装
const fetchCalls = []
let fetchMode = 'ok'
globalThis.fetch = async url => {
  fetchCalls.push(String(url))
  if (fetchMode === 'expired') {
    return { ok: true, json: async () => ({ retcode: -100, message: '登录失效，请重新登录' }) }
  }
  return {
    ok: true,
    json: async () => ({
      retcode: 0,
      data: {
        list: [
          { game_biz: 'hk4e_cn', game_uid: '100000002' },
          { game_biz: 'hkrpg_cn', game_uid: '200000001' },
          { game_biz: 'nap_cn', game_uid: '300000001' }
        ]
      }
    })
  }
}

const store = installFrameworkStubs()
const { check, finish } = checker()

const { sequelize, ready, UserDB, MysUserDB } = await importMod('model/db/index.js')
check('import 阶段不建库（无 import 期 IO）', !fs.existsSync(dbFile))
await ready()
check('ready() 后建库并建表', fs.existsSync(dbFile))

const { default: NoteUser } = await importMod('model/mys/NoteUser.js')
const { default: MysUser } = await importMod('model/mys/MysUser.js')
const { default: DailyCache } = await importMod('model/mys/DailyCache.js')

console.log('=== 原版 genshin 缺少可选依赖 ===')
{
  const own = tmpFile('missing-miao/Axiu-Plugin/model/mys')
  const legacy = tmpFile('missing-miao/genshin/model/mys')
  fs.mkdirSync(own, { recursive: true })
  fs.mkdirSync(legacy, { recursive: true })
  for (const file of ['BaseModel.js', 'MysUtil.js']) {
    fs.copyFileSync(mod(`model/mys/${file}`), path.join(own, file))
  }
  // MysUtil 的游戏表来自 components/games.js，临时目录也要带上
  const comp = tmpFile('missing-miao/Axiu-Plugin/components')
  fs.mkdirSync(comp, { recursive: true })
  fs.copyFileSync(mod('components/games.js'), path.join(comp, 'games.js'))
  fs.writeFileSync(path.join(legacy, 'BaseModel.js'), "import '#miao'")
  const { default: BaseModel, invalidateGenshin } = await import(pathToFileURL(path.join(own, 'BaseModel.js')).href)
  invalidateGenshin('user', '10001')
  check('原版无法加载时 Axiu 仍可用', new BaseModel().gameKey('sr') === 'sr')
}

console.log('=== 表结构与框架库一致 ===')
{
  const columnsOf = async table => {
    const [rows] = await sequelize.query(`PRAGMA table_info(${table})`)
    return rows.map(row => row.name)
  }
  const users = await columnsOf('Users')
  check(
    'Users 列与 genshin 一致',
    ['id', 'type', 'name', 'face', 'ltuids', 'games', 'data', 'createdAt', 'updatedAt'].every(n => users.includes(n)),
    users.join(',')
  )
  const mysUsers = await columnsOf('MysUsers')
  check(
    'MysUsers 列与 genshin 一致',
    ['ltuid', 'type', 'ck', 'device', 'uids', 'createdAt', 'updatedAt'].every(n => mysUsers.includes(n)),
    mysUsers.join(',')
  )
  const userGames = await columnsOf('UserGames')
  check(
    'UserGames 列与 genshin 一致',
    ['userId', 'game', 'uid', 'data', 'createdAt', 'updatedAt'].every(n => userGames.includes(n)),
    userGames.join(',')
  )
}

console.log('=== 用户与 CK 绑定 ===')
const user = await NoteUser.create('10001')
{
  check('未绑定 CK 时 hasCk 为 false', user.hasCk === false)
  check('用户行已落库（id=10001）', user.db.id === '10001')

  const mys = await MysUser.create('90000001')
  mys.setCkData({ ck: 'ltuid=90000001;cookie_token=x;account_id=90000001;' })
  mys.addUid('100000001', 'gs')
  await mys.save()
  await user.addMysUser(mys)

  check('绑定后主 UID 取到 CK 的 UID', user.getUid('gs') === '100000001', user.getUid('gs'))
  const { map, list } = user.getUidMapList('gs', 'all')
  check('getUidMapList 返回 {map,list}', map['100000001']?.type === 'ck' && list.length === 1)
  check('getUidData 形状为 ck + ltuid', user.getUidData('100000001', 'gs')?.ltuid === '90000001')
  check('getMysUser 取到绑定账号', user.getMysUser('gs')?.ltuid === '90000001')

  const row = await UserDB.find('10001')
  check('Users.ltuids 记录了账号', (row.ltuids || '').split(',').includes('90000001'), row.ltuids)
  check(
    'Users.games 归一为三游戏结构',
    ['gs', 'sr', 'zzz'].every(g => row.games[g] && typeof row.games[g].uid === 'string')
  )

  const mysRow = await MysUserDB.find('90000001')
  check('MysUsers 落库 ck', String(mysRow.ck).includes('cookie_token=x'))
  check('MysUsers 落库 uids', mysRow.uids.gs.includes('100000001'), JSON.stringify(mysRow.uids))
}

console.log('=== 归属校验（一个 CK 只能对应一个 QQ）===')
{
  const other = await NoteUser.create('10002')
  const sameCk = await MysUser.create('90000001')
  await other.addMysUser(sameCk)
  check('第二个用户没有挂上该 CK', other.hasCk === false)
  const otherRow = await UserDB.find('10002')
  check('第二个用户的 ltuids 仍为空', !otherRow.ltuids, otherRow.ltuids)
}

console.log('=== 归属查询失败：放行但要写明（fail-open 口径）===')
{
  // 口径（2026-12）：查不到归属就按「无归属」放行，不因为数据库抖动卡死正常绑定；
  // 代价是双绑可能漏拦，所以日志必须写明「已放行」
  const errors = []
  const origError = globalThis.logger.error
  globalThis.logger.error = (...a) => errors.push(a.join(' '))
  // 先把用户与账号建好再打桩：sequelize 的 findOne 内部会调 findAll，桩早了连建号都会炸
  // 用独立 QQ：10003 给 bindCk 用、10004 是「被拒」用例、10005/10006 是失败分支
  const third = await NoteUser.create('10007')
  const sameCk = await MysUser.create('90000001')
  const realFindAll = UserDB.findAll
  UserDB.findAll = async () => { throw new Error('SQLITE_BUSY') }
  await third.addMysUser(sameCk)
  UserDB.findAll = realFindAll
  globalThis.logger.error = origError
  check('查询失败时仍然挂载（不卡死正常绑定）', third.hasCk === true, String(third.hasCk))
  check('日志写明「已放行」而不是只报失败', errors.some(t => /归属查询失败/.test(t) && /放行/.test(t)), errors.join(' | '))
}

console.log('=== reqMysUid：一个 CK 多角色 ===')
const mys2 = await MysUser.create('90000002')
{
  mys2.setCkData({ ck: 'ltuid=90000002;cookie_token=y;account_id=90000002;' })
  const ret = await mys2.reqMysUid()
  check('接口成功', ret.status === 0, JSON.stringify(ret))
  check('请求打到 getUserGameRolesByCookie', fetchCalls.some(u => u.includes('getUserGameRolesByCookie')))
  check(
    '按 game_biz 写入三个游戏的 UID',
    mys2.uids.gs[0] === '100000002' && mys2.uids.sr[0] === '200000001' && mys2.uids.zzz[0] === '300000001',
    JSON.stringify(mys2.uids)
  )
  const row = await MysUserDB.find('90000002')
  check('uids 已落库', row.uids.sr.includes('200000001'), JSON.stringify(row.uids))
}

console.log('=== 查询池 ===')
{
  await mys2.initCache()
  const picked = await MysUser.getByQueryUid('200000001', 'sr', true)
  check('getByQueryUid 命中该账号（只取自身 CK）', picked?.ltuid === '90000002', picked?.ltuid)
  const otherGame = await MysUser.getByQueryUid('200000001', 'gs', true)
  check('不同游戏互不串池', otherGame === false, otherGame?.ltuid)

  const cache = DailyCache.create('100000002', 'gs')
  check('当日缓存键为 gs:mys-<MM-DD>', /^Yz:cache:gs:mys-\d{2}-\d{2}$/.test(cache.keyPre), cache.keyPre)
  const countKey = [...store.zsets.keys()].find(k => k.endsWith('query-detail-count'))
  check('查询池写了计数表', !!countKey, [...store.zsets.keys()].join(','))
  check('计数表记录了该账号', store.zsets.get(countKey)?.has('90000002'), JSON.stringify([...(store.zsets.get(countKey) || new Map())]))
}

console.log('=== 绑定链路（bindCk）===')
{
  const { bindCk } = await importMod('model/mys/ckBind.js')
  const COOKIE = 'ltuid=90000003;account_id=90000003;cookie_token=z;'
  const ev = { user_id: '10003' }
  const bound = await bindCk(ev, COOKIE)
  check('bindCk 写库并返回角色', bound.ltuid === '90000003' && bound.uids.gs[0] === '100000002', JSON.stringify(bound.uids))
  check('绑定后回写 e.user', ev.user?.qq === '10003')
  check('用户行记录了该账号', (await UserDB.find('10003')).ltuids === '90000003')

  const again = await bindCk(ev, COOKIE)
  check('同一 QQ 重复绑定不报错', again.ltuid === '90000003')

  let rejected
  try {
    await bindCk({ user_id: '10004' }, COOKIE)
  } catch (err) {
    rejected = err
  }
  check('其他 QQ 绑定同一 CK 被拒绝', /已绑定其他 QQ/.test(rejected?.message || ''), rejected?.message)
  check('被拒时未写入该用户', !(await UserDB.find('10004')).ltuids)

  fetchMode = 'expired'
  let expired
  try {
    await bindCk({ user_id: '10005' }, 'ltuid=90000005;account_id=90000005;cookie_token=w;')
  } catch (err) {
    expired = err
  }
  check('CK 失效时抛出可读原因', /失效/.test(expired?.message || ''), expired?.message)
  check('失效账号未落库', !(await MysUserDB.find('90000005')))
  check('失效时未写入用户', !(await UserDB.find('10005')).ltuids)
  fetchMode = 'ok'

  let badCookie
  try {
    await bindCk({ user_id: '10006' }, 'cookie_token=no-ltuid;')
  } catch (err) {
    badCookie = err
  }
  check('缺少 ltuid 时直接拒绝', /ltuid/.test(badCookie?.message || ''), badCookie?.message)
}

finish()
