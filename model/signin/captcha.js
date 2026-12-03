/**
 * 签到过码适配 —— 复用插件已有的过码链路（loveMys → test_nine / 2captcha / 手动）
 *
 * 签到是直接 fetch，不走 MysApi，所以没有 `mys.req.err` 事件。这里把 loveMys 的
 * `geetest()` 单独拎出来用：拿到 `challenge` 后，调用方在重试请求里加
 * `x-rpc-challenge` 头即可（与 loveMys.getvali 的重放方式一致）。
 *
 * 定时任务没有 `e`，手动打码那一步会自然失败（它需要 `e.reply` 发链接），
 * 但 test_nine / 2captcha 这类自动通道不受影响。
 */
import LoveMys from '../loveMys.js'

const loveMys = new LoveMys()

/**
 * 求解一次验证码
 * @param {{ck: string, game?: 'gs'|'sr'|'zzz', uid?: string, retcode?: number, retries?: number}} p
 * @returns {Promise<string>} `x-rpc-challenge` 的值；失败返回空串
 */
export async function solveChallenge ({ ck, game = 'gs', uid = '', retcode = 1034, retries = 3 }, deps = {}) {
  if (!ck) return ''
  const geetest = deps.geetest || ((data) => loveMys.geetest(null, data, retcode))
  const rounds = Math.max(1, Number(retries) || 1)
  for (let i = 0; i < rounds; i++) {
    try {
      const res = await geetest({ uid, cookie: ck, game })
      const challenge = res?.data?.challenge
      if (challenge) return challenge
    } catch (err) {
      logger?.warn(`[Axiu-Plugin][签到] 过码异常（第 ${i + 1}/${rounds} 次）: ${err.message}`)
    }
  }
  return ''
}
