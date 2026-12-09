/**
 * 插件对「外部相对路径」的引用（框架配置、其它插件的模型）
 *
 * 这类路径写错时 `import()` 会指向不存在的文件，异常被调用方 catch 掉，
 * 表现成「功能静默不生效」，日志里可能只有一行 warn（2026-12 踩过两次）：
 *
 * - `modules/**` 里 `../../../lib/config/config.js` 少写了一层 → 读不到 masterQQ
 * - `apps/account.js` 里 `../../../miao-plugin/models/index.js` 多写了一层
 *   → 指向 `<bot根>/miao-plugin`（不存在）→ `#uid` 每行都不显示昵称/等级
 *
 * 这里按每个文件的真实位置静态解析相对引用，断言都落在该落的地方。
 */
import fs from 'node:fs'
import path from 'node:path'
import { pluginRoot, appRoot, checker } from './_helper.mjs'

const { check, finish } = checker()

/** 只认相对引用；绝对路径与外链不在本套件口径内 */
const SPEC = /['"]((?:\.\.\/)+(?:lib\/config\/config\.js|miao-plugin\/[^'"]+))['"]/g
const SCAN_DIRS = ['apps', 'modules', 'model', 'components']

/** 递归收集 .js（不碰 node_modules） */
function walk (dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    if (name === 'node_modules') continue
    const full = path.join(dir, name)
    if (fs.statSync(full).isDirectory()) walk(full, out)
    else if (name.endsWith('.js')) out.push(full)
  }
  return out
}

const expectConfig = path.join(appRoot, 'lib', 'config', 'config.js')
const pluginsDir = path.dirname(pluginRoot)
const hits = []
for (const dir of SCAN_DIRS) {
  const full = path.join(pluginRoot, dir)
  if (!fs.existsSync(full)) continue
  for (const file of walk(full)) {
    const text = fs.readFileSync(file, 'utf8')
    for (const line of text.split(/\r?\n/)) {
      // 只认 import(...) / from '...' 里的引用；path.resolve(pluginRoot, '../x') 是运行时拼路径，不在此列
      if (!/(?:import\s*\(|from\s+['"])/.test(line)) continue
      for (const m of line.matchAll(SPEC)) {
        hits.push({
          rel: path.relative(pluginRoot, file).split(path.sep).join('/'),
          spec: m[1],
          target: path.resolve(path.dirname(file), m[1])
        })
      }
    }
  }
}

console.log(`=== 扫到 ${hits.length} 处外部相对引用 ===`)
check('扫到了引用（别名或正则改了请同步本套件）', hits.length >= 6, String(hits.length))

for (const hit of hits) {
  const isConfig = hit.spec.endsWith('lib/config/config.js')
  if (isConfig) {
    check(`${hit.rel} → 框架配置`, hit.target === expectConfig, hit.target)
    continue
  }
  // miao-plugin/... 必须落在 <plugins>/miao-plugin 下
  const expected = path.join(pluginsDir, 'miao-plugin') + path.sep
  check(`${hit.rel} → ${hit.spec.split('/').filter(x => x !== '..').slice(0, 2).join('/')}`,
    hit.target.startsWith(expected) && fs.existsSync(hit.target), hit.target)
}
check('没有一处落回插件内部',
  hits.every(h => !h.target.startsWith(pluginRoot + path.sep)),
  hits.filter(h => h.target.startsWith(pluginRoot + path.sep)).map(h => h.rel).join(', '))

// 反向守卫：这几个调用方必须还在（别为了「修路径」把功能整段删掉）
for (const rel of ['modules/startup/tasks/genshinGate.js', 'modules/signin/batch.js', 'apps/rankRefresh.js', 'apps/account.js']) {
  check(`${rel} 仍引用外部配置/插件`, hits.some(h => h.rel === rel), '')
}

finish()
