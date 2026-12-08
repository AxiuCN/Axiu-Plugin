/**
 * 启动编排（modules/startup/index.js）
 *
 * 覆盖：
 * - 任务按 TASKS 顺序执行
 * - 单个任务抛错不影响后续任务，也不把异常抛给调用方（index.js 不 await 它，抛了就没人接）
 * - 返回逐项结果（ok / error）
 * - 预留位：genshin 版本门与主人通知下次做，当前只在任务表里留注释位，不得提前执行
 */
import fs from 'node:fs'
import path from 'node:path'
import { importMod, installFrameworkStubs, checker, pluginRoot } from './_helper.mjs'

installFrameworkStubs()
const { check, finish } = checker()

const { runStartup, TASKS } = await importMod('modules/startup/index.js')

console.log('=== 顺序与失败隔离 ===')
{
  const order = []
  const results = await runStartup({
    tasks: [
      { name: 'a', run: async () => { order.push('a'); return 1 } },
      { name: 'b', run: async () => { order.push('b'); throw new Error('boom') } },
      { name: 'c', run: async () => { order.push('c'); return 3 } }
    ]
  })
  check('按任务表顺序执行', order.join(',') === 'a,b,c', order.join(','))
  check('失败的任务不中断后续', results.length === 3 && results[2].ok === true, JSON.stringify(results.map(r => r.ok)))
  check('失败项带回错误信息', results[1].ok === false && results[1].error === 'boom', JSON.stringify(results[1]))
  check('成功项带回返回值', results[0].detail === 1 && results[2].detail === 3)
}

console.log('=== 默认任务表 ===')
{
  const names = TASKS.map(t => t.name)
  check('默认跑三条：清理 / 查询池 / 签到补跑', names.join(',') === 'legacyCleanup,queryPool,signinResume', names.join(','))
  const src = fs.readFileSync(path.join(pluginRoot, 'modules/startup/index.js'), 'utf8')
  check('为 genshin 版本门留了位置', src.includes('genshinVersionGate'))
  check('为主人通知留了位置', src.includes('masterNotify'))
  check('预留项不参与当前执行', !names.includes('genshinVersionGate') && !names.includes('masterNotify'))
}

console.log('=== 无依赖注入时也不炸 ===')
{
  const results = await runStartup({ tasks: [{ name: 'noop', run: async () => {} }] })
  check('空任务返回空 detail', results[0].ok === true && results[0].detail === undefined)
}

finish()
