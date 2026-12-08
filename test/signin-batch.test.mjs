/**
 * 批量签到编排（modules/signin/batch.js）
 *
 * 覆盖：
 * - 三个入口共用一条链：disabled / 锁被占 / 正常跑完
 * - 跑完写当天 done 标记（断点重跑的依据），异常不写
 * - 批量层不自己判重：当天已跑过仍可手动再跑（#全部签到 不受 done 拦截）
 * - 断点续跑：崩了一半时已完成的逐人结果落 Redis，续跑跳过他们，报告按当日累计出
 * - 手动 `#全部签到` 是「本轮」口径：不跳过、不合并
 */
import path from 'node:path'
import { importMod, installFrameworkStubs, checker, tmpDir } from './_helper.mjs'

process.env.AXIU_DB_STORAGE = path.join(tmpDir, 'signin-batch.db')

installFrameworkStubs()
const { check, finish } = checker()

const { runBatchSignin, mergeSigninResults } = await importMod('modules/signin/batch.js')
const state = await importMod('modules/signin/state.js')
const lock = await importMod('modules/signin/lock.js')

const day = state.signinDay()

console.log('=== 开关与锁 ===')
{
  const off = await runBatchSignin({ config: { enable: false }, reason: 'cron', lock: 'try' })
  check('签到关闭时不动', off.skipped === 'disabled' && off.count === 0, JSON.stringify(off))

  lock.tryAcquireBatch('other')
  const busy = await runBatchSignin({ config: { enable: true }, reason: 'manual', lock: 'try' })
  lock.releaseBatch()
  check('锁被占时直接放弃', busy.skipped === 'busy', JSON.stringify(busy))
}

console.log('=== 空用户表跑完也记账 ===')
{
  const res = await runBatchSignin({ config: { enable: true }, reason: 'cron', lock: 'try' })
  check('空库也正常结束', res.ok === true && res.count === 0 && Array.isArray(res.results), JSON.stringify(res))
  check('跑完写当天 done 标记', (await state.isDone(day)) === true)
  const raw = await state.readState(day)
  check('标记带上入口', raw?.reason === 'cron', JSON.stringify(raw))
}

console.log('=== 批量层不自己判重 ===')
{
  const again = await runBatchSignin({ config: { enable: true }, reason: 'manual', lock: 'try' })
  check('当天已 done 仍可再跑（判重在启动层）', again.ok === true, JSON.stringify(again))
}

console.log('=== 补跑入口 ===')
{
  const res = await runBatchSignin({ config: { enable: true }, reason: 'resume', silent: true, lock: 'try' })
  check('静默补跑也能跑完', res.ok === true, JSON.stringify(res))
  const raw = await state.readState(day)
  check('标记记成 resume', raw?.reason === 'resume', JSON.stringify(raw))
}


console.log('=== 断点续跑：崩了一半怎么接着跑 ===')
{
  // 第一轮：3 个人，做完第 1 个就崩（模拟 kill / 断电）
  const crash = await runBatchSignin({
    config: { enable: true },
    reason: 'cron',
    lock: 'try',
    signAllUsers: async ({ onStart, onUserStart, onUser }) => {
      await onStart(3)
      await onUserStart('111')
      await onUser({ qq: '111', games: {}, bbs: { status: 'ok' }, cloud: { status: 'skipped' } })
      throw new Error('killed')
    }
  })
  check('崩溃时整轮记为失败', crash.ok === false && /killed/.test(crash.error || ''), JSON.stringify(crash))
  check('已完成的那个已落盘', (await state.readResults(day)).map(r => r.qq).join(',') === '111')
  check('断点游标记住了当前人', (await state.readCursor(day)) === '111')

  // 第二轮（启动补跑）：应该跳过 111，只跑剩下的
  let seenSkip = null
  const resumed = await runBatchSignin({
    config: { enable: true },
    reason: 'resume',
    silent: true,
    lock: 'try',
    signAllUsers: async ({ onStart, onUserStart, onUser, skipQq }) => {
      seenSkip = skipQq
      await onStart(2)
      for (const qq of ['222', '333']) {
        await onUserStart(qq)
        await onUser({ qq, games: {}, bbs: { status: 'already' }, cloud: { status: 'skipped' } })
      }
      return [{ qq: '222', games: {}, bbs: { status: 'already' }, cloud: { status: 'skipped' } },
        { qq: '333', games: {}, bbs: { status: 'failed' }, cloud: { status: 'skipped' } }]
    }
  })
  check('续跑把已完成的人传给筛选', seenSkip instanceof Set && seenSkip.has('111') && seenSkip.size === 1,
    String(seenSkip && [...seenSkip]))
  check('本次只跑剩下的人', resumed.fresh === 2, String(resumed.fresh))
  check('报告口径是当日累计', resumed.results.length === 3, String(resumed.results.length))
  check('累计结果里含崩溃前那个人',
    (await state.readResults(day)).map(r => r.qq).join(',') === '111,222,333')
}

console.log('=== 合并规则 ===')
{
  const merged = mergeSigninResults(
    [{ qq: '1', bbs: { status: 'failed' } }, { qq: '2', bbs: { status: 'ok' } }],
    [{ qq: '2', bbs: { status: 'already' } }, { qq: '3' }]
  )
  check('同一个人以后写的为准', merged.length === 3 && merged.find(r => r.qq === '2').bbs.status === 'already',
    JSON.stringify(merged))
  check('新增的人追加进来', merged.some(r => r.qq === '3'))
}

console.log('=== 手动 #全部签到 是本轮口径 ===')
{
  let manualSkip = 'unset'
  const manual = await runBatchSignin({
    config: { enable: true },
    reason: 'manual',
    lock: 'try',
    signAllUsers: async ({ onStart, skipQq }) => {
      manualSkip = skipQq
      await onStart(1)
      return [{ qq: '222', games: {}, bbs: { status: 'ok' }, cloud: { status: 'skipped' } }]
    }
  })
  check('手动不跳过任何人', manualSkip === null, String(manualSkip))
  check('手动报告只算本轮', manual.results.length === 1, String(manual.results.length))
}

finish()
