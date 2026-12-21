/**
 * 游戏签到（luna）—— 原神 / 星铁 / 绝区零
 *
 * 对齐 MihoyoBBSTools gamecheckin.py：
 * - 请求头 = setting.headers：client_type 5（手机网页）、DS 用 web 盐、带 x-rpc-device_id
 * - 原神 / 星铁走 api-takumi.mihoyo.com/event/luna，绝区零走 act-nap-api.mihoyo.com/event/luna/zzz
 * - luna/info 非 0 → CK 失效（上层换票重试一次）
 * - luna/sign：retcode 0 且 data.success === 0 才是成功；data.success === 1 是验证码态，
 *   gt / challenge 就在响应里，重放要带 x-rpc-challenge / x-rpc-validate / x-rpc-seccode
 */
import { GAME_INFO, USER_AGENT, APP_VERSION, dsWeb, requestJson, uuidV3, ltuidFromCookie } from './client.js'

/** 随机整数（含两端） */
const randomInt = (min, max) => min + Math.floor(Math.random() * (max - min + 1))
/** 等待若干毫秒 */
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

/**
 * 组装游戏签到请求头
 * @param {string} ck 该账号的完整 cookie
 * @param {'gs'|'sr'|'zzz'} game
 * @param {string} [deviceId] 设备号（按账号固定）
 * @param {object} [extra] 额外头（验证码重放用）
 * @returns {object}
 */
export function buildHeaders (ck, game, deviceId = '', extra = {}) {
  const info = GAME_INFO[game] || GAME_INFO.gs
  return {
    Accept: 'application/json, text/plain, */*',
    DS: dsWeb(),
    Cookie: ck,
    Origin: info.origin || 'https://act.mihoyo.com',
    Referer: info.referer || 'https://act.mihoyo.com/',
    'Accept-Encoding': 'gzip, deflate',
    'Accept-Language': 'zh-CN,en-US;q=0.8',
    'X-Requested-With': 'com.mihoyo.hyperion',
    'x-rpc-app_version': APP_VERSION,
    'x-rpc-client_type': '5',
    'x-rpc-channel': 'miyousheluodi',
    'x-rpc-device_id': deviceId || uuidV3('axiu-luna-' + (ltuidFromCookie(ck) || 'anonymous')),
    'User-Agent': USER_AGENT,
    ...(info.signGame ? { 'x-rpc-signgame': info.signGame } : {}),
    ...extra
  }
}

/**
 * 查询今日签到状态
 * @param {{uid: string, game: string, region: string, ck: string, deviceId?: string}} p
 * @returns {Promise<object>} luna/info 的响应
 */
export async function getInfo ({ uid, game, region, ck, deviceId = '' }) {
  const info = GAME_INFO[game] || GAME_INFO.gs
  const url = info.base + '/info?act_id=' + info.actId + '&region=' + encodeURIComponent(region) + '&uid=' + encodeURIComponent(uid) + '&lang=zh-cn'
  const res = await requestJson(url, { headers: buildHeaders(ck, game, deviceId) })
  return res.json || { retcode: -1, message: res.text || '接口无响应' }
}

/**
 * 查询奖励表
 * @param {{game: string, ck: string, deviceId?: string}} p
 * @returns {Promise<Array<{icon: string, name?: string, cnt: number}>>} 失败返回空数组
 */
export async function getHome ({ game, ck, deviceId = '' }) {
  const info = GAME_INFO[game] || GAME_INFO.gs
  const url = info.base + '/home?act_id=' + info.actId + '&lang=zh-cn'
  const res = await requestJson(url, { headers: buildHeaders(ck, game, deviceId) })
  // 线上字段是 awards；award_list 是旧名，一并认
  return res.json?.data?.awards || res.json?.data?.award_list || []
}

/**
 * 执行签到
 * @param {{uid: string, game: string, region: string, ck: string, deviceId?: string,
 *   challenge?: string, validate?: string, seccode?: string}} p
 * @returns {Promise<object>} luna/sign 的响应
 */
export async function sign ({ uid, game, region, ck, deviceId = '', challenge = '', validate = '', seccode = '' }) {
  const info = GAME_INFO[game] || GAME_INFO.gs
  const extra = {}
  if (challenge) extra['x-rpc-challenge'] = challenge
  if (validate) extra['x-rpc-validate'] = validate
  if (seccode) extra['x-rpc-seccode'] = seccode
  const body = JSON.stringify({ act_id: info.actId, region, uid, lang: 'zh-cn' })
  const res = await requestJson(info.base + '/sign', {
    method: 'POST',
    headers: { ...buildHeaders(ck, game, deviceId, extra), 'Content-Type': 'application/json' },
    body
  })
  return res.json || { retcode: -1, message: res.text || '接口无响应' }
}

/**
 * 对单个 UID 完成一次签到（含验证码重放）
 *
 * 验证码在 luna/sign 的响应里：retcode 0 且 data.success === 1 时 data.gt / data.challenge
 * 就是极验参数，解出 validate 后带三个头重放，重放前按 MihoyoBBSTools 等 6-15 秒。
 *
 * @param {{uid: string, game: 'gs'|'sr'|'zzz', region: string, ck: string, deviceId?: string,
 *   solve?: Function, retries?: number, pace?: boolean}} p
 *   solve - async ({gt, challenge}) => validate；不传则验证码直接记失败
 * @returns {Promise<{status: 'signed'|'already'|'captcha'|'ckExpired'|'failed', message: string, day?: number, reward?: object}>}
 */
export async function signOne ({ uid, game, region, ck, deviceId = '', solve = null, retries = 3, pace = true }) {
  const info = await getInfo({ uid, game, region, ck, deviceId })
  const code = Number(info?.retcode)

  if (code === 1034 || code === 10035) return { status: 'captcha', message: info?.message || '触发验证码' }
  // MihoyoBBSTools：info 非 0 一律当 CK 问题（换 ticket 后重试），这里交给上层换票
  if (code !== 0) return { status: 'ckExpired', message: ('查询失败(' + code + ') ' + (info?.message || '')).trim() }
  if (info?.data?.first_bind) return { status: 'failed', message: '首次绑定米游社，请先在客户端手动签到一次' }

  const day = Number(info?.data?.total_sign_day || 0)
  if (info?.data?.is_sign) return { status: 'already', message: '今天已经签过了', day }

  const rewards = await getHome({ game, ck, deviceId })
  const rounds = Math.max(1, Number(retries) || 1)
  let challenge = ''
  let validate = ''

  for (let i = 1; i <= rounds; i++) {
    const res = await sign({
      uid,
      game,
      region,
      ck,
      deviceId,
      challenge,
      validate,
      seccode: validate ? validate + '|jordan' : ''
    })
    const signCode = Number(res?.retcode)
    const success = Number(res?.data?.success)

    if (signCode === 0 && success === 0) {
      return { status: 'signed', message: '签到成功', day: day + 1, reward: rewards[day] || null }
    }
    if (signCode === -5003) return { status: 'already', message: '今天已经签过了', day }
    if (signCode === 10001 || signCode === -100) return { status: 'ckExpired', message: res?.message || 'CK 失效' }

    // 验证码态：gt / challenge 直接给在响应里
    if (signCode === 0 && success === 1) {
      if (i >= rounds || !solve) break
      const gt = res?.data?.gt || ''
      const freshChallenge = res?.data?.challenge || ''
      if (!gt || !freshChallenge) break
      const answer = await solve({ gt, challenge: freshChallenge })
      if (!answer) break
      challenge = freshChallenge
      validate = answer
      if (pace) await sleep(randomInt(6000, 15000))
      continue
    }
    return { status: 'failed', message: ('签到失败(' + signCode + ') ' + (res?.message || '')).trim() }
  }

  return { status: 'captcha', message: '触发验证码，未完成' }
}