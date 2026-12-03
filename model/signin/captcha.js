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
 *
 * **一个挑战只解一次**：重复提交同一个 gt/challenge 会被通道拒，重试的意义在于换新挑战，
 * 所以重试放在调用方（luna 每轮拿响应里新的 gt/challenge、社区每轮重新 createVerification）。
 *
 * @param {{gt: string, challenge: string, ck: string, uid?: string, game?: 'gs'|'sr'|'zzz'}} p
 * @returns {Promise<string>} validate；失败返回空串
 */
export async function solveGeetest ({ gt, challenge, ck, uid = '', game = 'gs' }, deps = {}) {
  if (!gt || !challenge || !ck) return ''
  const solver = deps.solve || ((data) => loveMys.solveGeetest(data.gt, data.challenge, { uid, cookie: ck, game }))
  try {
    return (await solver({ gt, challenge })) || ''
  } catch (err) {
    logger?.warn('[Axiu-Plugin][签到] 过码异常: ' + err.message)
    return ''
  }
}