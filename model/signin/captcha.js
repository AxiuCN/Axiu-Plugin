/**
 * 签到过码适配 —— 只做「gt + challenge -> validate」
 *
 * 签到不走 MysApi，所以没有 mys.req.err 事件。挑战由各自的域自己建：
 * - 游戏签到：luna/sign 的响应里直接带 gt / challenge（同 MihoyoBBSTools gamecheckin.py）
 * - 社区签到：bbs 域 misc/api/createVerification（同 mihoyobbs.py get_pass_challenge）
 * 这里只复用求解通道（test_nine / 2captcha），求解器见 loveMys.solveGeetest。
 *
 * 定时任务没有 e，手动打码那一步会自然失败（它需要 e.reply 发链接），
 * 但 test_nine / 2captcha 这类自动通道不受影响。
 */
import LoveMys from '../loveMys.js'

const loveMys = new LoveMys()

/**
 * 解一次极验
 * @param {{gt: string, challenge: string, ck: string, uid?: string, game?: 'gs'|'sr'|'zzz',
 *   retries?: number}} p
 * @returns {Promise<string>} validate；失败返回空串
 */
export async function solveGeetest ({ gt, challenge, ck, uid = '', game = 'gs', retries = 3 }, deps = {}) {
  if (!gt || !challenge || !ck) return ''
  const solver = deps.solve || ((data) => loveMys.solveGeetest(data.gt, data.challenge, { uid, cookie: ck, game }))
  const rounds = Math.max(1, Number(retries) || 1)
  for (let i = 0; i < rounds; i++) {
    try {
      const validate = await solver({ gt, challenge })
      if (validate) return validate
    } catch (err) {
      logger?.warn('[Axiu-Plugin][签到] 过码异常（第 ' + (i + 1) + '/' + rounds + ' 次）: ' + err.message)
    }
  }
  return ''
}