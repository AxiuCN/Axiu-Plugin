/**
 * 新游戏签到执行链路（model/signin/gameSign.js 的 signOne）
 *
 * 审核指出的测试缺口：other-games 只验证了「已签到」响应，没有走真正的 /sign POST。
 * 这里用模拟响应覆盖四款新游戏的 成功 / 验证码重放 / 失败 / CK 失效 / 首绑，
 * 并核对接口路径、act_id、请求头、body 与奖励取用。
 */
import { checker, importMod, installFrameworkStubs } from './_helper.mjs'

const { check, finish } = checker()
installFrameworkStubs()

const { signOne } = await importMod('model/signin/gameSign.js')

let flow = {}
let calls = []
const response = payload => ({
  ok: true,
  status: 200,
  json: async () => payload,
  text: async () => JSON.stringify(payload),
  headers: { getSetCookie: () => [] }
})
globalThis.fetch = async (url, options = {}) => {
  const u = String(url)
  calls.push({ url: u, options })
  if (u.includes('/info?')) return response(typeof flow.info === 'function' ? flow.info(u) : (flow.info ?? { retcode: 0, data: { is_sign: false, total_sign_day: 0 } }))
  if (u.includes('/home?')) return response(typeof flow.home === 'function' ? flow.home(u) : (flow.home ?? { retcode: 0, data: { awards: [{ icon: 'a1', cnt: 1 }, { icon: 'a2', cnt: 2 }] } }))
  if (u.includes('/sign')) return response(typeof flow.sign === 'function' ? flow.sign(u, options) : (flow.sign ?? { retcode: 0, data: { success: 0 } }))
  return response({ retcode: 0, data: {} })
}

const CASES = [
  ['bh3', '12369950', 'android01', '/event/luna/bh3/info', '/event/luna/bh3/sign', 'e202306201626331', 'https://webstatic.mihoyo.com', '', 'bbs/event/signin/bh3/'],
  ['bh2', '12345678', 'prod_gf_cn', '/event/luna/bh2/info', '/event/luna/bh2/sign', 'e202203291431091', 'https://webstatic.mihoyo.com', '', 'bbs/event/signin/bh2/'],
  ['wd', '123456789', 'cn_gf01', '/event/luna/nxx/info', '/event/luna/nxx/sign', 'e202202251749321', 'https://webstatic.mihoyo.com', '', 'bbs/event/signin/nxx/'],
  ['pet', '987654321', 'prod_gf_cn', '/event/luna/hyg/info', '/event/luna/hyg/sign', 'e202611241658231', 'https://act.mihoyo.com', 'hyg', '']
]

console.log('=== 四款新游戏：真正走 /sign 成功 ===')
for (const [game, uid, region, infoPath, signPath, actId, origin, signGame, refererPart] of CASES) {
  flow = {}
  calls = []
  const res = await signOne({ uid, game, region, ck: 'ltuid=9479121;', pace: false, retries: 1 })
  const infoCall = calls.find(c => c.url.includes(infoPath))
  const signCall = calls.find(c => c.url.includes(signPath))
  const homeCall = calls.find(c => c.url.includes(`/event/luna/${game === 'wd' ? 'nxx' : game === 'pet' ? 'hyg' : game}/home`))
  check(`${game} 签到成功（signed，奖励取第 1 条）`,
    res.status === 'signed' && res.day === 1 && res.reward?.icon === 'a1', JSON.stringify(res))
  check(`${game} info 带 act_id / region / uid`,
    !!infoCall && infoCall.url.includes(`act_id=${actId}`) && infoCall.url.includes(`region=${region}`) && infoCall.url.includes(`uid=${uid}`),
    infoCall?.url || 'no info')
  check(`${game} home 被请求`, !!homeCall, calls.map(c => c.url).join(' | '))
  const body = signCall?.options?.body ? JSON.parse(signCall.options.body) : {}
  check(`${game} sign POST body 与 act_id`,
    !!signCall && signCall.options.method === 'POST' && body.act_id === actId && body.region === region && body.uid === uid, JSON.stringify(body))
  const headers = signCall?.options?.headers || {}
  check(`${game} sign 请求头按游戏`,
    headers.Origin === origin && (refererPart ? String(headers.Referer).includes(refererPart) : headers.Referer === 'https://act.mihoyo.com/') &&
    (signGame ? headers['x-rpc-signgame'] === signGame : !headers['x-rpc-signgame']),
    JSON.stringify({ Origin: headers.Origin, Referer: headers.Referer, signGame: headers['x-rpc-signgame'] }))
}

console.log('=== 崩坏3：验证码重放 ===')
{
  let signCount = 0
  flow = {
    sign: () => {
      signCount++
      return signCount === 1
        ? { retcode: 0, data: { success: 1, gt: 'GT', challenge: 'CH' } }
        : { retcode: 0, data: { success: 0 } }
    }
  }
  calls = []
  const solved = []
  const res = await signOne({
    uid: '12369950', game: 'bh3', region: 'android01', ck: 'ltuid=9479121;', pace: false, retries: 3,
    solve: async ({ gt, challenge }) => { solved.push({ gt, challenge }); return 'VAL' }
  })
  check('验证码后重放成功', res.status === 'signed' && signCount === 2, JSON.stringify({ res, signCount }))
  check('solve 收到 gt/challenge', solved.length === 1 && solved[0].gt === 'GT' && solved[0].challenge === 'CH', JSON.stringify(solved))
  const signCalls = calls.filter(c => c.url.includes('/sign'))
  const h2 = signCalls[1]?.options?.headers || {}
  check('重放带 challenge / validate / seccode 三个头',
    h2['x-rpc-challenge'] === 'CH' && h2['x-rpc-validate'] === 'VAL' && h2['x-rpc-seccode'] === 'VAL|jordan',
    JSON.stringify({ c: h2['x-rpc-challenge'], v: h2['x-rpc-validate'], s: h2['x-rpc-seccode'] }))
}

console.log('=== 失败与 CK 失效 ===')
{
  flow = { sign: { retcode: -1, message: '系统繁忙' } }
  let res = await signOne({ uid: '12369950', game: 'bh3', region: 'android01', ck: 'c', pace: false, retries: 1 })
  check('sign 非 0 → failed', res.status === 'failed', JSON.stringify(res))

  flow = { info: { retcode: -100, message: '登录失效' } }
  calls = []
  res = await signOne({ uid: '12369950', game: 'bh3', region: 'android01', ck: 'c', pace: false, retries: 1 })
  check('info 失效 → ckExpired，不请求 home/sign',
    res.status === 'ckExpired' && !calls.some(c => /\/home\?|\/sign/.test(c.url)), JSON.stringify(res))

  flow = { info: { retcode: 0, data: { first_bind: true } } }
  res = await signOne({ uid: '12369950', game: 'bh3', region: 'android01', ck: 'c', pace: false, retries: 1 })
  check('first_bind → failed（提示先手动签到）', res.status === 'failed' && /首次绑定/.test(res.message), JSON.stringify(res))

  flow = { info: { retcode: 1034, message: '验证码' } }
  res = await signOne({ uid: '12369950', game: 'bh3', region: 'android01', ck: 'c', pace: false, retries: 1 })
  check('info 1034 → captcha', res.status === 'captcha', JSON.stringify(res))
}

finish()
