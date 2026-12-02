/**
 * 兑换码（model/exchange.js + apps/exchange.js）
 *
 * 覆盖：
 * - 游戏判定（#兑换码 默认原神、星铁 / 崩三 / 绝区零前缀与 * 前缀）
 * - act_id：官方号动态提取、导航栏兜底、都取不到时返回空
 * - 过期时间：官方文案优先（含跨年）、直播结束日 + 各游戏兜底天数、code.to_get_time、都取不到给「未知」
 * - 兑换码列表：正常 / 未开播 / 接口 null / 网络失败 / template 坏 JSON / 空列表
 * - 兑换：国服拒绝（不发请求）、国际服成功、失败回官方文案
 * - 命令入口：正则、优先级、端到端回执、缺码提示
 *
 * 网络全部打桩，不联网。
 */
import { checker, importMod, installFrameworkStubs } from './_helper.mjs'

const { check, finish } = checker()
installFrameworkStubs()

/* ==================== 网络桩 ==================== */

// 注意：fetch 桩在 import 时就被 node-fetch shim 捕获，之后改 globalThis.fetch 不生效，
// 所以需要可变数据的地方一律改这里的变量
const ACTID_HIT = {
  data: {
    list: [
      { post: { post: { structured_content: '{"link":"https://example.com/other/"}', created_at: 1 } } },
      { post: { post: { structured_content: '{"link":"https://webstatic.mihoyo.com/bbs/event/live/index.html?act_id=e20260912live/"}' } } }
    ]
  }
}
const ACTID_EMPTY = { data: { list: [] } }
let actIdList = ACTID_HIT
const NAV_DATA = {
  retcode: 0,
  data: { navigator: [{ name: '前瞻特别节目', app_path: '/bbs/event/live/index.html?act_id=nav123abc' }] }
}
let indexData = {
  retcode: 0,
  data: {
    live: { title: '6.8前瞻直播', code_ver: 'abc123', remain: 0, start: '2026-09-12 19:00:00', end: '2026-09-12 21:16:10' },
    template: JSON.stringify({ codeTipText: '兑换码将于9月15日12:00过期' })
  }
}
let codeData = {
  retcode: 0,
  data: { code_list: [{ code: 'AAA111' }, { code: 'BBB222' }, { code: '' }] }
}
let cdkData = { retcode: 0, message: '', data: { msg: '兑换成功' } }
let failMode = ''

globalThis.fetch = async (url) => {
  const u = String(url)
  if (failMode === 'all') throw new Error('network down')
  if (u.includes('user_instant/list')) return { ok: true, json: async () => actIdList }
  if (u.includes('apihub/api/home/new')) return { ok: true, json: async () => NAV_DATA }
  if (u.includes('miyolive/index')) return { ok: true, json: async () => indexData }
  if (u.includes('miyolive/refreshCode')) return { ok: true, json: async () => codeData }
  if (u.includes('device-fp/api/getFp')) return { ok: true, json: async () => ({ retcode: 0, data: { device_fp: 'test-fp' } }) }
  if (u.includes('apicdkey')) return { ok: true, json: async () => cdkData }
  return { ok: false, status: 404, statusText: 'Not Found', json: async () => ({}) }
}

const {
  EXCHANGE_GAMES, resolveGame, isCnRegion, findActId, findNavActId, discoverActId,
  parseDate, getExpireYear, getExpireTime, buildLiveCodes, useExchangeCode
} = await importMod('model/exchange.js')

/* ==================== 【1】游戏判定 ==================== */

console.log('【1】游戏判定')
{
  check('#兑换码 默认原神', resolveGame({ msg: '#兑换码' }) === 'gs')
  check('#前瞻兑换码 仍是原神', resolveGame({ msg: '#前瞻兑换码' }) === 'gs')
  check('#星铁兑换码', resolveGame({ msg: '#星铁兑换码' }) === 'sr')
  check('*兑换码（isSr）', resolveGame({ msg: '#星铁兑换码', isSr: true }) === 'sr')
  check('#崩三兑换码', resolveGame({ msg: '#崩三兑换码' }) === 'bh3')
  check('#崩坏3兑换码', resolveGame({ msg: '#崩坏3兑换码' }) === 'bh3')
  check('#绝区零兑换码', resolveGame({ msg: '#绝区零兑换码' }) === 'zzz')
  check('四款游戏都有官方号与兜底规则',
    Object.keys(EXCHANGE_GAMES).length === 4 && Object.values(EXCHANGE_GAMES).every(g => g.uid && g.gid && g.fallback),
    JSON.stringify(Object.keys(EXCHANGE_GAMES)))
}

/* ==================== 【2】act_id ==================== */

console.log('\n【2】act_id 提取')
{
  check('官方号动态里提取', findActId(ACTID_HIT) === 'e20260912live', findActId(ACTID_HIT))
  check('只有无关动态时返回空', findActId({ data: { list: [{ post: { post: { structured_content: '{"link":"https://x/"}' } } }] } }) === '')
  check('无数据返回空', findActId(null) === '' && findActId({}) === '')
  check('导航栏兜底', findNavActId(NAV_DATA) === 'nav123abc', findNavActId(NAV_DATA))
  check('导航栏没有前瞻入口返回空', findNavActId({ data: { navigator: [{ name: '角色', app_path: '/x' }] } }) === '')

  const hit = await discoverActId('gs')
  check('主路径命中时不标记 nav', hit.actId === 'e20260912live' && hit.fromNav === false, JSON.stringify(hit))
}
{
  const backup = await discoverActId('sr')
  // sr 的官方号 uid 不同，但桩返回同样的动态 → 仍命中主路径
  check('星铁走同一套提取逻辑', backup.actId === 'e20260912live', JSON.stringify(backup))
}
{
  actIdList = ACTID_EMPTY
  const fallback = await discoverActId('gs')
  check('主路径失败时退回导航栏', fallback.actId === 'nav123abc' && fallback.fromNav === true, JSON.stringify(fallback))
  actIdList = ACTID_HIT
}

/* ==================== 【3】过期时间 ==================== */

console.log('\n【3】过期时间')
{
  const live = { end: '2026-09-12 21:16:10', start: '2026-09-12 19:00:00' }
  check('官方文案优先', getExpireTime({ template: { codeTipText: '兑换码将于9月15日12:00过期' }, live, game: 'gs' }) === '2026-09-15 12:00:00',
    getExpireTime({ template: { codeTipText: '兑换码将于9月15日12:00过期' }, live, game: 'gs' }))
  check('文案里的全角冒号也能解析', /2026-09-15 12:00:00/.test(getExpireTime({ template: { codeTipText: '将于9月15日12：00过期' }, live })))
  check('文案与兜底不一致时以文案为准',
    getExpireTime({ template: { codeTipText: '兑换码将于9月20日20:00过期' }, live, game: 'gs' }) === '2026-09-20 20:00:00',
    getExpireTime({ template: { codeTipText: '兑换码将于9月20日20:00过期' }, live, game: 'gs' }))
  check('跨年保护：12 月直播写 1 月 → 次年', getExpireTime({
    template: { codeTipText: '兑换码将于1月5日12:00过期' },
    live: { end: '2026-12-20 21:00:00' },
    game: 'gs'
  }) === '2027-01-05 12:00:00', getExpireTime({
    template: { codeTipText: '兑换码将于1月5日12:00过期' },
    live: { end: '2026-12-20 21:00:00' },
    game: 'gs'
  }))
  check('原神兜底：直播结束 + 3 天 12:00', getExpireTime({ live, game: 'gs' }) === '2026-09-15 12:00:00',
    getExpireTime({ live, game: 'gs' }))
  check('星铁兜底：直播结束 + 1 天 23:59:59', getExpireTime({ live, game: 'sr' }) === '2026-09-13 23:59:59',
    getExpireTime({ live, game: 'sr' }))
  check('没有直播时间时用 code.to_get_time', getExpireTime({
    live: {},
    game: 'gs',
    code: { data: { code_list: [{ to_get_time: '2026-10-01 10:00:00' }] } }
  }) === '2026-10-04 12:00:00', getExpireTime({ live: {}, game: 'gs', code: { data: { code_list: [{ to_get_time: '2026-10-01 10:00:00' }] } } }))
  check('全都取不到给「未知」', getExpireTime({ live: {}, code: {}, game: 'gs' }) === '未知')
  check('文案解析失败会走兜底而不是报错', getExpireTime({ template: { codeTipText: '请尽快兑换' }, live, game: 'gs' }) === '2026-09-15 12:00:00')
}
{
  check('parseDate 解析日期字符串', parseDate('2026-09-12 21:16:10') instanceof Date && parseDate('2026-09-12 21:16:10').getFullYear() === 2026)
  check('parseDate 解析秒级时间戳', parseDate('1757682970') instanceof Date && parseDate('1757682970').getTime() === 1757682970000)
  check('parseDate 非法值返回 null', parseDate('不是日期') === null && parseDate('') === null && parseDate(null) === null)
  check('getExpireYear 同一年内不变', getExpireYear(12, 31, { end: '2026-12-20 21:00:00' }) === 2026)
}

/* ==================== 【4】兑换码列表 ==================== */

console.log('\n【4】兑换码列表')
{
  const res = await buildLiveCodes({ game: 'gs', actId: 'e20260912live', now: 1757682970 })
  check('正常返回标题与码', res.ok === true && res.title === '6.8前瞻直播' && res.codes.join(',') === 'AAA111,BBB222',
    JSON.stringify(res))
  check('空码被过滤', res.codes.length === 2, JSON.stringify(res.codes))
  check('过期时间用官方文案', res.expire === '2026-09-15 12:00:00', res.expire)
}
{
  const raw = indexData
  indexData = { retcode: 0, data: { live: { title: '6.9前瞻直播', remain: 1 }, template: '{}' } }
  const res = await buildLiveCodes({ game: 'gs', actId: 'x' })
  check('未开播时提示暂无', res.ok === false && res.empty === true && res.reason === '暂无6.9前瞻直播兑换码', JSON.stringify(res))
  indexData = raw
}
{
  const raw = indexData
  indexData = { retcode: -1, data: null, message: '活动不存在' }
  const res = await buildLiveCodes({ game: 'gs', actId: 'x' })
  check('接口 data 为 null 时回官方文案', res.ok === false && res.reason === '活动不存在', JSON.stringify(res))
  indexData = raw
}
{
  const raw = indexData
  indexData = { retcode: 0, data: { live: { title: '6.8前瞻直播', remain: 0 }, template: '{坏JSON' } }
  const res = await buildLiveCodes({ game: 'gs', actId: 'x' })
  check('template 坏 JSON 不影响取码（走兜底时间）', res.ok === true && res.codes.length === 2, JSON.stringify(res).slice(0, 120))
  indexData = raw
}
{
  const raw = codeData
  codeData = { retcode: 0, data: { code_list: [] } }
  const res = await buildLiveCodes({ game: 'gs', actId: 'x' })
  check('码列表为空时提示暂无', res.ok === false && res.empty === true, JSON.stringify(res))
  codeData = raw
}
{
  failMode = 'all'
  const res = await buildLiveCodes({ game: 'gs', actId: 'x' })
  check('网络失败给出可读原因', res.ok === false && /接口请求失败/.test(res.reason), JSON.stringify(res))
  failMode = ''
}

/* ==================== 【5】兑换码使用 ==================== */

console.log('\n【5】兑换码使用（区服与返回）')
{
  check('国服区服判定', isCnRegion('gs', 'cn_gf01') && isCnRegion('sr', 'prod_gf_cn') && !isCnRegion('gs', 'os_usa'))
  const cn = await useExchangeCode({ uid: '100000001', game: 'gs', cookie: 'ltuid=1;', cdk: 'AAA111' })
  check('国服直接拒绝（不发请求）', cn.ok === false && /国际服/.test(cn.reason), JSON.stringify(cn))

  const ok = await useExchangeCode({ uid: '600000001', game: 'gs', cookie: 'ltuid=1;', cdk: 'AAA111' })
  check('国际服兑换成功回官方文案', ok.ok === true && ok.message === '兑换成功', JSON.stringify(ok))

  const raw = cdkData
  cdkData = { retcode: -2011, message: '兑换码已过期', data: null }
  const bad = await useExchangeCode({ uid: '600000001', game: 'gs', cookie: 'ltuid=1;', cdk: 'AAA111' })
  check('失败回官方文案', bad.ok === false && bad.reason === '兑换码已过期', JSON.stringify(bad))
  cdkData = raw
}

/* ==================== 【6】命令入口 ==================== */

console.log('\n【6】命令入口')
const { exchange: ExchangeApp } = await importMod('apps/exchange.js')
{
  const app = new ExchangeApp()
  const fncOf = (msg) => app.rule.find(r => new RegExp(r.reg).test(msg))?.fnc
  check('#兑换码', fncOf('#兑换码') === 'exchangeCodes')
  check('#前瞻兑换码', fncOf('#前瞻兑换码') === 'exchangeCodes')
  check('*兑换码（框架标准化为 #星铁兑换码）', fncOf('#星铁兑换码') === 'exchangeCodes')
  check('#崩三兑换码', fncOf('#崩三兑换码') === 'exchangeCodes')
  check('#绝区零兑换码', fncOf('#绝区零兑换码') === 'exchangeCodes')
  check('#兑换码使用 <码>', fncOf('#兑换码使用 ABCD1234') === 'useCode')
  check('#cdk-u <码>', fncOf('#cdk-u ABCD1234') === 'useCode')
  check('#星铁兑换码使用 <码>', fncOf('#星铁兑换码使用 ABCD1234') === 'useCode')
  check('#兑换码查询 不匹配', fncOf('#兑换码查询') === undefined)
  check('priority 早于 genshin exchange(1000)', app.priority < 1000, String(app.priority))
}
{
  const replies = []
  const e = { user_id: '40001', isGroup: false, msg: '#兑换码', isSr: false, reply: async m => replies.push(String(m)) }
  const app = new ExchangeApp()
  await app.exchangeCodes(e)
  const text = replies[0] || ''
  check('端到端回执含标题与过期时间', /6\.8前瞻直播/.test(text) && text.includes('过期时间：2026-09-15 12:00:00'), text)
  check('端到端回执含全部兑换码', text.includes('AAA111') && text.includes('BBB222'), text)
  check('端到端回执给兑换入口', text.includes('#兑换码使用'), text)
}
{
  const replies = []
  const e = { user_id: '40001', isGroup: false, msg: '#兑换码使用 ABCD1234', isSr: false, reply: async m => replies.push(String(m)) }
  const app = new ExchangeApp()
  await app.useCode(e)
  check('未绑定 UID 时提示扫码', replies[0] === '请「#扫码登录」', replies.join('|'))
}

finish()
