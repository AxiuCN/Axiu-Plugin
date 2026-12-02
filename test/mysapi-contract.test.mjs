/**
 * MysApi 契约（对齐 genshin model/mys/mysApi.js 的公开形状）
 *
 * compat 层与外部插件按这套形状调用，形状错了不报错、只会算错数据（例如把选项对象当游戏名，
 * 星铁/绝区零的 UID 请求会打到原神官服）。本套件守住：
 * - 构造第三参是选项对象（game / device / log），不是游戏名字符串
 * - `getHeaders(query, body)` 两参签名（noheader 类型单独传第三参）
 * - `generateSeed` 存在且返回 hex 串
 * - 区服判定覆盖原神 / 星铁 / 绝区零
 * - gs / sr / zzz 的关键端点都能出地址（apiTool 全表）
 * - CK 刷新钩子只拦 10001 + login，其余响应原样返回
 */
import md5 from 'md5'
import { importMod, installFrameworkStubs, checker } from './_helper.mjs'

installFrameworkStubs()
const { default: MysApi } = await importMod('model/mys/mysApi.js')
const { tryRefreshCk } = await importMod('model/mys/ckRefresh.js')
const { check, finish } = checker()

const COOKIE = 'ltuid=90000001;account_id=90000001;cookie_token=x;'

console.log('=== 构造形状 ===')
{
  const api = new MysApi('100000001', COOKIE, { game: 'gs', log: false })
  check('第三参是选项对象：game 生效', api.game === 'gs' && api.server === 'cn_gf01', `${api.game} / ${api.server}`)
  check('option.log 生效', api.option.log === false)
  const sr = new MysApi('200000001', COOKIE, { game: 'sr', log: false })
  check('星铁区服按 sr 判定', sr.server === 'prod_gf_cn', sr.server)
  const dev = new MysApi('100000001', COOKIE, { game: 'gs', device: 'DEV-XYZ' })
  check('option.device 覆盖设备标识', dev.device === 'DEV-XYZ', dev.device)
}

console.log('=== 签名与随机串 ===')
{
  const api = new MysApi('100000001', COOKIE, { game: 'gs', log: false })
  const headers = api.getHeaders('role_id=100000001&server=cn_gf01', '')
  check('getHeaders(query, body) 给出三段式 DS', typeof headers.DS === 'string' && headers.DS.split(',').length === 3, headers.DS)
  check('请求头带 Cookie', headers.Cookie === COOKIE)
  check('noheader 类型不返回请求头', Object.keys(api.getHeaders('', '', 'noheader')).length === 0)
  const seed = api.generateSeed(16)
  check('generateSeed 返回 16 位 hex', seed.length === 16 && /^[0-9a-f]+$/.test(seed), seed)
  check('randomString 仍可用', api.randomString(6).length === 6)
}

console.log('=== 区服判定 ===')
{
  const cases = [
    ['100000001', 'gs', 'cn_gf01'],
    ['500000001', 'gs', 'cn_qd01'],
    ['800000001', 'gs', 'os_asia'],
    ['200000001', 'sr', 'prod_gf_cn'],
    ['500000001', 'sr', 'prod_qd_cn'],
    ['1000000001', 'zzz', 'prod_gf_us'],
    ['100000001', 'zzz', 'prod_gf_cn']
  ]
  for (const [uid, game, server] of cases) {
    const api = new MysApi(uid, COOKIE, { game, log: false })
    check(`${game} ${uid} → ${server}`, api.server === server, api.server)
  }
}

console.log('=== 端点覆盖（apiTool 全表） ===')
{
  const gs = new MysApi('100000001', COOKIE, { game: 'gs', log: false })
  const gsTypes = ['spiralAbyss', 'role_combat', 'hard_challenge', 'hard_challenge_popularity', 'dailyNote', 'character', 'detail', 'index']
  const missing = gsTypes.filter(type => {
    const url = gs.getUrl(type, { avatar_id: '10000021' })
    return !url || !url.url
  })
  check('原神端点齐全', missing.length === 0, missing.join(','))

  const abyss = gs.getUrl('spiralAbyss', { schedule_type: 2 })
  check('深渊地址带 schedule_type', abyss.url.includes('/genshin/api/spiralAbyss') && abyss.url.includes('schedule_type=2'), abyss.url)
  const [ts, rnd, digest] = abyss.headers.DS.split(',')
  const query = abyss.url.split('?')[1]
  const expect = md5(`salt=xV8v4Qu54lUKrEYFZkJhB8cuOh9Asafs&t=${ts}&r=${rnd}&b=&q=${query}`)
  check('DS 用完整 query 参与签名', digest === expect)

  const sr = new MysApi('200000001', COOKIE, { game: 'sr', log: false })
  check('星铁每日便笺', !!sr.getUrl('dailyNote')?.url)
  check('星铁 UserGame（一个 CK 多角色）', !!sr.getUrl('UserGame')?.url)

  const zzz = new MysApi('1000000001', COOKIE, { game: 'zzz', log: false })
  check('绝区零每日便笺', !!zzz.getUrl('dailyNote')?.url)

  check('过码端点仍可用', !!gs.getUrl('createVerification')?.url)
  const fp = gs.getUrl('getFp', { deviceId: 'DEV-1' })
  check('设备指纹端点带 body', !!fp?.body && fp.body.includes('seed_id'), fp?.body?.slice(0, 40))

  // deviceId 必须原样交给 apiTool（第三方子类直接用它拼请求，改大小写会改变设备标识）
  {
    const api = new MysApi('100000001', COOKIE, { log: false })
    api._device = 'AbC-123'
    const captured = {}
    api.apiTool = { getUrlMap: (data) => { captured.deviceId = data.deviceId; return {} } }
    api.getUrl('dailyNote')
    check('deviceId 原样传入 apiTool（不转大写）', captured.deviceId === 'AbC-123', String(captured.deviceId))
  }
}

console.log('=== CK 刷新钩子 ===')
{
  const ok = { retcode: 0, message: 'OK' }
  const same = await tryRefreshCk({ cookie: COOKIE }, 'spiralAbyss', {}, false, ok)
  check('正常响应原样返回', same === ok)

  const captcha = { retcode: 1034, message: '验证码' }
  const kept = await tryRefreshCk({ cookie: COOKIE }, 'spiralAbyss', {}, false, captcha)
  check('非 10001 不触发刷新', kept === captcha)

  const noLogin = { retcode: 10001, message: '请求失败' }
  const untouched = await tryRefreshCk({ cookie: COOKIE }, 'spiralAbyss', {}, false, noLogin)
  check('10001 但非登录失效不触发刷新', untouched === noLogin)

  const flag = { retcode: 10001, message: '请登录后重试' }
  const refreshing = { cookie: COOKIE, _ckRefreshing: true }
  const skipped = await tryRefreshCk(refreshing, 'spiralAbyss', {}, false, flag)
  check('已刷新过一次不再递归', skipped === flag)
}

finish()
