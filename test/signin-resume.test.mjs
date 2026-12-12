/**
 * 签到断点重跑（modules/startup/tasks/signinResume.js + modules/signin/state.js）
 *
 * 判定「今天错过了」的口径：问 node-schedule 下一次触发是不是还落在今天。
 * 覆盖：
 * - 未到计划点 / 已过计划点 / 一天多次触发 / cron 非法 / 取不到下次触发
 * - 开关（resumeMissed / enable）、当天已跑过（done 标记）、适配器未就绪
 * - 补跑参数：静默、非阻塞拿锁、reason=resume
 */
import path from 'node:path'
import { importMod, installFrameworkStubs, checker, tmpDir } from './_helper.mjs'

process.env.AXIU_DB_STORAGE = path.join(tmpDir, 'signin-resume.db')
process.env.AXIU_CONFIG_DIR = path.join(tmpDir, 'signin-resume-cfg')

installFrameworkStubs()
const { check, finish } = checker()

const { missedToday, resumeMissedSignin } = await importMod('modules/startup/tasks/signinResume.js')
const state = await importMod('modules/signin/state.js')

/** 伪造 node-schedule 的 scheduleJob：只提供 nextInvocation / cancel */
const jobAt = date => () => ({
  nextInvocation: () => (date ? new Date(date) : null),
  cancel: () => {}
})
const throwingJob = () => { throw new Error('invalid cron') }

console.log('=== missedToday ===')
{
  const now = new Date(2026, 11, 9, 3, 0, 0) // 本地 12-09 03:00
  check('计划点还没到 → 不补', missedToday({ cron: '0 0 5 * * ?', now, createJob: jobAt(new Date(2026, 11, 9, 5, 0, 0)) }) === false)
  check('计划点已过（下次落到明天）→ 补', missedToday({ cron: '0 0 5 * * ?', now, createJob: jobAt(new Date(2026, 11, 10, 5, 0, 0)) }) === true)

  const now6 = new Date(2026, 11, 9, 6, 0, 0)
  check('一天多次触发不补（下次还在今天）', missedToday({ cron: '0 */30 * * * ?', now: now6, createJob: jobAt(new Date(2026, 11, 9, 6, 30, 0)) }) === false)

  // 锅巴模板默认给的是 7 段（带年份位），框架注册时会截到 6 段；判定也必须同样截，
  // 否则 node-schedule 会返回一个没有 nextInvocation 的 job，补跑永远不触发（2026-12-13 现场）
  const seven = '0 0 5 * * ? *'
  let seen = ''
  const capAt = date => cron => { seen = cron; return { nextInvocation: () => new Date(date), cancel: () => {} } }
  const capNow = missedToday({ cron: seven, now: new Date(2026, 11, 9, 6, 0, 0), createJob: capAt(new Date(2026, 11, 10, 5, 0, 0)) })
  check('7 段 cron 在交给调度前被截成 6 段（与框架注册口径一致）', seen === '0 0 5 * * ?', '实际传入: ' + seen)
  check('7 段 cron 截断后照常判定：计划点已过 → 补', capNow === true)
  seen = ''
  const capNotYet = missedToday({ cron: seven, now: new Date(2026, 11, 9, 3, 0, 0), createJob: capAt(new Date(2026, 11, 9, 5, 0, 0)) })
  check('7 段 cron 计划点还没到 → 不补', capNotYet === false && seen === '0 0 5 * * ?', String(capNotYet))

  check('cron 非法时不动', missedToday({ cron: 'not-a-cron', now, createJob: throwingJob }) === false)
  check('取不到下次触发时不动', missedToday({ cron: '0 0 5 * * ?', now, createJob: jobAt(null) }) === false)
  check('没配 cron 时不动', missedToday({ cron: '', now, createJob: jobAt(new Date(2026, 11, 10, 5, 0, 0)) }) === false)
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
  const missedJob = jobAt(new Date(2026, 11, 11, 5, 0, 0))
  const waitOk = async () => true
  const waitNo = async () => false

  const base = { enable: true, schedule: '0 0 5 * * ?', resumeMissed: true }

  check('开关关闭直接跳过', (await resumeMissedSignin({ config: { ...base, resumeMissed: false }, now })).skipped === 'disabled')
  check('签到总开关关闭跳过', (await resumeMissedSignin({ config: { ...base, enable: false }, now })).skipped === 'signin-disabled')

  await state.markDone(day, { reason: 'cron', count: 1 })
  check('当天已跑过 → 不补', (await resumeMissedSignin({ config: base, now, createJob: missedJob, waitForAdapter: waitOk })).skipped === 'done')
  await globalThis.redis.del(state.stateKey(day))

  check('还没到计划点 → 不补', (await resumeMissedSignin({
    config: base, now, waitForAdapter: waitOk,
    createJob: jobAt(new Date(2026, 11, 10, 23, 0, 0))
  })).skipped === 'not-missed')

  check('适配器没就绪 → 放弃', (await resumeMissedSignin({ config: base, now, createJob: missedJob, waitForAdapter: waitNo })).skipped === 'no-adapter')

  let called = null
  const ok = await resumeMissedSignin({
    config: base,
    now,
    createJob: missedJob,
    waitForAdapter: waitOk,
    runBatch: async args => { called = args; return { ok: true, count: 7, results: [] } }
  })
  check('错过且适配器就绪 → 补跑', ok.ok === true && ok.count === 7, JSON.stringify(ok))
  check('补跑是静默的', called?.silent === true, JSON.stringify(called))
  check('补跑用 resume 标记', called?.reason === 'resume', String(called?.reason))
  check('补跑不排队等锁（非阻塞）', called?.lock === 'try', String(called?.lock))

  const busy = await resumeMissedSignin({
    config: base, now, createJob: missedJob, waitForAdapter: waitOk,
    runBatch: async () => ({ ok: false, skipped: 'busy', count: 0, results: [] })
  })
  check('批量锁被占用时记为跳过', busy.skipped === 'busy', JSON.stringify(busy))
}

finish()
