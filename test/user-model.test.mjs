/**
 * 用户模型（model/db + model/mys）—— 与 genshin 共用框架库的契约
 *
 * 覆盖：
 * - 三张表的列与 genshin 一致（共用同一份 data/db/data.db）
 * - 扫码绑定链路：MysUser.setCkData → reqMysUid → NoteUser.addMysUser → 查询池
 * - 同一账号支持多个独立绑定，单方解绑保留其他 QQ 的身份
 * - UID 映射形状（getUidMapList / getUidData）与当日缓存键
 *
 * 库文件走 AXIU_DB_STORAGE 指向临时目录，不碰仓库里的真实库。
 */
import fs from 'node:fs'
import { importMod, installFrameworkStubs, checker, tmpFile } from './_helper.mjs'

const dbFile = tmpFile('user-model.db')
fs.rmSync(dbFile, { force: true })
process.env.AXIU_DB_STORAGE = dbFile
process.env.AXIU_STOKEN_DIR = tmpFile('login-stoken')
const loginFile = tmpFile('login-stoken/10004.yaml')
fs.rmSync(loginFile, { force: true })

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

console.log('=== 多 QQ 分开解绑 ===')
{
  const other = await NoteUser.create('10002')
  const sameCk = await MysUser.create('90000001')
  await other.addMysUser(sameCk)
  check('第二个用户绑定成功', other.hasCk && (await UserDB.find('10002')).ltuids === '90000001')
  await other.delMysUser('90000001')
  check('解绑清除自己的默认角色', !other.hasCk && !other.getUid('gs') && !(await UserDB.find('10002')).ltuids)
  check('另一个用户的 CK 仍然可用', user.hasCk && !!(await MysUserDB.find('90000001'))?.ck)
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

  const { QrLoginApp } = await importMod('apps/qrLogin.js')
  const { CloudQrApp } = await importMod('apps/cloudQr.js')
  const qr = new QrLoginApp()
  const replies = []
  const second = { user_id: '10004', isPrivate: true, reply: async msg => replies.push(msg) }
  const group = { ...second, isPrivate: false, isGroup: true }
  await qr.qrCodeLogin(group)
  await new CloudQrApp().cloudQrLogin(group)
  check('群里只回复私聊指引，不发二维码', replies.length === 2 && replies.every(m => typeof m === 'string' && m.includes('私聊')))
  const login = { cookie: COOKIE, stoken: 'stuid=90000003;stoken=v2_test;ltoken=test;mid=test;' }
  check('第二个 QQ 扫码完成', await qr._bindSkCK(second, login) && replies.at(-1).includes('成功'))
  const stored = fs.readFileSync(loginFile, 'utf8')
  check('凭据仅归本次私聊人，三个游戏均可读', stored.includes('10004') && !stored.includes('10003') &&
    ['gs','sr','zzz'].every(g => stored.includes('game: ' + g)) && (await UserDB.find('10004')).ltuids === '90000003')
  const { default: store } = await importMod('model/stokenStore.js')
  const realSave = store.saveLogin
  store.saveLogin = () => { throw new Error('模拟写盘失败') }
  const failed = await qr._bindSkCK(second, {
    cookie: COOKIE.replaceAll('90000003', '90000004'),
    stoken: login.stoken.replace('90000003', '90000004')
  })
  store.saveLogin = realSave
  check('写盘失败时不回成功', failed === false && /失败/.test(replies.at(-1)))
  check('失败时保留旧凭据，不留新账号', fs.readFileSync(loginFile, 'utf8') === stored &&
    !(await MysUserDB.find('90000004')) && (await UserDB.find('10004')).ltuids === '90000003' &&
    !second.user.mysUsers['90000004'])
  fs.rmSync(loginFile)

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
