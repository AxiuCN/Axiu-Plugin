/**
 * 带过码的请求（model/mys/captcha.js）
 *
 * 覆盖：什么时候判定为验证码、什么时候交给 `mys.req.err`、过码失败/不可用时如何退回。
 * 全部用假 MysApi（只提供 getData），不联网。
 */
import { importMod, installFrameworkStubs, checker } from './_helper.mjs'

installFrameworkStubs()
const { check, finish } = checker()
const { isCaptchaRetcode, queryWithCaptcha } = await importMod('model/mys/captcha.js')

console.log('=== retcode 判定 ===')
{
  check('1034 是验证码', isCaptchaRetcode(1034) === true)
  check('10035 是验证码', isCaptchaRetcode(10035) === true)
  check('字符串形式也认', isCaptchaRetcode('1034') === true)
  check('0 不是验证码', isCaptchaRetcode(0) === false)
  check('-100 不是验证码', isCaptchaRetcode(-100) === false)
  check('undefined 不是验证码', isCaptchaRetcode(undefined) === false)
}

console.log('=== 正常返回不触发过码 ===')
{
  let called = 0
  const e = { runtime: { handler: { call: async () => { called++; return { retcode: 0 } } } } }
  const api = { getData: async () => ({ retcode: 0, data: { current_resin: 1 } }) }
  const res = await queryWithCaptcha(e, api, 'dailyNote')
  check('原样返回', res.retcode === 0 && res.data.current_resin === 1, JSON.stringify(res))
  check('没有调用过码', called === 0, String(called))
}

console.log('=== 1034 交给 mys.req.err 并采用重放结果 ===')
{
  const seen = []
  const e = { runtime: { handler: { call: async (key, ee, args) => {
    seen.push({ key, sameE: ee === e, type: args?.type, retcode: args?.res?.retcode, hasApi: !!args?.mysApi })
    return { retcode: 0, data: { replay: true } }
  } } } }
  const api = { getData: async () => ({ retcode: 1034, data: null }) }
  const res = await queryWithCaptcha(e, api, 'dailyNote')
  check('采用重放结果', res?.data?.replay === true, JSON.stringify(res))
  check('调用一次、key 与参数正确',
    seen.length === 1 && seen[0].key === 'mys.req.err' && seen[0].sameE && seen[0].type === 'dailyNote' && seen[0].retcode === 1034 && seen[0].hasApi,
    JSON.stringify(seen))
}

console.log('=== 过码不可用 / 失败时退回原响应 ===')
{
  const api = { getData: async () => ({ retcode: 1034, message: '' }) }
  const noRuntime = await queryWithCaptcha({}, api, 'index')
  check('没有 runtime 时返回原响应', noRuntime.retcode === 1034, JSON.stringify(noRuntime))

  const noCall = await queryWithCaptcha({ runtime: { handler: {} } }, api, 'index')
  check('handler 不可调用时返回原响应', noCall.retcode === 1034)

  const returnsUndefined = await queryWithCaptcha({ runtime: { handler: { call: async () => undefined } } }, api, 'index')
  check('过码没结果时返回原响应', returnsUndefined.retcode === 1034)

  let warned = 0
  globalThis.logger.warn = () => { warned++ }
  const throws = await queryWithCaptcha({ runtime: { handler: { call: async () => { throw new Error('boom') } } } }, api, 'index')
  check('过码抛错不冒泡、返回原响应', throws.retcode === 1034)
  check('抛错留下 warn 日志', warned === 1, String(warned))
}

finish()
