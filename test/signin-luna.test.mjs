/**
 * 游戏签到（model/signin/gameSign.js）
 *
 * 覆盖 retcode 语义（0 / -5003 / 10001 / 1034 / 其它）、act_id 与 x-rpc-signgame 按游戏取值、
 * 「今日已签」不发签到请求。不联网：fetch 打桩。
 */
import { checker, importMod, installFrameworkStubs } from './_helper.mjs'

const { check, finish } = checker()
installFrameworkStubs()

/** 按 URL 分派的响应表：key 为匹配子串 */
let routes = {}
const calls = []
globalThis.fetch = async (url, options = {}) => {
  const u = String(url)
  calls.push({ url: u, options })
  const hit = Object.keys(routes).find(key => u.includes(key))
  const body = hit ? routes[hit] : { retcode: -404, message: 'no stub' }
  const payload = typeof body === 'function' ? body(u, options) : body
  return { ok: true, status: 200, text: async () => JSON.stringify(payload) }
}

const { signOne, buildHeaders, getInfo } = await importMod('model/signin/gameSign.js')

const base = { uid: '100000001', game: 'gs', region: 'cn_gf01', ck: 'ltuid=1;cookie_token=t' }

console.log('=== 请求头 ===')
{
  const h = buildHeaders(base.ck, 'gs')
  check('带 Cookie', h.Cookie === base.ck)
  check('带 DS', typeof h.DS === 'string' && h.DS.split(',').length === 3, h.DS)
  check('原神 x-rpc-signgame=hk4e', h['x-rpc-signgame'] === 'hk4e')
  check('星铁 x-rpc-signgame=hkrpg', buildHeaders(base.ck, 'sr')['x-rpc-signgame'] === 'hkrpg')
  check('绝区零 x-rpc-signgame=zzz', buildHeaders(base.ck, 'zzz')['x-rpc-signgame'] === 'zzz')
}

console.log('=== act_id 按游戏取值 ===')
{
  calls.length = 0
  routes = { 'luna/info': { retcode: 0, data: { is_sign: true, total_sign_day: 3 } } }
  await getInfo({ ...base, game: 'sr' })
  const url = calls[0]?.url || ''
  check('星铁用 e202304121516551', url.includes('act_id=e202304121516551'), url)
  check('带 uid 与 region', url.includes('uid=100000001') && url.includes('region=cn_gf01'), url)
}

console.log('=== 已签到：不再发签到请求 ===')
{
  calls.length = 0
  routes = { 'luna/info': { retcode: 0, data: { is_sign: true, total_sign_day: 3 } } }
  const r = await signOne(base)
  check('状态为 already', r.status === 'already', JSON.stringify(r))
  check('没有 POST luna/sign', !calls.some(c => c.url.includes('luna/sign')), calls.map(c => c.url).join(' '))
}

console.log('=== 未签到 → 签到成功 ===')
{
  calls.length = 0
  routes = {
    'luna/info': { retcode: 0, data: { is_sign: false, total_sign_day: 2 } },
    'luna/home': { retcode: 0, data: { award_list: [{ icon: 'a', cnt: 1 }, { icon: 'b', cnt: 2 }, { icon: 'c', cnt: 3 }] } },
    'luna/sign': { retcode: 0, message: 'OK' }
  }
  const r = await signOne(base)
  check('状态为 signed', r.status === 'signed', JSON.stringify(r))
  check('累计天数 +1', r.day === 3, String(r.day))
  check('奖励取 total_sign_day 下标（本次是第 3 天）', r.reward?.icon === 'c', JSON.stringify(r.reward))
  check('签到请求带 act_id 与 uid', calls.some(c => c.url.includes('luna/sign') && String(c.options.body).includes('e202311201442471')))
}

console.log('=== 各种 retcode ===')
{
  routes = { 'luna/info': { retcode: 0, data: { is_sign: false, total_sign_day: 0 } }, 'luna/home': { retcode: 0, data: { award_list: [] } }, 'luna/sign': { retcode: -5003, message: 'already' } }
  check('-5003 视为已签', (await signOne(base)).status === 'already')

  routes = { 'luna/info': { retcode: 10001, message: '登录失效' } }
  check('10001 → ckExpired', (await signOne(base)).status === 'ckExpired')

  routes = { 'luna/info': { retcode: -100, message: '登录失效' } }
  check('-100 → ckExpired', (await signOne(base)).status === 'ckExpired')

  routes = { 'luna/info': { retcode: 1034, message: '验证码' } }
  check('1034 → captcha', (await signOne(base)).status === 'captcha')

  routes = { 'luna/info': { retcode: 10035, message: '验证码' } }
  check('10035 → captcha', (await signOne(base)).status === 'captcha')

  routes = { 'luna/info': { retcode: -1, message: '系统繁忙' } }
  const failed = await signOne(base)
  check('其它错误 → failed 且带 retcode', failed.status === 'failed' && failed.message.includes('-1'), JSON.stringify(failed))
}

console.log('=== 过码重试：带 x-rpc-challenge ===')
{
  calls.length = 0
  let infoHits = 0
  routes = {
    'luna/info': (url, options) => {
      infoHits++
      if (!options?.headers?.['x-rpc-challenge']) return { retcode: 1034, message: '验证码' }
      return { retcode: 0, data: { is_sign: true, total_sign_day: 1 } }
    }
  }
  const r = await signOne({ ...base, challenge: 'CH-2' })
  check('带 challenge 后不再 1034', r.status === 'already' && infoHits === 1, JSON.stringify({ r, infoHits }))
  check('请求头带 x-rpc-challenge', String(calls[0]?.options?.headers?.['x-rpc-challenge']) === 'CH-2')
}

finish()
