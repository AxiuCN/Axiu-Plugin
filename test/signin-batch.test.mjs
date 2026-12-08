/**
 * 批量签到编排（modules/signin/batch.js）
 *
 * 覆盖：
 * - 三个入口共用一条链：disabled / 锁被占 / 正常跑完
 * - 跑完写当天 done 标记（断点重跑的依据），异常不写
 * - 批量层不自己判重：当天已跑过仍可手动再跑（#全部签到 不受 done 拦截）
 */
import path from 'node:path'
import { importMod, installFrameworkStubs, checker, tmpDir } from './_helper.mjs'

process.env.AXIU_DB_STORAGE = path.join(tmpDir, 'signin-batch.db')

installFrameworkStubs()
const { check, finish } = checker()

const { runBatchSignin } = await importMod('modules/signin/batch.js')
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

finish()
