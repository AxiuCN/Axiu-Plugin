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
const lock = await importMod('modules/signin/lock.js')

const { check, finish } = checker()

console.log('=== 签到锁：单用户锁与批量锁分开，让路方向单向 ===')
{
  check('同一用户不可重入', lock.tryAcquireUser('1') === true && lock.tryAcquireUser('1') === false)
  check('不同用户互不影响', lock.tryAcquireUser('2') === true)
  check('用户持锁不妨碍批量任务', lock.tryAcquireBatch('manual') === true)
  check('批量任务在跑时单用户让路', lock.tryAcquireUser('3') === false)
  check('batchBusy 反映批量状态', lock.batchBusy() === true)
  lock.releaseBatch()
  check('批量结束后单用户可拿锁', lock.tryAcquireUser('3') === true)
  lock.releaseUser('1'); lock.releaseUser('2'); lock.releaseUser('3')
  check('释放后可再次拿锁', lock.tryAcquireUser('1') === true && (lock.releaseUser('1'), true))
}

console.log('=== 定时任务拿不到锁时排队等待，而不是整天跳过 ===')
{
  const t0 = Date.now()
  const got = await lock.acquireBatchWaiting('cron', 300, 50)
  check('空闲时立即拿到', got === true && Date.now() - t0 < 200, `${Date.now() - t0}ms`)
  lock.releaseBatch()

  lock.tryAcquireBatch('busy')
  const t1 = Date.now()
  const got2 = await lock.acquireBatchWaiting('cron', 250, 50)
  const waited = Date.now() - t1
  check('被占用时确实等待后放弃', got2 === false && waited >= 200, `${waited}ms`)
  lock.releaseBatch()
  check('释放后恢复可用', lock.tryAcquireBatch('after') === true && (lock.releaseBatch(), true))
}

console.log('=== 签到入口接线（静态约束） ===')
{
  const src = fs.readFileSync(path.join(pluginRoot, 'apps/signin.js'), 'utf8')
  // 批量链路已抽到 modules/signin/batch.js：命令层只声明锁定策略，锁实现与排队在批量层
  const batch = fs.readFileSync(path.join(pluginRoot, 'modules/signin/batch.js'), 'utf8')
  check('命令侧用按 QQ 的用户锁', /tryAcquireUser\(qq\)/.test(src))
  check('批量命令用批量锁（拿不到即放弃）', /lock: 'try'/.test(src))
  check('定时任务排队等锁', /lock: 'wait'/.test(src) && /acquireBatchWaiting\(/.test(batch))
  check('签到只按 CK 判定（不再有 profile/注册命令）', !src.includes('注册自动签到') && !src.includes('注册本群签到'))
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