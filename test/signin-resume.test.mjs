/**
 * 签到断点重跑（modules/startup/tasks/signinResume.js + modules/signin/state.js）
 *
 * 用本机时间和框架调度器的实际解析器检查当天是否已有计划且没有剩余计划。
 * 覆盖：
 * - 未到计划点 / 已过计划点 / 一天多次触发 / cron 非法 / 取不到下次触发
 * - 开关（resumeMissed / enable）、当天已跑过（done 标记）
 * - 补跑参数：静默、非阻塞拿锁、reason=resume
 * - waitForAdapter 排除 stdin 假 bot
 */
import path from 'node:path'
import { importMod, installFrameworkStubs, checker, tmpDir } from './_helper.mjs'

process.env.AXIU_DB_STORAGE = path.join(tmpDir, 'signin-resume.db')
process.env.AXIU_CONFIG_DIR = path.join(tmpDir, 'signin-resume-cfg')

installFrameworkStubs()
const { check, finish } = checker()

const { missedToday, resumeMissedSignin } = await importMod('modules/startup/tasks/signinResume.js')
const { waitForAdapter } = await importMod('modules/startup/adapter.js')
const state = await importMod('modules/signin/state.js')

console.log('=== missedToday ===')
{
  const tue = new Date(2026, 11, 15, 12)
  const mon = new Date(2026, 11, 14, 12)
  const early = new Date(2026, 11, 15, 3)
  const midnight = new Date(2026, 11, 1)
  for (const [label, cron, now, expected] of [
    ['计划点还没到 → 不补', '0 0 5 * * ?', early, false],
    ['当天计划已过 → 补', '0 0 5 * * ?', tue, true],
    ['当天仍有下一次 → 不补', '0 */30 * * * ?', tue, false],
    ['七段 cron 去年份后正常判定已过计划', '0 0 5 * * ? *', tue, true],
    ['七段 cron 计划点还没到 → 不补', '0 0 5 * * ? *', early, false],
    ['每周一的计划，周二不补', '0 0 8 ? * 1', tue, false],
    ['每周一的计划，周一已过计划点 → 补', '0 0 8 ? * 1', mon, true],
    ['五段周计划，周二不补', '0 8 * * 1', tue, false],
    ['五段周计划，周一已过计划点 → 补', '0 8 * * 1', mon, true],
    ['每月一号的计划，月中不补', '0 0 0 1 * ?', tue, false],
    ['月初零点任务在准点也能识别', '0 0 0 1 * ?', midnight, true],
    ['月末任务在当月没有 31 日时不补', '0 0 8 31 * ?', new Date(2026, 10, 30, 12), false],
    ['cron 非法时不动', 'not-a-cron', tue, false],
    ['日期不存在时不动', '0 0 0 31 2 ?', tue, false],
    ['没配 cron 时不动', '', tue, false]
  ]) {
    check(label, missedToday({ cron, now }) === expected, cron)
  }
}

console.log('=== 状态标记 ===')
{
  const day = '2026-12-09'
  check('默认没有 done 标记', (await state.isDone(day)) === false)
  await state.markDone(day, { reason: 'cron', count: 3 })
  check('写入后可读到 done', (await state.isDone(day)) === true)
  const raw = await state.readState(day)
  check('记录里带上轮信息', raw?.reason === 'cron' && raw?.count === 3, JSON.stringify(raw))
}

console.log('=== resumeMissedSignin ===')
{
  const now = new Date(2026, 11, 10, 6, 0, 0)
  const day = state.signinDay(now)

  const base = { enable: true, schedule: '0 0 5 * * ?', resumeMissed: true }

  check('开关关闭直接跳过', (await resumeMissedSignin({ config: { ...base, resumeMissed: false }, now })).skipped === 'disabled')
  check('签到总开关关闭跳过', (await resumeMissedSignin({ config: { ...base, enable: false }, now })).skipped === 'signin-disabled')

  await state.markDone(day, { reason: 'cron', count: 1 })
  check('当天已跑过 → 不补', (await resumeMissedSignin({ config: base, now })).skipped === 'done')
  await globalThis.redis.del(state.stateKey(day))

  for (const [label, schedule] of [['当天还没到计划点', '0 0 23 * * ?'], ['当天没有计划', '0 0 8 ? * 1']]) {
    let ran = false
    const res = await resumeMissedSignin({
      config: { ...base, schedule }, now,
      runBatch: async () => { ran = true; return { ok: true, count: 0, results: [] } }
    })
    check(label + ' → 不启动补跑', res.skipped === 'not-missed' && !ran)
  }

  let called = null
  const ok = await resumeMissedSignin({
    config: base,
    now,
    runBatch: async args => { called = args; return { ok: true, count: 7, results: [] } }
  })
  check('错过计划 → 补跑', ok.ok === true && ok.count === 7, JSON.stringify(ok))
  check('补跑是静默的', called?.silent === true, JSON.stringify(called))
  check('补跑用 resume 标记', called?.reason === 'resume', String(called?.reason))
  check('补跑不排队等锁（非阻塞）', called?.lock === 'try', String(called?.lock))
  check('补跑要求批量层等可信范围', called?.strictScope === true, String(called?.strictScope))

  const busy = await resumeMissedSignin({
    config: base, now,
    runBatch: async () => ({ ok: false, skipped: 'busy', count: 0, results: [] })
  })
  check('批量锁被占用时记为跳过', busy.skipped === 'busy', JSON.stringify(busy))
}

console.log('=== waitForAdapter 只认真实适配器 ===')
{
  const prev = globalThis.Bot
  globalThis.Bot = { bots: { stdin: { adapter: { id: 'stdin' } } } }
  check('只有 stdin 假 bot 不算就绪', (await waitForAdapter({ timeoutMs: 25, intervalMs: 5 })) === false)
  globalThis.Bot = {
    bots: {
      stdin: { adapter: { id: 'stdin' } },
      10000: { adapter: { id: 'QQ' } }
    }
  }
  check('有真实适配器即就绪', (await waitForAdapter({ timeoutMs: 25, intervalMs: 5 })) === true)
  globalThis.Bot = prev
}

finish()
