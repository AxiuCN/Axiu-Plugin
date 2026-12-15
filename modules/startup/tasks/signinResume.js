/**
 * 每日签到断点重跑 —— 只在插件启动时检测一次
 *
 * 场景：机器重启 / 进程崩溃 / 更新插件，导致 05:00 那次定时签到没跑成。
 * 必须今天确有计划，且今天最后一次触发已到，才允许补跑。
 *
 * 口径（2026-12-09 定）：
 * - 补跑**静默**：只写日志与运行标记，不发开始通知、不发报告
 * - 只看「今天这轮跑完了没有」（`modules/signin/state.js` 的 done 标记），
 *   不设运行中/过期阈值 —— 启动那一刻进程里不可能有正在跑的批量任务
 * - 补跑不写 done 之外的状态；崩了就不写，下次启动还有机会补
 */
import { normalizeCron, nextCronDate } from '../../../components/cron.js'
import { getPluginConfig } from '../../../components/config.js'
import { isDone, signinDay } from '../../signin/state.js'
import { runBatchSignin } from '../../signin/batch.js'
import { waitForAdapter } from '../adapter.js'

/** 关键节点用 mark（线上日志只落盘 MARK/WARN/ERROR，info 看不到补跑痕迹） */
const say = (log, msg) => (log?.mark || log?.info)?.(msg)

/**
 * 按框架调度的本地时区判定。当天还有计划时，仍由定时任务执行。
 * @param {{cron?: string, now?: Date}} [options]
 * @returns {boolean}
 */
export function missedToday ({ cron, now = new Date() } = {}) {
  const expr = normalizeCron(cron)
  if (!expr) return false
  const next = nextCronDate(expr, now)
  if (!next) {
    globalThis.logger?.warn?.('[Axiu-Plugin][启动] 无法解析签到 cron，跳过今日补跑判定')
    return false
  }
  if (next.toDateString() === now.toDateString()) return false

  // 周、月计划可能整天都不触发。从午夜前一毫秒起算，包含零点任务。
  const beforeToday = new Date(now)
  beforeToday.setHours(0, 0, 0, -1)
  const first = nextCronDate(expr, beforeToday)
  return first !== null && first <= now
}

/**
 * 启动任务入口
 * @param {object} [deps] 依赖注入（测试用）
 * @param {object} [deps.config] signin 配置，缺省现读
 * @param {Date} [deps.now]
 * @param {Function} [deps.waitForAdapter]
 * @param {Function} [deps.runBatch]
 * @param {object} [deps.log]
 * @returns {Promise<{ok?: boolean, skipped?: string, count?: number, day?: string}>}
 */
export async function resumeMissedSignin (deps = {}) {
  const {
    config,
    now = new Date(),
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
  if (!missedToday({ cron, now })) return { skipped: 'not-missed', day }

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
