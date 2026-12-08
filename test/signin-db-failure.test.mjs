/**
 * 用户表读不出来 ≠ 没有用户（modules/signin/runner.js / batch.js / 启动补跑）
 *
 * 覆盖：
 * - `signAllUsers` 在 `UserDB.findAll()` 抛错时抛出「读取用户表失败」，不再静默返回 `[]`
 * - 批量层把这次失败记成 ok:false，**不写当日 done 标记**（当天还能补跑）
 * - 启动补跑失败时记 warn 并返回 ok:false，不谎报「补跑结束」
 * - 对照组：真的空表仍正常结束并写 done（修失败判定不许把正常空跑也挡掉）
 */
import fs from 'node:fs'
import { importMod, installFrameworkStubs, checker, tmpFile } from './_helper.mjs'

const dbFile = tmpFile('signin-db-failure.db')
fs.rmSync(dbFile, { force: true })
process.env.AXIU_DB_STORAGE = dbFile

installFrameworkStubs()
const { check, finish } = checker()

const warns = []
globalThis.logger.warn = (...args) => warns.push(args.join(' '))

const { signAllUsers } = await importMod('modules/signin/runner.js')
const { runBatchSignin } = await importMod('modules/signin/batch.js')
const { resumeMissedSignin } = await importMod('modules/startup/tasks/signinResume.js')
const state = await importMod('modules/signin/state.js')
const { UserDB } = await importMod('model/db/index.js')

const day = state.signinDay()
const quietConfig = {
  games: { gs: false, sr: false, zzz: false },
  bbs: { enable: false },
  cloud: { genshin: false },
  pace: false
}

const realFindAll = UserDB.findAll
/** 模拟数据库故障：读用户表直接抛错 */
const breakDb = () => { UserDB.findAll = async () => { throw new Error('SQLITE_BUSY: database is locked') } }
const fixDb = () => { UserDB.findAll = realFindAll }

console.log('=== 取数入口：读库失败要抛错 ===')
{
  breakDb()
  let err = null
  try {
    await signAllUsers({ config: quietConfig, delayMs: 0 })
  } catch (e) { err = e }
  fixDb()
  check('抛错而不是返回空数组', !!err, String(err))
  check('错误文案点明读库失败', /读取用户表失败/.test(err?.message || ''), String(err?.message))
  check('原始原因一并带出', /SQLITE_BUSY/.test(err?.message || ''), String(err?.message))
}

console.log('=== 批量层：失败不写 done ===')
{
  breakDb()
  const res = await runBatchSignin({ config: { enable: true }, reason: 'cron', lock: 'try' })
  fixDb()
  check('整轮记为失败', res.ok === false, JSON.stringify(res))
  check('原因透出到返回值', /读取用户表失败/.test(res.error || ''), String(res.error))
  check('没有写当日 done 标记（还能补跑）', (await state.isDone(day)) === false, JSON.stringify(await state.readState(day)))
  check('也没有产生逐人结果', (await state.readResults(day)).length === 0)
}

console.log('=== 启动补跑：失败不谎报结束 ===')
{
  warns.length = 0
  const now = new Date()
  const res = await resumeMissedSignin({
    config: { enable: true, schedule: '0 0 5 * * ?' },
    now,
    createJob: () => ({ nextInvocation: () => new Date(now.getTime() + 24 * 3600 * 1000), cancel: () => {} }),
    waitForAdapter: async () => true,
    runBatch: async () => ({ ok: false, count: 0, results: [], error: '读取用户表失败: SQLITE_BUSY' })
  })
  check('补跑返回失败', res.ok === false && /读取用户表失败/.test(res.error || ''), JSON.stringify(res))
  check('日志写明今天仍算未完成', warns.some(t => /补跑失败/.test(t) && /未完成/.test(t)), warns.join(' | '))
  check('仍然没有 done 标记', (await state.isDone(day)) === false)
}

console.log('=== 对照组：真的空表照常结束 ===')
{
  const res = await runBatchSignin({ config: { enable: true }, reason: 'cron', lock: 'try' })
  check('空表正常结束', res.ok === true && res.count === 0, JSON.stringify(res))
  check('空表写 done', (await state.isDone(day)) === true)

  const again = await resumeMissedSignin({
    config: { enable: true },
    createJob: () => { throw new Error('当天已完成时不该算 cron') },
    waitForAdapter: async () => true,
    runBatch: async () => { throw new Error('当天已完成时不该补跑') }
  })
  check('当天已完成后补跑直接跳过', again.skipped === 'done', JSON.stringify(again))
}

finish()
