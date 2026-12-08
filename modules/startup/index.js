/**
 * 启动编排 —— index.js 只负责配置与加载，任务顺序与失败隔离都在这里
 *
 * 三条原则：
 * 1. **不阻塞加载**：调用方不 await；单任务失败只记 warn，不影响其它任务与插件加载
 * 2. **顺序即依赖**：清理 → 查询池 → 签到补跑（前者都是一次性资源准备，后者可能跑一小时）
 * 3. **可注入**：任务函数接受 deps，套件能完整跑编排而不联网、不读真实库
 *
 * 新增启动任务的写法：在 TASKS 里加一行，任务实现放 `tasks/<名字>.js`。
 */
import { runLegacyCleanup } from './tasks/legacyCleanup.js'
import { rebuildQueryPool } from './tasks/queryPool.js'
import { resumeMissedSignin } from './tasks/signinResume.js'
import { genshinGate } from './tasks/genshinGate.js'

/**
 * 任务表（顺序执行）
 *
 * 预留（下次做，先占位；实现后把注释换成 entry 即可）：
 * - `masterNotify`：启动结果（哪个任务失败）的 master 私聊汇总
 */
const TASKS = [
  { name: 'legacyCleanup', run: deps => runLegacyCleanup(deps) },
  { name: 'queryPool', run: deps => rebuildQueryPool(deps) },
  { name: 'signinResume', run: deps => resumeMissedSignin(deps) },
  { name: 'genshinGate', run: deps => genshinGate(deps) }
]

/**
 * 跑启动任务
 * @param {object} [deps] 注入给各任务的依赖（log / initUserCk / config / now / runBatch …）
 * @returns {Promise<Array<{name: string, ok: boolean, detail?: any, error?: string}>>}
 */
export async function runStartup (deps = {}) {
  const { log = globalThis.logger, tasks = TASKS } = deps
  const results = []
  for (const task of tasks) {
    try {
      const detail = await task.run(deps)
      results.push({ name: task.name, ok: true, detail })
      log?.info?.(`[Axiu-Plugin][启动] ${task.name} 完成`)
    } catch (err) {
      results.push({ name: task.name, ok: false, error: String(err?.message ?? err) })
      log?.warn?.(`[Axiu-Plugin][启动] ${task.name} 失败: ${err?.message ?? err}`)
    }
  }
  return results
}

export { TASKS }
