/**
 * 插件引用框架配置的路径（`lib/config/config.js`）
 *
 * 这类相对路径写错时 `import()` 会指向不存在的文件，异常被调用方 catch 掉，
 * 表现成「master 私聊没发出去」而日志里只留一行 warn（2026-12 的教训：启动层与
 * 签到批量层换目录后深度没跟着改，主人汇总自 6a707c3 起一直没发出）。
 *
 * 这里按每个文件的真实位置静态解析相对引用，断言全部指向 bot 根的
 * `app/lib/config/config.js`——换目录忘了改深度时这套会直接转红。
 */
import fs from 'node:fs'
import path from 'node:path'
import { pluginRoot, appRoot, checker } from './_helper.mjs'

const { check, finish } = checker()

/** 只认相对引用（`../../lib/config/config.js`）；绝对路径与外链不在本套件口径内 */
const SPEC = /['"]((?:\.\.\/)+lib\/config\/config\.js)['"]/g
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

const expected = path.join(appRoot, 'lib', 'config', 'config.js')
const hits = []
for (const dir of SCAN_DIRS) {
  const full = path.join(pluginRoot, dir)
  if (!fs.existsSync(full)) continue
  for (const file of walk(full)) {
    const text = fs.readFileSync(file, 'utf8')
    for (const m of text.matchAll(SPEC)) {
      hits.push({ rel: path.relative(pluginRoot, file), spec: m[1], target: path.resolve(path.dirname(file), m[1]) })
    }
  }
}

console.log(`=== 扫到 ${hits.length} 处框架配置引用 ===`)
check('扫到了引用（别名或正则改了请同步本套件）', hits.length >= 4, String(hits.length))

for (const hit of hits) {
  check(`${hit.rel.split(path.sep).join('/')} 指向 bot 根`, hit.target === expected, hit.target)
}
check('没有一处落回插件内部', hits.every(h => !h.target.startsWith(pluginRoot + path.sep)),
  hits.filter(h => h.target.startsWith(pluginRoot + path.sep)).map(h => h.rel).join(', '))

// 反向守卫：这几个调用方必须还在（别为了「修路径」把主人通知整段删掉）
for (const rel of ['modules/startup/tasks/genshinGate.js', 'modules/signin/batch.js', 'apps/rankRefresh.js']) {
  check(`${rel} 仍引用框架配置`, hits.some(h => h.rel.split(path.sep).join('/') === rel), '')
}

finish()
