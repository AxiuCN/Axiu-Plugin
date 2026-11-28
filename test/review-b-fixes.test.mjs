/**
 * 外部审查 B 组（3 项）的回归
 *
 * - #1 每次加群申请都 `new` 一次插件实例（框架 `loader.js:293`），构造函数里建 chokidar 监听器会累积
 * - #3 `#注册本群/所有群签到`：无 stoken 的成员空等随机延迟、被计为失败；跨群重复处理
 * - #2 定时签到与用户命令共用一把全局布尔锁，拿不到就整天跳过
 */
import fs from 'node:fs'
import path from 'node:path'
import { checker, importMod, installFrameworkStubs, pluginRoot } from './_helper.mjs'

const store = installFrameworkStubs()
globalThis.plugin = class { constructor (cfg = {}) { Object.assign(this, cfg) } }

const { default: stokenStore } = await importMod('model/stokenStore.js')
const {
  registerGroupMembers,
  tryAcquireBatchLock,
  releaseBatchLock,
  acquireBatchLockWaiting,
  tryAcquireUserLock,
  releaseUserLock,
  isBatchRunning
} = await importMod('modules/mysSignin/signinManager.js')

const { check, finish } = checker()

console.log('=== #3 无 stoken 的成员：直接跳过、不计失败、不空等 ===')
{
  const raw = stokenStore.getUserStoken
  stokenStore.getUserStoken = async () => ({})
  try {
    const t0 = Date.now()
    const r = await registerGroupMembers(['10001', '10002', '10003'])
    const cost = Date.now() - t0
    check('无 stoken 的成员计入 skipped', r.skipped === 3, JSON.stringify(r))
    check('不再被计为注册失败（旧实现 failed=3）', r.failed.length === 0, JSON.stringify(r.failed))
    check('没有真实注册成功的成员时 ok 为 false', r.ok === false, String(r.ok))
    // 旧实现每个成员 await randomDelay(1000, 3000)，3 个至少 3 秒
    check('没有白白等待随机延迟', cost < 800, `${cost}ms`)
  } finally {
    stokenStore.getUserStoken = raw
  }
}

console.log('\n=== #3 跨群去重：同一 QQ 只处理一次 ===')
{
  const raw = stokenStore.getUserStoken
  stokenStore.getUserStoken = async () => ({})
  try {
    const seen = new Set()
    const first = await registerGroupMembers(['10001', '10002'], seen)
    const second = await registerGroupMembers(['10002', '10003'], seen)
    check('第一个群处理 2 人', first.total === 2, JSON.stringify(first))
    check('第二个群只处理未出现过的 1 人（旧实现会重复处理 10002）', second.total === 1, JSON.stringify(second))
    check('全局已记录 3 个 QQ', seen.size === 3, [...seen].join(','))
  } finally {
    stokenStore.getUserStoken = raw
  }
}

console.log('\n=== #2 单用户锁与批量锁分开 ===')
{
  check('同一用户不可重入', tryAcquireUserLock('1') === true && tryAcquireUserLock('1') === false)
  check('不同用户互不影响', tryAcquireUserLock('2') === true)
  check('用户持锁不妨碍批量任务（旧实现会被卡住）', tryAcquireBatchLock() === true)
  check('批量任务在跑时单用户命令让路', tryAcquireUserLock('3') === false)
  check('isBatchRunning 反映批量状态', isBatchRunning() === true)
  releaseBatchLock()
  check('批量结束后单用户可拿锁', tryAcquireUserLock('3') === true)
  releaseUserLock('1'); releaseUserLock('2'); releaseUserLock('3')
  check('释放后同一用户可再次拿锁', tryAcquireUserLock('1') === true && (releaseUserLock('1'), true))
}

console.log('\n=== #2 定时任务拿不到锁时排队等待，而不是整天跳过 ===')
{
  const t0 = Date.now()
  const got = await acquireBatchLockWaiting(300, 50)
  check('空闲时立即拿到', got === true && Date.now() - t0 < 200, `${Date.now() - t0}ms`)
  releaseBatchLock()

  tryAcquireBatchLock()
  const t1 = Date.now()
  const got2 = await acquireBatchLockWaiting(250, 50)
  const waited = Date.now() - t1
  check('被占用时确实等待后放弃（旧实现 0ms 直接返回）', got2 === false && waited >= 200, `${waited}ms`)
  releaseBatchLock()
  check('释放后恢复可用', tryAcquireBatchLock() === true && (releaseBatchLock(), true))
}

console.log('\n=== #2 命令侧接线：用户锁 / 批量锁 / 定时排队 ===')
{
  const src = fs.readFileSync(path.join(pluginRoot, 'apps/mysSignin.js'), 'utf8')
  check('不再引用旧的全局锁', !src.includes('tryAcquireAutoSignin'))
  check('用户命令走按 QQ 的锁', /tryAcquireUserLock\(e\.user_id\)/.test(src))
  check('批量命令走批量锁', /tryAcquireBatchLock\(\)/.test(src))
  check('定时任务排队等锁而不是直接返回', /acquireBatchLockWaiting\(\)/.test(src))
}

console.log('\n=== #1 入群审核的配置与监听器只在模块级建一次 ===')
{
  const { autoGroupApprove } = await importMod('apps/autoGroupApprove.js')
  const state = globalThis.__axiuGroupApproveState
  check('状态挂在 globalThis（热重载也能复用）', !!state, String(state))
  check('模块加载时就启了监听器', !!state?.watcher, String(state?.watcher))

  const w1 = state?.watcher
  // 框架对 accept 插件每个事件 new 一次实例
  new autoGroupApprove()
  new autoGroupApprove()
  new autoGroupApprove()
  check('反复实例化不会新建监听器（旧实现每个实例一个）', !!w1 && state?.watcher === w1)
  check('构造函数里不再有 _watchGroupConfig 方法', typeof new autoGroupApprove()._watchGroupConfig === 'undefined')
}

finish()