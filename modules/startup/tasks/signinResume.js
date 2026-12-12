/**
 * 每日签到断点重跑 —— 只在插件启动时检测一次
 *
 * 场景：机器重启 / 进程崩溃 / 更新插件，导致 05:00 那次定时签到没跑成。
 * 判定「今天错过了」不再自己解析 cron，而是问 node-schedule（框架的定时器就是它）：
 * 今天还有下一次触发 ⇒ 没到点，别动；下一次已经落到明天 ⇒ 今天的点过去了。
 *
 * 口径（2026-12-09 定）：
 * - 补跑**静默**：只写日志与运行标记，不发开始通知、不发报告
 * - 只看「今天这轮跑完了没有」（`modules/signin/state.js` 的 done 标记），
 *   不设运行中/过期阈值 —— 启动那一刻进程里不可能有正在跑的批量任务
 * - 补跑不写 done 之外的状态；崩了就不写，下次启动还有机会补
 */
import schedule from 'node-schedule'
import { getPluginConfig } from '../../../components/config.js'
import { isDone, signinDay } from '../../signin/state.js'
import { runBatchSignin } from '../../signin/batch.js'
import { waitForAdapter } from '../adapter.js'

const pad2 = v => String(v).padStart(2, '0')

/** 关键节点用 mark（线上日志只落盘 MARK/WARN/ERROR，info 看不到补跑痕迹） */
const say = (log, msg) => (log?.mark || log?.info)?.(msg)

/**
 * 本机日期（与 node-schedule 的 cron 同一时区口径）
 * @param {Date} date
 * @returns {string}
 */
function localDay (date) {
  const d = date instanceof Date ? date : new Date(date)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

/**
 * 今天这次定时是否已经过去
 *
 * 用 node-schedule 算「下一次触发」：还在今天 ⇒ 没到点；已经落到明天 ⇒ 今天那次错过了。
 * 一天触发多次的 cron（如每 30 分钟一次）下一次总在今天，因此不会触发补跑。
 * @param {{cron?: string, now?: Date, createJob?: Function}} [options]
 * @returns {boolean}
 */
export function missedToday ({ cron, now = new Date(), createJob = schedule.scheduleJob } = {}) {
  if (!cron) return false
  // 与框架注册定时任务的口径一致（lib/plugins/loader.js 只取前 6 段）：
  // 锅巴模板默认给 7 段（带年份位），node-schedule 直接吃 7 段不会抛错，
  // 而是返回一个 nextInvocation 为空的 job —— 补跑判定于是永远「没到点」。
  // 这里必须自己截，否则只要配置是 7 段，断点补跑就一次也不会触发。
  const expr = String(cron).trim().split(/\s+/).slice(0, 6).join(' ')
  if (!expr) return false
  let job
  try {
    job = createJob(expr, () => {})
  } catch {
    return false
  }
  try {
    const next = job?.nextInvocation?.()
    if (!next) {
      // 非法 cron / 被 node-schedule 静默拒绝：说一声，别当成「还没到点」咽回去
      ;(globalThis.logger?.warn)?.('[Axiu-Plugin][启动] 无法解析签到 cron（' + expr + '），跳过今日补跑判定')
      return false
    }
    return localDay(next) !== localDay(now)
  } finally {
    try { job?.cancel?.() } catch { /* 取不到就交给 GC */ }
  }
}

/**
 * 启动任务入口
 * @param {object} [deps] 依赖注入（测试用）
 * @param {object} [deps.config] signin 配置，缺省现读
 * @param {Date} [deps.now]
 * @param {Function} [deps.createJob] node-schedule 的 scheduleJob
 * @param {Function} [deps.waitForAdapter]
 * @param {Function} [deps.runBatch]
 * @param {object} [deps.log]
 * @returns {Promise<{ok?: boolean, skipped?: string, count?: number, day?: string}>}
 */
export async function resumeMissedSignin (deps = {}) {
  const {
    config,
    now = new Date(),
    createJob,
    waitForAdapter: wait = waitForAdapter,
    runBatch = runBatchSignin,
    log = globalThis.logger
  } = deps

  const cfg = config || getPluginConfig()?.signin || {}
  if (cfg.resumeMissed === false) return { skipped: 'disabled' }
  if (cfg.enable === false) return { skipped: 'signin-disabled' }

  const day = signinDay(now)
  if (await isDone(day)) return { skipped: 'done', day }

  const cron = cfg.schedule || '0 0 5 * * ?'
  if (!missedToday({ cron, now, createJob })) return { skipped: 'not-missed', day }

  if (!(await wait())) {
    log?.warn?.('[Axiu-Plugin][启动] 适配器 10 分钟内未就绪，跳过今日签到的断点补跑')
    return { skipped: 'no-adapter', day }
  }

  say(log, `[Axiu-Plugin][启动] 今天的定时签到（${cron}）已错过，开始静默补跑`)
  const res = await runBatch({ config: cfg, reason: 'resume', silent: true, lock: 'try' })
  if (res?.skipped) {
    say(log, `[Axiu-Plugin][启动] 补跑未执行（${res.skipped}）`)
    return { skipped: res.skipped, day }
  }
  if (res && res.ok === false) {
    // 失败不写 done：批量层只在这轮真的跑完时才写标记，所以下次启动还会再试一次
    log?.warn?.(`[Axiu-Plugin][启动] 补跑失败：${res.error || '未知原因'}；今天仍算未完成，下次启动会再试`)
    return { ok: false, error: res.error || '', day }
  }
  say(log, `[Axiu-Plugin][启动] 补跑结束：${res?.count ?? 0} 个账号`)
  return { ok: true, count: res?.count ?? 0, day }
}
