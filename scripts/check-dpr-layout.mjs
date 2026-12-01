/**
 * 验证「出图倍率只改光栅密度、不改布局」，并输一张 1x / 1.5x 的并排对比图。
 *
 * 做法：同一份危战数据、同一个模板，分别按 deviceScaleFactor 1 与 1.5 出图；
 * ① 逐个比对关键元素的 getBoundingClientRect —— CSS 布局应当**逐位相同**；
 * ② 把同一块区域裁出来并排：左图按客户端的方式把 750 放大到 1125，右图是 1.5x 原样。
 *
 * 用法（任意 cwd）：
 *   node plugins/Axiu-Plugin/scripts/check-dpr-layout.mjs [--out=<目录>] [--scale=1.5]
 *
 * 产物默认写到系统临时目录的 axiu-dpr-check/：compare.jpg 与 rects.json。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const pluginRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const appRoot = path.resolve(pluginRoot, '..', '..')
const require = createRequire(path.join(appRoot, 'package.json'))
const tplModule = require('art-template')
const template = tplModule.default || tplModule
const puppeteer = require('puppeteer')

/**
 * 浏览器解析与生产保持一致：优先用 `config/config/bot.yaml` 的 `chromium_path`。
 * 不这么做的话，仓库根的 `.puppeteerrc.cjs` 会把浏览器指到本机 Edge —— 那是另一个
 * 二进制，无头启动行为与生产用的 Chromium 不同，验证结果就没有代表性。
 */
const resolveChromium = () => {
  try {
    const YAML = require('yaml')
    const cfgPath = path.join(appRoot, 'config', 'config', 'bot.yaml')
    const p = YAML.parse(fs.readFileSync(cfgPath, 'utf8'))?.chromium_path
    if (p && fs.existsSync(p)) return p
  } catch {}
  return undefined
}

const args = process.argv.slice(2)
const argOf = (name, fallback) => {
  const hit = args.find(a => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : fallback
}
const outDir = argOf('out', path.join(os.tmpdir(), 'axiu-dpr-check'))
const scale = Number(argOf('scale', '1.5')) || 1.5
fs.mkdirSync(outDir, { recursive: true })

const RES = path.join(pluginRoot, 'resources')
const GS = path.join(RES, 'challenge', 'GS')
const miaoFace = (name) =>
  `file:///${appRoot.replace(/\\/g, '/')}/plugins/miao-plugin/resources/meta-gs/character/${encodeURIComponent(name)}/imgs/face.webp`

/* ---------- 与 modules/challenge/gsQuery.js 输出结构一致的样例数据 ---------- */
const avatar = (id, name, star) => ({
  id,
  name,
  face: miaoFace(name),
  star,
  starBg: star === 105 ? 'roleStarBg105.fb4dc41d.png' : `roleStarBg${star}.${star === 4 ? '7a6c5841' : '1ff411a0'}.png`,
  elemIcon: 'elemicon-pyro.png',
  level: 90
})
const avatars = {
  10000052: avatar(10000052, '雷电将军', 5),
  10000002: avatar(10000002, '神里绫华', 5),
  10000062: avatar(10000062, '埃洛伊', 105)
}
const ids = Object.keys(avatars).map(Number)

const data = {
  uid: '100000001',
  nickname: '阿修阿修阿修',
  hard: {
    period: '2026.11.16-2026.12.16',
    mode: 'single',
    modeLabel: '单人模式',
    difficulty: 6,
    difficultyName: '绝境',
    second: 172,
    medal: 'medal_vi_plus.2f4f73d2.png',
    plus: [ids[0], ids[1]],
    noPlus: [ids[2]],
    bosses: [{
      name: '霜役人',
      second: 62,
      monster: { icon: `file:///${RES.replace(/\\/g, '/')}/challenge/GS/images/detail_best_bg.89877db7.png`, level: 110 },
      team: ids.map(id => ({ id, level: 90, cons: 2 })),
      topHit: { id: ids[0], dps: 286451 },
      topTotal: { id: ids[1], dps: 1286451 }
    }]
  },
  avatars
}

/* ---------- 生成 HTML ---------- */
const tplFile = path.join(GS, 'hard.html')
const html = template.compile(fs.readFileSync(tplFile, 'utf8'), { filename: tplFile, cache: false })({
  _res_path: `file:///${RES.replace(/\\/g, '/')}/`,
  pluResPath: `file:///${RES.replace(/\\/g, '/')}/`,
  defaultLayout: path.join(RES, 'common', 'layout', 'default.html'),
  sys: { copyright: 'dpr-check' },
  ...data
})
const htmlPath = path.join(outDir, 'page.html')
fs.writeFileSync(htmlPath, html, 'utf8')

/* ---------- 需要在两倍率下位置完全一致的元素 ---------- */
const SELECTORS = [
  '.page-head', '.page-title', '.head-name', '.head-uid', '.page-range',
  '.mode-line', '.mode-orn', '.best-bar', '.best-medal', '.best-time',
  '.boss', '.avatar-item', '.gt-avatar', '.gt-avatar-face', '.duration-time',
  '.tail-divider', '.plus-block', '.plus-role-title', '.plus-title', '.notice', '.copyright'
]

const measure = async (page) => page.evaluate((sels) => {
  const out = {}
  for (const sel of sels) {
    const el = document.querySelector(sel)
    if (!el) { out[sel] = null; continue }
    const r = el.getBoundingClientRect()
    out[sel] = [r.x, r.y, r.width, r.height].map(v => Math.round(v * 1000) / 1000)
  }
  out['__docHeight'] = document.documentElement.scrollHeight
  out['__containerW'] = document.getElementById('container')?.getBoundingClientRect().width ?? null
  return out
}, SELECTORS)

const shoot = async (browser, dpr) => {
  const page = await browser.newPage()
  await page.setViewport({ width: 800, height: 600, deviceScaleFactor: dpr })
  await page.goto(`file:///${htmlPath.replace(/\\/g, '/')}`, { waitUntil: 'networkidle0' })
  await page.evaluate(() => document.fonts.ready)
  const rects = await measure(page)
  const box = await (await page.$('#container')).boundingBox()
  // 裁一段有代表性的区域：模式行 → 最佳纪录 → 第一张卡 → 赋光标题
  const region = { x: 0, y: 0, width: 750, height: Math.min(box.height, 900) }
  const file = path.join(outDir, `shot-${dpr}x.png`)
  await page.screenshot({ path: file, type: 'png', clip: region })
  await page.close()
  return { rects, file, region }
}

const browser = await puppeteer.launch({
  headless: true,
  executablePath: resolveChromium(),
  args: ['--no-sandbox', '--allow-file-access-from-files'],
  // 每次用全新 profile：复用一个目录时，上次异常退出留下的单例锁会让 Chrome 直接拒绝启动
  userDataDir: path.join(outDir, `profile-${Date.now()}`)
})
const base = await shoot(browser, 1)
const hi = await shoot(browser, scale)

/* ---------- ① 布局一致性 ---------- */
const diffs = []
for (const key of Object.keys(base.rects)) {
  const a = base.rects[key]
  const b = hi.rects[key]
  if (JSON.stringify(a) !== JSON.stringify(b)) diffs.push(`${key}: 1x=${JSON.stringify(a)} ${scale}x=${JSON.stringify(b)}`)
}
fs.writeFileSync(path.join(outDir, 'rects.json'), JSON.stringify({ base: base.rects, hi: hi.rects, diffs }, null, 2), 'utf8')

console.log(`出图倍率：1x 与 ${scale}x`)
console.log(`输出尺寸：1x = ${base.region.width}×${base.region.height}，${scale}x = ${Math.round(base.region.width * scale)}×${Math.round(base.region.height * scale)}`)
if (diffs.length === 0) {
  console.log(`✅ 布局一致：${Object.keys(base.rects).length} 个测量项（含滚动高度、容器宽）逐位相同`)
} else {
  console.log(`❌ 发现 ${diffs.length} 处位置/尺寸差异：`)
  for (const d of diffs) console.log('   ' + d)
}

/* ---------- ② 并排对比图（左：客户端把 750 拉到 1125；右：1.5x 原样） ---------- */
const toUrl = (p) => `file:///${p.replace(/\\/g, '/')}`
const composeHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
  body { margin: 0; background: #111; color: #eee; font: 14px/1.6 "Microsoft YaHei", sans-serif; }
  h3 { margin: 10px 12px 6px; font-size: 15px; font-weight: 600; }
  img { display: block; width: 1125px; }
  .panel + .panel { margin-top: 18px; border-top: 2px solid #444; }
  .hint { margin: 0 12px 8px; color: #9a9a9a; font-size: 12px; }
</style></head><body>
  <div class="panel">
    <h3>1x 交付（750）→ 客户端放大到 1125</h3>
    <p class="hint">现状：手机把 750 拉到约 1080～1125 宽，笔画与圆角都被插值</p>
    <img src="${toUrl(base.file)}">
  </div>
  <div class="panel">
    <h3>${scale}x 交付（${Math.round(750 * scale)}）→ 原样</h3>
    <p class="hint">同一块像素区域、同一份数据；位置与 1x 完全相同</p>
    <img src="${toUrl(hi.file)}">
  </div>
</body></html>`

const composePath = path.join(outDir, 'compose.html')
fs.writeFileSync(composePath, composeHtml, 'utf8')
const cmp = await browser.newPage()
await cmp.setViewport({ width: 1160, height: 1200, deviceScaleFactor: 1 })
await cmp.goto(`file:///${composePath.replace(/\\/g, '/')}`, { waitUntil: 'networkidle0' })
await cmp.screenshot({ path: path.join(outDir, 'compare.jpg'), type: 'jpeg', quality: 92, fullPage: true })
await cmp.close()
await browser.close()

console.log(`对比图：${path.join(outDir, 'compare.jpg')}`)
if (diffs.length) process.exitCode = 1