/**
 * 批量签到（一轮）—— 定时 / `#全部签到` / 启动补跑 三个入口共用
 *
 * 为什么单独成模块：启动补跑跑在 app 加载之前，拿不到 app 实例；而「锁 → 随机延迟 →
 * 开始通知 → 逐账号签到 → 报告 → 运行标记」这段三个入口必须完全一样，不能各写一份。
 *
 * 三种模式：
 * - `reason: 'cron'`   —— 定时任务：拿批量锁排队等，随机延迟，开始通知发 master + 群，结束发全套报告
 * - `reason: 'manual'` —— `#全部签到`：锁拿不到直接放弃（由调用方回「已有批量签到」），开始文案由调用方回
 * - `reason: 'resume'` —— 启动补跑：**静默**，只写日志与运行标记，不发任何消息
 */
import { signAllUsers } from './runner.js'
import { collectScope } from './scope.js'
import { ADAPTER_WAIT_MS, ADAPTER_POLL_MS } from '../startup/adapter.js'
import { scanOrphans } from './credentialAudit.js'
import {
  buildMasterReport,
  buildGroupReport,
  summarize,
  anyCloudEnabled,
  cloudAllSkipped,
  RESCAN_TEXT
} from './report.js'
import { numericIds, sleepRandom } from '../../components/targets.js'
import { buildCopyrightText } from '../../components/pluginVersion.js'
import { tryAcquireBatch, releaseBatch, acquireBatchWaiting } from './lock.js'
import { LOG_PREFIX } from '../../components/constants.js'
import { cstParts } from '../../components/cst.js'
import { signinDay, markDone, readResults, saveResult, setCursor, readCursor } from './state.js'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const pad2 = v => String(v).padStart(2, '0')

/** 报告日期（东八区，与日志口径一致） */
export function today () {
  const p = cstParts()
  return `${p.y}-${pad2(p.m)}-${pad2(p.d)}`
}

/** 各入口的日志名 */
const NAMES = { cron: '自动签到', manual: '批量签到', resume: '启动补跑' }

/** 日志文件提示（明细去哪个文件看；日志按东八区日期切文件） */
export function logHint () {
  const p = cstParts()
  return `logs/command.${p.y}-${pad2(p.m)}-${pad2(p.d)}.log`
}

/**
 * 逐条明细写日志（报告的明细载体）
 * @param {object[]} results signUser 的返回值数组
 */
export function logResults (results = []) {
  const agg = summarize(results)
  // 落盘日志只收 mark 及以上（`lib/config/log.js` 的 command appender level=warn，info 只进 stdout），
  // 所以逐人失败与汇总必须用 mark，否则事后在 logs/ 里根本无法统计失败率。
  for (const item of agg.failures) {
    const where = item.uid ? `${item.chain} uid=${item.uid}` : item.chain
    logger?.mark(`${LOG_PREFIX}[签到][失败] qq=${item.qq} ${where} kind=${item.needsRescan ? 'skInvalid' : 'failed'} retcode=${item.retcode ?? '-'} message=${String(item.message || '').slice(0, 120)}`)
  }
  let cloudSkipped = 0
  for (const r of results) if (cloudAllSkipped(r)) cloudSkipped++
  const ratio = item => item.total ? `${item.signed + item.already}/${item.failed}` : ''
  const games = Object.keys(agg.games || {}).map(key => ratio(agg.games[key]) ? `${key}:${ratio(agg.games[key])}` : '').filter(Boolean).join(',')
  const cloud = Object.entries(agg.cloud || {}).map(([key, item]) => ratio(item) ? `${key}:${ratio(item)}` : '').filter(Boolean).join(',')
  logger?.mark(`${LOG_PREFIX}[签到][汇总] users=${agg.users} complete=${agg.complete} partial=${agg.partial} failed=${agg.failed} needRescan=${agg.rescanUsers.length} cloudSkipped=${cloudSkipped} games=${games || '-'} bbs=${ratio(agg.bbs) || '-'} cloud=${cloud || '-'}`)
}

/**
 * 开始通知：master 私聊 + 各配置群（定时任务用；不带 @、不带明细）
 *
 * 只发一句「开始今日签到（N 个账号）...」：群里凌晨看到的是「今天在跑」，不是结果。
 * @param {number} count 参与账号数
 * @param {object} cfg signin 配置
 * @returns {Promise<boolean>} 是否至少发出一条
 */
export async function notifyStart (count, cfg = {}) {
  const text = `开始今日签到（${count} 个账号）...`
  let sent = false
  let masterTargets = []
  try {
    masterTargets = numericIds((await import('../../../../lib/config/config.js')).default?.masterQQ)
  } catch (err) {
    logger?.warn(`${LOG_PREFIX}[签到] 读取 master 失败: ${err.message}`)
  }
  for (const qq of masterTargets) {
    try {
      await Bot.pickFriend(Number(qq)).sendMsg(text)
      sent = true
    } catch (err) {
      logger?.warn(`${LOG_PREFIX}[签到] 开始通知私聊失败 ${qq}: ${err.message}`)
    }
  }
  if (cfg.notifyGroup !== false) {
    for (const gid of numericIds(String(cfg.reportGroups || '').split(/[,，\s]+/))) {
      try {
        const group = Bot.pickGroup(Number(gid))
        if (!group) continue
        await group.sendMsg(text)
        sent = true
      } catch (err) {
        logger?.warn(`${LOG_PREFIX}[签到] 开始通知群失败 ${gid}: ${err.message}`)
      }
    }
  }
  return sent
}

/**
 * 报告发送：先 master 汇总，再各配置群；每两个目标之间随机 3-7 秒
 * @param {object[]} results
 * @param {object} cfg signin 配置
 * @param {{orphan?: object}} [extra] orphan 为离群凭证体检结果（追加到主人报告）
 */
export async function sendReports (results, cfg = {}, { orphan = null } = {}) {
  const cloudEnabled = anyCloudEnabled(cfg)
  const date = today()
  logResults(results)

  // 1) master 汇总（不逐人）
  const agg = summarize(results)
  const orphanText = orphan?.ok && orphan.users
    ? `\n\n离群凭证 ${orphan.users} 人（${orphan.accounts} 个账号），发 #清理离群凭证 可清理。`
    : ''
  const masterText = `${buildMasterReport(agg, { date, logHint: logHint(), cloudEnabled })}${orphanText}\n\n${buildCopyrightText()}`
  let masterTargets = []
  try {
    masterTargets = numericIds((await import('../../../../lib/config/config.js')).default?.masterQQ)
  } catch (err) {
    logger?.warn(`${LOG_PREFIX}[签到] 读取 master 失败: ${err.message}`)
  }
  if (!masterTargets.length) {
    logger?.info(`${LOG_PREFIX}[签到] masterQQ 里没有数字账号（控制台模式），跳过私聊汇总`)
  }
  let first = true
  for (const qq of masterTargets) {
    if (!first) await sleepRandom()
    first = false
    try {
      await Bot.pickFriend(Number(qq)).sendMsg(masterText)
    } catch (err) {
      logger?.warn(`${LOG_PREFIX}[签到] 私聊汇总失败 ${qq}: ${err.message}`)
    }
  }

  // 2) 各配置群（本群成员切片，只 @ 本群需重扫码的人）
  if (cfg.notifyGroup === false) {
    logger?.info(`${LOG_PREFIX}[签到] 群通知已关闭（signin.notifyGroup=false）`)
    return
  }
  const groups = numericIds(String(cfg.reportGroups || '').split(/[,，\s]+/))
  for (const gid of groups) {
    if (!first) await sleepRandom()
    first = false
    try {
      const group = Bot.pickGroup(Number(gid))
      if (!group) continue
      let memberSet = null
      try {
        const members = await group.getMemberMap()
        memberSet = new Set([...members.keys()].map(String))
      } catch { /* 拿不到成员表：跳过该群，避免把别群的人写出来 */ }
      if (!memberSet) {
        logger?.warn(`${LOG_PREFIX}[签到] 群 ${gid} 取不到成员表，跳过群报告`)
        continue
      }
      const slice = results.filter(r => memberSet.has(String(r.qq)))
      if (!slice.length) {
        logger?.info(`${LOG_PREFIX}[签到] 群 ${gid} 没有参与签到的成员，跳过`)
        continue
      }
      const groupAgg = summarize(slice)
      const { text, rescan } = buildGroupReport(groupAgg, { date, cloudEnabled })
      const segments = [{ type: 'text', text }]
      if (rescan.length) {
        segments.push({ type: 'text', text: `\n\n需重新扫码 ${rescan.length} 人：${RESCAN_TEXT}\n` })
        for (const qq of rescan) segments.push({ type: 'at', qq: Number(qq) })
      }
      segments.push({ type: 'text', text: `\n\n${buildCopyrightText()}` })
      await group.sendMsg(segments)
    } catch (err) {
      logger?.warn(`${LOG_PREFIX}[签到] 群报告失败 ${gid}: ${err.message}`)
    }
  }
}

/**
 * 合并「本次新跑」与「当日已完成」（断点续跑用；同 qq 以后写的为准）
 * @param {object[]} prior 之前几轮的结果
 * @param {object[]} fresh 本次的结果
 * @returns {object[]}
 */
export function mergeSigninResults (prior = [], fresh = []) {
  const map = new Map()
  for (const item of prior) if (item?.qq) map.set(String(item.qq), item)
  for (const item of fresh) if (item?.qq) map.set(String(item.qq), item)
  return [...map.values()]
}

/**
 * 跑一轮批量签到
 * @param {object} options
 * @param {object} [options.config] signin 配置
 * @param {'cron'|'manual'|'resume'} [options.reason] 入口
 * @param {boolean} [options.silent] 静默：不发任何消息，只写日志与运行标记
 * @param {'wait'|'try'} [options.lock] 拿不到锁时排队等还是直接放弃
 * @param {(count: number) => Promise<void>} [options.onStart] 开始文案回调（manual 用）
 * @param {boolean} [options.cumulative] 当日累计口径：读已完成的人、跳过他们、报告是全量。
 *   cron / resume 默认开；\`#全部签到\` 是「本轮」口径，默认关
 * @param {boolean} [options.strictScope] 启动补签口径：用适配器实时名单取范围，失败按
 *   \`scopeWaitMs\` 重试，超时后回退全量（scope=null）；默认关，由启动层显式传 true
 * @param {number} [options.scopeWaitMs] strictScope 的总等待时间，默认同适配器等待上限
 * @param {number} [options.scopePollMs] strictScope 的重试间隔，默认同适配器轮询间隔
 * @param {Function} [options.signAllUsers] 注入用（测试替身）
 * @returns {Promise<{ok: boolean, count: number, results: object[], fresh?: number, skipped?: string, error?: string}>}
 */
export async function runBatchSignin ({
  config = {},
  reason = 'cron',
  silent = false,
  lock = 'wait',
  onStart = null,
  cumulative = reason !== 'manual',
  strictScope = false,
  scopeWaitMs = ADAPTER_WAIT_MS,
  scopePollMs = ADAPTER_POLL_MS,
  signAllUsers: runAll = signAllUsers
} = {}) {
  const name = NAMES[reason] || reason
  if (config.enable === false) {
    logger?.info(`${LOG_PREFIX}[签到] 签到已关闭（signin.enable=false），跳过${name}`)
    return { ok: false, count: 0, results: [], skipped: 'disabled' }
  }

  const acquired = lock === 'try' ? tryAcquireBatch(reason) : await acquireBatchWaiting(reason)
  if (!acquired) {
    logger?.warn(`${LOG_PREFIX}[签到] ${name}没拿到批量锁，本次跳过`)
    return { ok: false, count: 0, results: [], skipped: 'busy' }
  }

  try {
    const delayMin = Number(config.randomDelayMin) || 0
    if (delayMin > 0 && reason === 'cron') {
      const delay = Math.floor(Math.random() * delayMin * 60000)
      logger?.info(`${LOG_PREFIX}[签到] 随机延迟 ${Math.round(delay / 1000)}s 后开始`)
      await sleep(delay)
    }

    // 当日累计口径（定时 / 补跑）：把已完成的读出来，跳过他们，报告按全量出
    const day = signinDay()
    let prior = []
    let skipQq = null
    if (cumulative) {
      prior = await readResults(day).catch(() => [])
      if (prior.length) {
        skipQq = new Set(prior.map(r => String(r.qq)))
        const cursor = await readCursor(day).catch(() => '')
        logger?.mark(`${LOG_PREFIX}[签到] ${name}续跑：跳过已完成 ${prior.length} 人${cursor ? `（上次断在 ${cursor}）` : ''}`)
      }
    }

    // 签到范围：机器人所在全部群的成员 ∪ 全部好友。
    // 取不到（群列表为空 / 全部群取成员表失败 / 并集为空）时 scope 为 null，本轮不过滤。
    // 启动补签（strictScope）不能直接吃连接初期的残缺名单：用适配器实时接口等可信范围，
    // 超时后按既定策略回退全量，只记 warn，不再用 stdin 那种假范围过滤。
    let scope = null
    if (config.scopeFilter !== false) {
      if (strictScope) {
        const waitMs = Math.max(0, Number(scopeWaitMs) || 0)
        const pollMs = Math.max(1, Number(scopePollMs) || ADAPTER_POLL_MS)
        const deadline = Date.now() + waitMs
        let lastError = null
        let resolved = false
        let waiting = false
        for (;;) {
          try {
            scope = await collectScope({ strict: true })
            resolved = true
            break
          } catch (err) {
            lastError = err
            if (!waiting) {
              waiting = true
              logger?.mark(`${LOG_PREFIX}[签到][范围] 启动补签等待可信范围：${err.message}`)
            }
            const left = deadline - Date.now()
            if (left <= 0) break
            await sleep(Math.min(pollMs, left))
          }
        }
        if (!resolved) {
          logger?.warn(`${LOG_PREFIX}[签到][范围] 启动补签等不到可信范围（${lastError?.message || '未知原因'}），回退为全量（不过滤范围）`)
          scope = null
        }
      } else {
        try {
          scope = await collectScope()
        } catch (err) {
          logger?.warn(`${LOG_PREFIX}[签到] 取签到范围失败，本轮不按范围过滤: ${err.message}`)
        }
      }
      if (scope) {
        logger?.mark(
          `${LOG_PREFIX}[签到][范围] 群=${scope.groups}（取到 ${scope.memberGroups}）好友=${scope.friends} 并集=${scope.reachable.size}` +
          (scope.failed.length ? ` 失败群=${scope.failed.length}` : '') +
          (scope.adapters?.length ? ` 来源=${scope.adapters.join(',')}` : '')
        )
      }
    }

    // 离群凭证体检：只在定时任务里做（手动批量不重复报），只读库与文件，不发请求
    let orphan = null
    if (scope?.complete && reason === 'cron') {
      try {
        orphan = await scanOrphans(scope.reachable)
        if (orphan.ok && orphan.users) {
          logger?.mark(`${LOG_PREFIX}[签到][离群] users=${orphan.users} accounts=${orphan.accounts}`)
        }
      } catch (err) {
        logger?.warn(`${LOG_PREFIX}[签到] 离群凭据体检失败: ${err.message}`)
      }
    }

    logger?.mark(`${LOG_PREFIX}[签到] ${name}开始`)
    let count = 0
    let warned = false
    const results = await runAll({
      config,
      scope,
      skipQq,
      onUserStart: cumulative
        ? qq => setCursor(day, qq).catch(() => {})
        : null,
      onUser: cumulative
        ? r => saveResult(day, r).catch(err => logger?.warn(`${LOG_PREFIX}[签到] 结果落盘失败 qq=${r?.qq}: ${err.message}`))
        : null,
      onStart: async total => {
        count = total
        if (!total || silent) return
        if (onStart) {
          await onStart(total)
          return
        }
        warned = await notifyStart(total, config)
      }
    })

    if (!count) logger?.info(`${LOG_PREFIX}[签到] 没有可签到的账号（无 CK 或已完成），本次结束`)
    else if (!silent && !onStart && !warned) logger?.warn(`${LOG_PREFIX}[签到] 开始通知未发出（目标不可用）`)

    // 断点续跑：报告用「当日累计」，这次只跑了剩下的人
    const merged = cumulative ? mergeSigninResults(prior, results) : results
    if (cumulative && results.length) {
      logger?.info(`${LOG_PREFIX}[签到] ${name}：本次新跑 ${results.length} 人，当日累计 ${merged.length} 人`)
    }

    if (silent) logResults(merged)
    else if (merged.length) await sendReports(merged, config, { orphan })

    // 只有「全部候选都被覆盖」才算当天完成：没范围过滤（全量扫库）或范围完整。
    // 部分群/好友没读到时本轮可以继续签，但不写 done，留给下一次启动补跑。
    const scopeIncomplete = scope !== null && scope.complete !== true
    if (scopeIncomplete) {
      logger?.warn(`${LOG_PREFIX}[签到] ${name}范围不完整（群 ${scope.memberGroups}/${scope.groups}），不写当日完成标记`)
    } else {
      await markDone(signinDay(), { reason, count, total: merged.length })
    }
    logger?.mark(`${LOG_PREFIX}[签到] ${name}结束：本次 ${count} 个账号，累计 ${merged.length} 人`)
    return { ok: true, count, fresh: results.length, results: merged }
  } catch (err) {
    logger?.error(`${LOG_PREFIX}[签到] ${name}异常: ${err.message}`)
    return { ok: false, count: 0, results: [], error: err.message }
  } finally {
    releaseBatch()
  }
}
