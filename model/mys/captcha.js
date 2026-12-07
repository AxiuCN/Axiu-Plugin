/**
 * 带过码的游戏记录请求
 *
 * 米游社的 game_record 系列接口（dailyNote / index / basicInfo …）在风控或新设备上会返回
 * `1034` / `10035`（Geetest 验证码）。Axiu 的命令层大多直连 `MysApi.getData`，
 * 绕开了 genshin `MysInfo.get` 里的 `checkCode`，于是这类返回只能当普通失败——
 * 本文件把「过码 + 重放」补回这条链路，复用已有 handler（`apps/captchaHandler.js` → `mys.req.err`）。
 */

/** 需要过码的 retcode */
const CAPTCHA_CODES = [1034, 10035]

/**
 * 是否是验证码返回
 * @param {number|string} code
 * @returns {boolean}
 */
export function isCaptchaRetcode (code) {
  return CAPTCHA_CODES.includes(Number(code))
}

/**
 * 请求接口，命中验证码时交给 `mys.req.err` 过码并重放
 *
 * `loveMys.getvali()` 会解 gt/challenge 后带 `x-rpc-challenge` 重放同一个请求并返回重放结果；
 * 过码不可用（未配置、解不开、异常）时退回原始响应，由调用方按 retcode 回执。
 * @param {object} e 事件对象（过码需要它来回执/取配置）
 * @param {object} api MysApi 实例
 * @param {string} type 接口名
 * @param {object} [data] 请求参数
 * @returns {Promise<object|false>} 接口响应
 */
export async function queryWithCaptcha (e, api, type, data = { headers: {} }) {
  const res = await api.getData(type, data)
  if (!isCaptchaRetcode(res?.retcode)) return res

  const handler = e?.runtime?.handler
  if (typeof handler?.call !== 'function') return res
  try {
    const replayed = await handler.call('mys.req.err', e, { mysApi: api, res, type, data })
    return replayed && typeof replayed === 'object' ? replayed : res
  } catch (err) {
    logger?.warn(`[Axiu-Plugin][过码] ${type} 过码异常：${err?.message ?? err}`)
    return res
  }
}
