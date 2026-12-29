/**
 * 批量签到编排（modules/signin/batch.js）
 *
 * 覆盖：
 * - 三个入口共用一条链：disabled / 锁被占 / 正常跑完
 * - 跑完写当天 done 标记（断点重跑的依据），异常不写
 * - 批量层不自己判重：当天已跑过仍可手动再跑（#全部签到 不受 done 拦截）
 * - 断点续跑：崩了一半时已完成的逐人结果落 Redis，续跑跳过他们，报告按当日累计出
 * - 手动 `#全部签到` 是「本轮」口径：不跳过、不合并
 * - 启动补签 strictScope：忽略 stdin、等真实适配器就绪，超时回退全量；范围不完整不写 done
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

console.log('=== strictScope：忽略 stdin，等真实适配器 ===')
{
  const prevBot = globalThis.Bot
  const clearDay = () => globalThis.redis.del(state.stateKey(day), state.resultsKey(day), state.cursorKey(day))
  try {
    await clearDay()
    let groupCalls = 0
    const qq = {
      adapter: { id: 'QQ' },
      gl: new Map(),
      fl: new Map(),
      gml: new Map(),
      async getGroupList () {
        groupCalls++
        if (groupCalls < 3) throw new Error('QQ 尚未就绪')
        return [111]
      },
      async getFriendList () { return ['9'] },
      pickGroup: () => ({ getMemberMap: async () => new Map([[2, {}]]) })
    }
    globalThis.Bot = { bots: { stdin: { adapter: { id: 'stdin' } }, 10000: qq } }
    let seenScope = null
    const res = await runBatchSignin({
      config: { enable: true },
      reason: 'resume',
      silent: true,
      lock: 'try',
      strictScope: true,
      scopeWaitMs: 300,
      scopePollMs: 5,
      signAllUsers: async ({ scope, onStart }) => {
        seenScope = scope
        await onStart(1)
        return [{ qq: '2', games: {}, bbs: null, cloud: null }]
      }
    })
    check('等真实适配器的实时名单就绪后才开始', res.ok === true && seenScope?.reachable.has('2') && groupCalls === 3,
      JSON.stringify({ ok: res.ok, groupCalls, reachable: seenScope && [...seenScope.reachable] }))
    check('stdin 假 bot 不进入范围', !!seenScope && !seenScope.reachable.has('stdin'))
    check('可信范围跑完写 done', (await state.isDone(day)) === true)

    await clearDay()
    let attempts = 0
    const notReady = {
      adapter: { id: 'QQ' },
      async getGroupList () { attempts++; throw new Error('QQ 未就绪') },
      async getFriendList () { return [] }
    }
    globalThis.Bot = { bots: { stdin: { adapter: { id: 'stdin' } }, 10000: notReady } }
    let fallbackScope = 'unset'
    const fallback = await runBatchSignin({
      config: { enable: true },
      reason: 'resume',
      silent: true,
      lock: 'try',
      strictScope: true,
      scopeWaitMs: 30,
      scopePollMs: 5,
      signAllUsers: async ({ scope, onStart }) => {
        fallbackScope = scope
        await onStart(1)
        return [{ qq: '3', games: {}, bbs: null, cloud: null }]
      }
    })
    check('等不到可信范围时超时回退全量（scope=null）', fallback.ok === true && fallbackScope === null && attempts >= 2,
      JSON.stringify({ ok: fallback.ok, scope: fallbackScope, attempts }))
    check('回退全量也算跑完，写 done', (await state.isDone(day)) === true)

    await clearDay()
    const partial = {
      adapter: { id: 'QQ' },
      gl: new Map([[1, {}], [2, {}]]),
      fl: new Map(),
      gml: new Map(),
      pickGroup: gid => ({
        async getMemberMap () {
          if (gid === 2) throw new Error('群 2 成员表不可用')
          return new Map([[5, {}]])
        }
      })
    }
    globalThis.Bot = { bots: { 10000: partial } }
    let partialScope = null
    const partialRes = await runBatchSignin({
      config: { enable: true },
      reason: 'cron',
      lock: 'try',
      signAllUsers: async ({ scope, onStart }) => {
        partialScope = scope
        await onStart(1)
        return [{ qq: '5', games: {}, bbs: null, cloud: null }]
      }
    })
    check('范围部分失败时仍按已读到的范围跑', partialRes.ok === true && partialScope?.complete === false && partialScope.memberGroups === 1,
      JSON.stringify({ ok: partialRes.ok, complete: partialScope?.complete, memberGroups: partialScope?.memberGroups }))
    check('范围不完整不写 done（下次启动可补）', (await state.isDone(day)) === false)
  } finally {
    globalThis.Bot = prevBot
  }
}

finish()
