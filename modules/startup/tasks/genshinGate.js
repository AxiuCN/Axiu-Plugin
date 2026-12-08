/**
 * genshin 版本门 —— 启动时确认装的是不是阿修特化的 Genshin-Plugin
 *
 * 顺序（任何一步成立就返回，不往下走）：
 *   ① `data/genshin/verified.json` 存在 → 跳过（已确认 / 已关闭提示，共用同一个文件）
 *   ② 没装 genshin → 跳过
 *   ③ 是 AxiuCN/Genshin-Plugin 的 main → 写标记，不提示
 *   ④ 否则私聊 master，逐字发 `文案.md` 里那段
 *
 * 同一进程只提示一次（热重载不刷屏），真重启会再提示——与文案里「每次启动都会发送」一致。
 */
import { GENSHIN_SWITCH_NOTICE } from '../../../components/genshinNotice.js'
import { numericIds } from '../../../components/targets.js'
import { hasMarker, writeMarker, inspectRepo } from '../../../model/genshinRepo.js'
import { waitForAdapter } from '../adapter.js'

const STATE = globalThis[Symbol.for('axiu.genshinGate')] ||= { notified: false }

/**
 * 私聊 master（不 @、不发群）
 * @param {string} text
 * @returns {Promise<boolean>} 是否至少发出一条
 */
async function notifyMaster (text) {
  let targets = []
  try {
    // 本文件在 modules/startup/tasks/，到 bot 根（app/）是 5 层
    const { default: cfg } = await import('../../../../../lib/config/config.js')
    targets = numericIds(cfg?.masterQQ)
  } catch (err) {
    logger?.warn(`[Axiu-Plugin][启动] 读取 master 失败: ${err.message}`)
  }
  if (!targets.length) {
    logger?.info('[Axiu-Plugin][启动] masterQQ 里没有数字账号，genshin 切换提示未发送')
    return false
  }
  let sent = false
  for (const qq of targets) {
    try {
      await Bot.pickFriend(Number(qq)).sendMsg(text)
      sent = true
    } catch (err) {
      logger?.warn(`[Axiu-Plugin][启动] genshin 切换提示私聊失败 ${qq}: ${err.message}`)
    }
  }
  return sent
}

/**
 * 启动任务入口
 * @param {object} [deps] 依赖注入（测试用）
 * @param {Function} [deps.runGit]
 * @param {string} [deps.dir]
 * @param {Function} [deps.waitForAdapter]
 * @param {(text: string) => Promise<boolean>} [deps.notify]
 * @param {object} [deps.log]
 * @returns {Promise<object>}
 */
export async function genshinGate (deps = {}) {
  const {
    log = globalThis.logger,
    runGit,
    dir,
    notify = notifyMaster,
    waitForAdapter: wait = waitForAdapter
  } = deps

  if (hasMarker()) return { skipped: 'marked' }

  const info = await inspectRepo({ dir, runGit })
  if (info.state === 'missing') return { skipped: 'missing' }

  if (info.state === 'ours') {
    writeMarker('detected', { origin: info.origin, branch: info.branch })
    log?.info('[Axiu-Plugin][启动] Genshin-Plugin 已是阿修特化版，已记录标记')
    return { ok: true, state: 'ours' }
  }

  if (STATE.notified) return { skipped: 'notified' }

  if (!(await wait())) {
    log?.warn('[Axiu-Plugin][启动] 适配器 10 分钟内未就绪，跳过 genshin 切换提示')
    return { skipped: 'no-adapter' }
  }

  const sent = await notify(GENSHIN_SWITCH_NOTICE)
  if (sent) STATE.notified = true
  log?.info(`[Axiu-Plugin][启动] Genshin-Plugin 不是阿修特化版（${info.state}），已提示 master：${sent ? '成功' : '失败'}`)
  return { ok: true, state: info.state, notified: sent }
}
