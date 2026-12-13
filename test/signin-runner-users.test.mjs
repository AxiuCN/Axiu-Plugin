/**
 * 批量签到的取数入口（modules/signin/runner.js 的 signAllUsers）
 *
 * 覆盖：
 * - 空用户表：返回空数组、**不产生 logger.error**（曾因 `{ default: UserDB }` 取到 undefined，
 *   定时签到永远「用户 0 人」，且只留一行 error 日志）
 *   注意「空表」与「读库失败」现在分得很开：读失败一律抛错，见 `signin-db-failure.test.mjs`
 * - 有 CK 的用户：从框架用户库读出来并进入编排（游戏全关、社区与云游戏关闭时不发请求）
 */
import fs from 'node:fs'
import path from 'node:path'
import { importMod, installFrameworkStubs, checker, tmpFile, pluginRoot } from './_helper.mjs'

const dbFile = tmpFile('signin-runner.db')
fs.rmSync(dbFile, { force: true })
process.env.AXIU_DB_STORAGE = dbFile

installFrameworkStubs()
const { check, finish } = checker()

/** 记录 error 级日志（默认桩是 noop，这里要断言「没有报错」） */
const errors = []
globalThis.logger.error = (...args) => errors.push(args.join(' '))
globalThis.fetch = async () => ({ ok: true, json: async () => ({ retcode: 0, data: {} }) })

const { signAllUsers } = await importMod('modules/signin/runner.js')
const { UserDB } = await importMod('model/db/index.js')
const { default: NoteUser } = await importMod('model/mys/NoteUser.js')
const { default: MysUser } = await importMod('model/mys/MysUser.js')

/** 关掉所有会发请求的链路 */
const quietConfig = {
  games: { gs: false, sr: false, zzz: false },
  bbs: { enable: false },
  cloud: { genshin: false },
  pace: false
}

console.log('=== 空用户表 ===')
{
  errors.length = 0
  let started = null
  const list = await signAllUsers({ config: quietConfig, delayMs: 0, onStart: async n => { started = n } })
  check('返回空数组而不是抛错', Array.isArray(list) && list.length === 0, JSON.stringify(list))
  check('开始通知拿到的参与人数为 0', started === 0, String(started))
  check('不产生 error 日志（UserDB 取到 undefined 时会打「读取用户表失败」）', errors.length === 0, errors.join(' | '))
}

console.log('=== 有 CK 的用户 ===')
{
  const COOKIE = 'ltuid=97000001;account_id=97000001;cookie_token=z;'
  const user = await NoteUser.create('30001')
  const mys = await MysUser.create('97000001')
  mys.setCkData({ ck: COOKIE })
  mys.addUid('100000001', 'gs')
  await mys.save()
  await user.addMysUser(mys)
  const stored = await NoteUser.create('30001')
  check('用户已落库并带 CK', stored.getMysUser('gs')?.ck === COOKIE, String(stored.getMysUser('gs')?.ck))
  check('Users 表里能按 qq 查到', (await UserDB.findAll({ where: { type: 'qq' } })).some(row => row.id === '30001'))

  errors.length = 0
  let started = null
  const list = await signAllUsers({ config: quietConfig, delayMs: 0, onStart: async n => { started = n } })
  check('开始通知拿到的参与人数正确', started === 1, String(started))
  check('批量签到读到该用户', list.length === 1 && list[0].qq === '30001', JSON.stringify(list.map(r => r.qq)))
  check('没有可取数的链路时不算失败', list[0] && Object.keys(list[0].games).length === 0, JSON.stringify(list[0]))
  check('读取用户表全程无错误', errors.length === 0, errors.join(' | '))
}

console.log('=== 账号级短路（sk 失效不再逐个 UID 空请求）===')
{
  const calls = []
  globalThis.fetch = async url => {
    const u = String(url)
    calls.push(u)
    return { ok: true, json: async () => ({ retcode: -100, message: '请登录后重试' }) }
  }

  const COOKIE = 'ltuid=97000002;account_id=97000002;cookie_token=z;'
  const user = await NoteUser.create('30002')
  const mys = await MysUser.create('97000002')
  mys.setCkData({ ck: COOKIE })
  mys.addUid('100000001', 'gs')
  mys.addUid('100000002', 'gs')
  await mys.save()
  await user.addMysUser(mys)

  const { signUser } = await importMod('modules/signin/runner.js')
  const result = await signUser({
    qq: '30002',
    config: { games: { gs: true, sr: false, zzz: false }, bbs: { enable: true }, cloud: { genshin: false }, pace: false }
  })

  const infoCalls = calls.filter(u => u.includes('/info'))
  const bbsCalls = calls.filter(u => u.includes('getUserMissionsState') || u.includes('signIn'))
  check('两个 UID 只发了一次签到请求（第二个被短路）', infoCalls.length === 1, String(infoCalls.length))
  check('两条 UID 都记为失败且需重扫码', result.games.gs.failed.length === 2 && result.games.gs.failed.every(f => f.needsRescan), JSON.stringify(result.games.gs.failed))
  check('失败文案不含接口原文', result.games.gs.failed.every(f => f.message === '登录已失效'), JSON.stringify(result.games.gs.failed.map(f => f.message)))
  check('社区同样短路（不发社区请求）', bbsCalls.length === 0 && result.bbs?.needsRescan === true, JSON.stringify({ bbsCalls: bbsCalls.length, bbs: result.bbs }))
}

console.log('=== 社区版块 gids 分割 ===')
{
  // 曾经把 \s 写成 s（[,，s]），空格/换行分隔的 gids 不会被拆开；
  // 现在 gids 都是数字所以没炸，但配置里写 "5 2" 就会静默变成一个非法版块
  const src = fs.readFileSync(path.join(pluginRoot, 'modules/signin/runner.js'), 'utf8')
  check('按逗号 / 中文逗号 / 空白分割', /split\(\/\[,，\\s\]\+\/\)/.test(src), '')
  check('没有把 \\s 写成 s 的旧写法', !/split\(\/\[,，s\]\+\/\)/.test(src), '')
}

console.log('=== 云原神参与条件：该账号要有原神 CK ===')
{
  const stokenDir = path.dirname(tmpFile('signin-runner-stoken/x.yaml'))
  fs.rmSync(stokenDir, { recursive: true, force: true })
  fs.mkdirSync(stokenDir, { recursive: true })
  process.env.AXIU_STOKEN_DIR = stokenDir + '/'
  process.env.AXIU_CLOUD_DIR = stokenDir + '/cloud/'
  const writeStoken = (qq, stuid, uid) => fs.writeFileSync(stokenDir + '/' + qq + '.yaml',
    JSON.stringify({ [uid]: { stuid, stoken: 'v2_fixture', mid: 'MID', uid } }), 'utf8')

  const cloudCalls = []
  globalThis.fetch = async (url, options = {}) => {
    const u = String(url)
    cloudCalls.push(u)
    const payload = u.includes('createQRLogin') ? { retcode: 0, data: { ticket: 'TK' } }
      : u.includes('queryQRLoginStatus') ? { retcode: 0, data: { status: 'Confirmed' } }
      : u.includes('webLogin') ? { retcode: 0, data: { open_id: '97000004', combo_token: 'v2_ct' } }
      : u.includes('wallet/get') ? { retcode: 0, data: { free_time: { free_time: 100, send_freetime: 15 }, coin: { coin_num: 0 } } }
      : { retcode: 0, data: { list: [] } }
    const setCookie = u.includes('queryQRLoginStatus')
      ? ['account_id_v2=97000004; Path=/', 'ltoken_v2=v2_l; Path=/'] : []
    return { ok: true, status: 200, text: async () => JSON.stringify(payload), headers: { getSetCookie: () => setCookie } }
  }

  const { signUser } = await importMod('modules/signin/runner.js')
  const cloudOnly = { games: { gs: false, sr: false, zzz: false }, bbs: { enable: false }, cloud: { genshin: true }, pace: false }

  // 只有星铁 CK：不该碰云原神（没有原神的人不需要云原神时长）
  const srUser = await NoteUser.create('30003')
  const srMys = await MysUser.create('97000003')
  srMys.setCkData({ ck: 'ltuid=97000003;account_id=97000003;cookie_token=z;' })
  srMys.addUid('100000003', 'sr')
  await srMys.save()
  await srUser.addMysUser(srMys)
  writeStoken('30003', '97000003', '100000003')
  cloudCalls.length = 0
  const noGs = await signUser({ qq: '30003', config: cloudOnly })
  check('没有原神 CK → 云原神不参与（cloud 为 null）', noGs.cloud === null, JSON.stringify(noGs.cloud))
  check('一个云游戏请求都不发', cloudCalls.length === 0, cloudCalls.join(' | '))

  // 有原神 CK + 有效 sk：自动绑定云凭据并完成签到
  const gsUser = await NoteUser.create('30004')
  const gsMys = await MysUser.create('97000004')
  gsMys.setCkData({ ck: 'ltuid=97000004;account_id=97000004;cookie_token=z;' })
  gsMys.addUid('100000004', 'gs')
  await gsMys.save()
  await gsUser.addMysUser(gsMys)
  writeStoken('30004', '97000004', '100000004')
  cloudCalls.length = 0
  const withGs = await signUser({ qq: '30004', config: cloudOnly })
  check('有原神 CK → 云原神参与并成功', withGs.cloud?.genshin?.status === 'ok', JSON.stringify(withGs.cloud))
  check('走了 stoken 自扫描（建码 + 换票）',
    cloudCalls.some(u => u.includes('createQRLogin')) && cloudCalls.some(u => u.includes('webLogin')),
    cloudCalls.map(u => u.split('/').pop()).join(','))
  const cacheFile = path.join(process.env.AXIU_CLOUD_DIR, '30004.yaml')
  check('信封写入缓存供下次复用', fs.existsSync(cacheFile) && fs.readFileSync(cacheFile, 'utf8').includes('tokens:'), String(cacheFile))
}

finish()