/**
 * 游戏签到（model/signin/gameSign.js）
 *
 * 对齐 MihoyoBBSTools gamecheckin.py：success 语义、验证码三头重放、绝区零独占域名、
 * info 非 0 一律换票。不联网：fetch 打桩。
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
const uuidLike = /^[0-9a-f]{8}-[0-9a-f]{4}-3[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

console.log('=== 请求头 ===')
{
  const h = buildHeaders(base.ck, 'gs')
  check('带 Cookie', h.Cookie === base.ck)
  check('带 DS', typeof h.DS === 'string' && h.DS.split(',').length === 3, h.DS)
  check('client_type 是 5（手机网页）', h['x-rpc-client_type'] === '5')
  check('带稳定设备号（UUID v3）', uuidLike.test(String(h['x-rpc-device_id'] || '')), String(h['x-rpc-device_id']))
  check('同一账号设备号不变', buildHeaders(base.ck, 'zzz')['x-rpc-device_id'] === h['x-rpc-device_id'])
  check('原神 x-rpc-signgame=hk4e', h['x-rpc-signgame'] === 'hk4e')
  check('星铁不带 x-rpc-signgame', !('x-rpc-signgame' in buildHeaders(base.ck, 'sr')))
  check('绝区零 x-rpc-signgame=zzz', buildHeaders(base.ck, 'zzz')['x-rpc-signgame'] === 'zzz')
}

console.log('=== act_id 与域名按游戏取值 ===')
{
  calls.length = 0
  routes = { 'luna/info': { retcode: 0, data: { is_sign: true, total_sign_day: 3 } } }
  await getInfo({ ...base, game: 'sr' })
  const url = calls[0]?.url || ''
  check('星铁用 e202304121516551', url.includes('act_id=e202304121516551'), url)
  check('星铁走 takumi 域', url.startsWith('https://api-takumi.mihoyo.com/event/luna/info'), url)
  check('带 uid 与 region', url.includes('uid=100000001') && url.includes('region=cn_gf01'), url)

  calls.length = 0
  await getInfo({ ...base, game: 'zzz', uid: '200000001' })
  const zzzUrl = calls[0]?.url || ''
  check('绝区零走 act-nap-api 域', zzzUrl.startsWith('https://act-nap-api.mihoyo.com/event/luna/zzz/info'), zzzUrl)
  check('绝区零 act_id', zzzUrl.includes('act_id=e202406242138391'), zzzUrl)
}

console.log('=== 已签到：不再发签到请求 ===')
{
  calls.length = 0
  routes = { 'luna/info': { retcode: 0, data: { is_sign: true, total_sign_day: 3 } } }
  const r = await signOne(base)
  check('状态为 already', r.status === 'already', JSON.stringify(r))
  check('没有 POST luna/sign', !calls.some(c => c.url.includes('luna/sign')), calls.map(c => c.url).join(' '))
}

console.log('=== 未签到 → 签到成功（success 0）===')
{
  calls.length = 0
  routes = {
    'luna/info': { retcode: 0, data: { is_sign: false, total_sign_day: 2 } },
    'luna/home': { retcode: 0, data: { awards: [{ icon: 'a', cnt: 1 }, { icon: 'b', cnt: 2 }, { icon: 'c', cnt: 3 }] } },
    'luna/sign': { retcode: 0, data: { success: 0 }, message: 'OK' }
  }
  const r = await signOne(base)
  check('状态为 signed', r.status === 'signed', JSON.stringify(r))
  check('累计天数 +1', r.day === 3, String(r.day))
  check('奖励取 total_sign_day 下标（本次是第 3 天）', r.reward?.icon === 'c', JSON.stringify(r.reward))
  check('签到请求带 act_id 与 uid', calls.some(c => c.url.includes('luna/sign') && String(c.options.body).includes('e202311201442471')))
}

console.log('=== success 1 是验证码态，不是成功 ===')
{
  routes = {
    'luna/info': { retcode: 0, data: { is_sign: false, total_sign_day: 0 } },
    'luna/home': { retcode: 0, data: { awards: [] } },
    'luna/sign': { retcode: 0, data: { success: 1, gt: 'G', challenge: 'C' } }
  }
  const r = await signOne(base)
  check('没有 solver 时记触发验证码', r.status === 'captcha', JSON.stringify(r))
}

console.log('=== 验证码重放：三个头 ===')
{
  calls.length = 0
  let signHits = 0
  routes = {
    'luna/info': { retcode: 0, data: { is_sign: false, total_sign_day: 0 } },
    'luna/home': { retcode: 0, data: { awards: [] } },
    'luna/sign': () => {
      signHits++
      if (signHits === 1) return { retcode: 0, data: { success: 1, gt: 'G-1', challenge: 'C-1' } }
      return { retcode: 0, data: { success: 0 } }
    }
  }
  const seen = []
  const r = await signOne({
    ...base,
    retries: 2,
    pace: false,
    solve: async ({ gt, challenge }) => {
      seen.push([gt, challenge])
      return 'V-1'
    }
  })
  const retry = calls.filter(c => c.url.includes('luna/sign')).pop()
  check('解完重放一次即成功', r.status === 'signed' && signHits === 2, JSON.stringify({ r, signHits }))
  check('solver 拿到响应里的 gt/challenge', seen[0]?.[0] === 'G-1' && seen[0]?.[1] === 'C-1', JSON.stringify(seen))
  check('重放带 x-rpc-challenge', String(retry?.options?.headers?.['x-rpc-challenge']) === 'C-1', '')
  check('重放带 x-rpc-validate', String(retry?.options?.headers?.['x-rpc-validate']) === 'V-1', '')
  check('重放带 x-rpc-seccode', String(retry?.options?.headers?.['x-rpc-seccode']) === 'V-1|jordan', '')
}

console.log('=== 各种 retcode ===')
{
  routes = { 'luna/info': { retcode: 0, data: { is_sign: false, total_sign_day: 0 } }, 'luna/home': { retcode: 0, data: { awards: [] } }, 'luna/sign': { retcode: -5003, message: 'already' } }
  check('-5003 视为已签', (await signOne(base)).status === 'already')

  routes = { 'luna/info': { retcode: 10001, message: '登录失效' } }
  check('10001 → ckExpired', (await signOne(base)).status === 'ckExpired')

  routes = { 'luna/info': { retcode: -100, message: '登录失效' } }
  check('-100 → ckExpired', (await signOne(base)).status === 'ckExpired')

  routes = { 'luna/info': { retcode: 1034, message: '验证码' } }
  check('info 1034 → captcha', (await signOne(base)).status === 'captcha')

  routes = { 'luna/info': { retcode: 10035, message: '验证码' } }
  check('info 10035 → captcha', (await signOne(base)).status === 'captcha')

  routes = { 'luna/info': { retcode: -1, message: '系统繁忙' } }
  const retry = await signOne(base)
  check('info 其它非 0 也判 ckExpired（同 gamecheckin.py）', retry.status === 'ckExpired' && retry.message.includes('-1'), JSON.stringify(retry))
}

console.log('=== 首次绑定米游社 ===')
{
  routes = { 'luna/info': { retcode: 0, data: { first_bind: true, is_sign: false, total_sign_day: 0 } } }
  const r = await signOne(base)
  check('first_bind 给出行动项', r.status === 'failed' && r.message.includes('手动签到'), JSON.stringify(r))
}

finish()