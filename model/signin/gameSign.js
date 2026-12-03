/**
 * 游戏签到（luna）—— 原神 / 星铁 / 绝区零
 *
 * 三个接口：`luna/info`（今日状态）、`luna/home`（奖励表）、`luna/sign`（签到）。
 * 判定只看 retcode：`0` 成功、`-5003` 已签、`10001` CK 失效、`1034/10035` 验证码。
 * 不靠文本标记猜成败（那是 Python 版为了跨脚本汇总才需要的）。
 */
import { GAME_INFO, TAKUMI_API, USER_AGENT, APP_VERSION, dsWeb, requestJson } from './client.js'

/**
 * 组装游戏签到请求头
 * @param {string} ck 该账号的完整 cookie
 * @param {'gs'|'sr'|'zzz'} game
 * @returns {object}
 */
export function buildHeaders (ck, game, challenge = '') {
  const info = GAME_INFO[game] || GAME_INFO.gs
  const headers = {
    Accept: 'application/json, text/plain, */*',
    DS: dsWeb(),
    Cookie: ck,
    Origin: 'https://act.mihoyo.com',
    Referer: 'https://act.mihoyo.com/',
    'x-rpc-app_version': APP_VERSION,
    'x-rpc-client_type': '5',
    'x-rpc-signgame': info.signGame,
    'x-rpc-channel': 'miyousheluodi',
    'X-Requested-With': 'com.mihoyo.hyperion',
    'User-Agent': USER_AGENT
  }
  // 过码后重试时带上（与 loveMys.getvali 的重放口径一致）
  if (challenge) headers['x-rpc-challenge'] = challenge
  return headers
}

/**
 * 查询今日签到状态
 * @param {{uid: string, game: string, region: string, ck: string}} p
 * @returns {Promise<object>} luna/info 的响应
 */
export async function getInfo ({ uid, game, region, ck, challenge = '' }) {
  const info = GAME_INFO[game] || GAME_INFO.gs
  const url = `${TAKUMI_API}/event/luna/info?act_id=${info.actId}&region=${encodeURIComponent(region)}&uid=${encodeURIComponent(uid)}&lang=zh-cn`
  const res = await requestJson(url, { headers: buildHeaders(ck, game, challenge) })
  return res.json || { retcode: -1, message: res.text || '接口无响应' }
}

/**
 * 查询奖励表
 * @param {{game: string, ck: string}} p
 * @returns {Promise<Array<{icon: string, cnt: number}>>} 失败返回空数组
 */
export async function getHome ({ game, ck }) {
  const info = GAME_INFO[game] || GAME_INFO.gs
  const url = `${TAKUMI_API}/event/luna/home?act_id=${info.actId}&lang=zh-cn`
  const res = await requestJson(url, { headers: buildHeaders(ck, game) })
  return res.json?.data?.award_list || []
}

/**
 * 执行签到
 * @param {{uid: string, game: string, region: string, ck: string}} p
 * @returns {Promise<object>} luna/sign 的响应
 */
export async function sign ({ uid, game, region, ck, challenge = '' }) {
  const info = GAME_INFO[game] || GAME_INFO.gs
  const body = JSON.stringify({ act_id: info.actId, region, uid, lang: 'zh-cn' })
  const res = await requestJson(`${TAKUMI_API}/event/luna/sign`, {
    method: 'POST',
    headers: { ...buildHeaders(ck, game, challenge), 'Content-Type': 'application/json' },
    body
  })
  return res.json || { retcode: -1, message: res.text || '接口无响应' }
}

/**
 * 对单个 UID 完成一次签到（含状态判定）
 * @param {{uid: string, game: 'gs'|'sr'|'zzz', region: string, ck: string}} p
 * @returns {Promise<{status: 'signed'|'already'|'captcha'|'ckExpired'|'failed', message: string, day?: number, reward?: object}>}
 */
export async function signOne ({ uid, game, region, ck, challenge = '' }) {
  const info = await getInfo({ uid, game, region, ck, challenge })
  const code = Number(info?.retcode)

  if (code === 1034 || code === 10035) return { status: 'captcha', message: info?.message || '触发验证码' }
  if (code === 10001 || code === -100) return { status: 'ckExpired', message: info?.message || 'CK 失效' }
  if (code !== 0) return { status: 'failed', message: `查询失败(${code}) ${info?.message || ''}`.trim() }

  const day = Number(info?.data?.total_sign_day || 0)
  if (info?.data?.is_sign) return { status: 'already', message: '今天已经签过了', day }

  const rewards = await getHome({ game, ck })
  const res = await sign({ uid, game, region, ck, challenge })
  const signCode = Number(res?.retcode)

  if (signCode === 0) {
    return { status: 'signed', message: '签到成功', day: day + 1, reward: rewards[day] || null }
  }
  if (signCode === -5003) return { status: 'already', message: '今天已经签过了', day }
  if (signCode === 1034 || signCode === 10035) return { status: 'captcha', message: res?.message || '触发验证码' }
  if (signCode === 10001 || signCode === -100) return { status: 'ckExpired', message: res?.message || 'CK 失效' }
  return { status: 'failed', message: `签到失败(${signCode}) ${res?.message || ''}`.trim() }
}
