/**
 * 从米游社「战绩」H5 的编译 CSS 里抽取某个页面用到的规则子集。
 *
 * 用法：
 *   node scripts/extract-official-css.mjs <h5目录> <页面 html 路径> <输出 css 路径> [选项] [额外作用域...]
 *
 * 例（幽境危战）：
 *   node scripts/extract-official-css.mjs .dsh/h5 \
 *     resources/challenge/GS/hard.html resources/challenge/GS/hard-official.css 1335dd8d 205cb0c1
 *
 * 例（深境螺旋，页面 class 里 .item/.card 这类通用名太多，只能按作用域收）：
 *   node scripts/extract-official-css.mjs .dsh/h5 \
 *     resources/challenge/GS/abyss.html resources/challenge/GS/abyss-official.css \
 *     --tw-only --classes=deep-look-back-role 2434f558 e8bb0a10 1a84555a 3c8f58c7 5aa409a4 a3d93ce2
 *
 * 选项：
 * - --tw-only        只按 tw-* 工具类 + 作用域匹配，不再按 html 里的 class 名匹配
 *                    （否则 .item / .card / .icon / .header 这类通用名会把整份 CSS 的无关规则吸进来）
 * - --classes=a,b    额外按 class 名匹配（用于没有 data-v 作用域的全局类，如 deep-look-back-role）
 *
 * 规则：
 * - 收「html 里出现的 class」+「指定 data-v 作用域」+「gt-avatar / card-bg 等组件基础类」的规则
 * - 排除 PC 版式作用域（0f16c268 / 3afa13e2 / 306522d0），否则会引用未镜像的 pc_* 图
 * - 官方尺寸是 calc(N * var(--gpx))，375 设计稿；本插件画布 750，用 --gpx: 2px 统一放大
 * - 官方少数直接写 vw 的，按 1vw = 7.5px（750 画布）换算成 px
 * - 官方写死 px 的长度（边框、圆角、阴影、letter-spacing）同样按 ×2 放大——
 *   漏了这一步，内容区会比「按 vw 放大的子元素」少几像素，典型症状是
 *   剧诗角色卡底边露出稀有度底图（1px 边框未放大 → 内容区 158 ≠ 立绘 126 + 等级条 30）
 * - 字体统一成 HYWenHei / ysfont（均指向原神官方字体），官方写的 PingFang、微软雅黑一律改写
 *
 * 产物不要手改：官方改版后重跑本脚本即可。
 */
import fs from 'node:fs'
import path from 'node:path'

const [h5Dir, htmlPath, outPath, ...rest] = process.argv.slice(2)
if (!h5Dir || !htmlPath || !outPath) {
  console.error('用法: node scripts/extract-official-css.mjs <h5目录> <页面html> <输出css> [--tw-only] [--classes=a,b] [data-v 后缀...]')
  process.exit(1)
}

const flags = rest.filter((a) => a.startsWith('--'))
const scopeArgs = rest.filter((a) => !a.startsWith('--'))
const twOnly = flags.includes('--tw-only')
// --drop-dead：丢掉「选择器里的 class 在模板里根本没出现」的规则。
// 官方一个组件会连着上界、访客态、分享态、弹窗等一堆变体，这些规则我们永远命中不了，
// 但它们引用的底图会因此被判定成「有人在用」而一直留在仓库里。
const dropDead = flags.includes('--drop-dead')
const extraClasses = flags
  .filter((a) => a.startsWith('--classes='))
  .flatMap((a) => a.slice('--classes='.length).split(','))
  .map((s) => s.trim())
  .filter(Boolean)

// 主样式先扫（保持既有产物顺序稳定），再补各路由的独立 CSS chunk
// （剧诗的样式全在分块 CSS 里：40_<hash>.css，主文件里一条都没有）
const BASE_CSS_FILES = ['bundle_a7c0689cb60e71d3c2f7.css', '0_6c6a62822ba5bd531e27.css']
const CSS_FILES = [
  ...BASE_CSS_FILES,
  ...fs.readdirSync(h5Dir)
    .filter((f) => f.endsWith('.css') && !BASE_CSS_FILES.includes(f))
    .sort()
]
const BASE_CLASSES = [
  'gt-avatar', 'gt-avatar--size-xs', 'gt-avatar--size-s', 'gt-avatar-img',
  'gt-avatar-star-bg', 'gt-avatar-left', 'gt-avatar-left-block',
  'card-bg', 'card-bg-1', 'card-bg-2', 'duration-time', 'avatar-item',
  'monster-img', 'role-bg', 'role-bg-1', 'role-bg-2',
  'plus-role-title', 'plus-title', 'wenli-bg', 'vi-bg',
  'challenge-wrap', 'challenge-border'
]
const PC_SCOPES = ['data-v-0f16c268', 'data-v-3afa13e2', 'data-v-306522d0']

const html = fs.readFileSync(htmlPath, 'utf8')
// 模板里真的会出现的 class（遮掉 {{if}}/{{each}} 之后再切，三元里的字符串字面量也算）
const htmlClasses = new Set()
for (const m of html.matchAll(/class="([^"]*)"/g)) {
  const raw = m[1]
  for (const t of raw.replace(/\{\{[^}]*\}\}/g, ' ').split(/\s+/)) if (t) htmlClasses.add(t)
  for (const q of raw.matchAll(/'([^']+)'/g)) {
    for (const t of q[1].split(/\s+/)) if (t) htmlClasses.add(t)
  }
}
const classes = new Set(twOnly ? extraClasses : [...BASE_CLASSES, ...extraClasses])
if (!twOnly) {
  for (const m of html.matchAll(/class="([^"]+)"/g)) {
    for (const t of m[1].split(/\s+/)) if (t) classes.add(t)
  }
}
// 模板里的条件 class（如 {{if …}}tw-mr-2{{/if}}）会被拆碎，这里再全量扫一遍 tw-* token
const twScan = html.match(/tw-[A-Za-z0-9_[\]().,%#/-]+/g) || []
for (const t of twScan) classes.add(t.replace(/[),]+$/, ''))

/** --drop-dead 用的「活跃 class」：只看模板里能出现 + 显式点名的，不含 BASE_CLASSES */
const liveClasses = new Set([...htmlClasses, ...extraClasses, ...twScan.map((t) => t.replace(/[),]+$/, ''))])
/** 选择器有没有可能命中：任一分组里的 class 必须全部在模板里出现过 */
const isLive = (sel) => sel.split(',').some((part) => {
  // Tailwind 的任意值类（tw-bg-[linear-gradient(...)]）在 CSS 里带反斜杠转义，要原样还原
  const cls = [...part.matchAll(/\.((?:[A-Za-z0-9_-]|\\.)+)/g)].map((x) => x[1].replace(/\\(.)/g, '$1'))
  return cls.length === 0 || cls.every((c) => liveClasses.has(c))
})

const scopes = scopeArgs.map((s) => (s.startsWith('data-v-') ? s : `data-v-${s}`))

/** Tailwind 在 CSS 里对特殊字符做反斜杠转义，这里还原成同一套转义 */
const cssEscape = (token) => token.replace(/[[\]()%,#./:!]/g, (ch) => '\\' + ch)

const patterns = [...classes].map((t) => new RegExp('\\.' + cssEscape(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\w-])'))

/** 1vw = 3.75 CSS px = 7.5px（750 画布）
 *  字体：官方写的 PingFang / 微软雅黑 / HYWenHei 一律改写成 Number + YS 一条链——
 *  数字落到 tttgbnumber（游戏数字体），中文落到 HYWH-65W，浏览器逐字回落即可 */
const unifyFont = (body) => body.replace(/font-family:([^;}]+)/g, () => 'font-family:Number, YS, sans-serif')
/** 官方写死的 px 长度（边框 / 圆角 / 阴影 / letter-spacing）按 750 画布 ×2。
 *  **必须在 vw→px 之前执行**：vw 换算出来的 px 已经是对的值，再乘一次就翻倍了。 */
const scaleLiteralPx = (body) => body.replace(/(-?[\d.]+)px/g, (_, n) => {
  const v = Math.round(parseFloat(n) * 2 * 100) / 100
  return `${v}px`
})
const fixBody = (body) => unifyFont(scaleLiteralPx(body))
  .replace(/(-?[\d.]+)vw/g, (_, n) => `${Math.round(parseFloat(n) * 7.5 * 100) / 100}px`)

const collected = []
const seen = new Set()
let scanned = 0

for (const fn of CSS_FILES) {
  const file = path.join(h5Dir, fn)
  if (!fs.existsSync(file)) continue
  const src = fs.readFileSync(file, 'utf8')
  for (const m of src.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sel = m[1].trim()
    const body = m[2].trim()
    scanned++
    if (PC_SCOPES.some((s) => sel.includes(s))) continue
    if (dropDead && !isLive(sel)) continue
    const hit = patterns.some((p) => p.test(sel)) || scopes.some((s) => sel.includes(s))
    if (!hit) continue
    const key = sel + '|' + body
    if (seen.has(key)) continue
    seen.add(key)
    collected.push(`${sel}{${fixBody(body)}}`)
  }
}

const header = `/**
 * 官方版式规则子集（自动生成，勿手改）
 *
 * 生成：node scripts/extract-official-css.mjs <h5目录> ${path.basename(htmlPath)} ${path.basename(outPath)} ${[...flags, ...scopes].join(' ')}
 * 来源：米游社「战绩」H5 编译产物（${CSS_FILES.join(' / ')}）
 * 作用域：${scopes.join(', ') || '（无）'}
 *
 * 尺寸口径：官方 375 设计稿，值写的是 calc(N * var(--gpx))；
 * 画布 750 = 375 × 2，故 --gpx 设为 2px。官方直接写 vw 的地方已换算成 px，
 * 官方写死 px 的长度（边框 / 圆角 / 阴影等）同样已按 ×2 放大。
 * 字体口径：官方写的 PingFang / 微软雅黑 / HYWenHei 一律改写成 Number + YS（数字 tttgbnumber、中文 HYWH-65W）。
 */

:root {
  --gpx: 2px;
}

/* Tailwind 的 transform / backdrop 工具类依赖这些 CSS 变量的默认值（官方在 preflight 里定义）。
   缺了它们，tw-scale-* / tw-translate-* / tw-backdrop-* 会算出非法值 → 浏览器回退 none，
   表现为「缩放没生效、模糊没生效」。 */
*,
::before,
::after {
  --tw-translate-x: 0;
  --tw-translate-y: 0;
  --tw-rotate: 0;
  --tw-skew-x: 0;
  --tw-skew-y: 0;
  --tw-scale-x: 1;
  --tw-scale-y: 1;
  --tw-ring-offset-width: 0px;
  --tw-ring-offset-color: #fff;
  --tw-ring-color: rgba(59, 130, 246, 0.5);
  --tw-ring-offset-shadow: 0 0 rgba(0, 0, 0, 0);
  --tw-ring-shadow: 0 0 rgba(0, 0, 0, 0);
  --tw-shadow: 0 0 rgba(0, 0, 0, 0);
  --tw-shadow-colored: 0 0 rgba(0, 0, 0, 0);
  --tw-blur: ;
  --tw-brightness: ;
  --tw-contrast: ;
  --tw-grayscale: ;
  --tw-hue-rotate: ;
  --tw-invert: ;
  --tw-saturate: ;
  --tw-sepia: ;
  --tw-drop-shadow: ;
  --tw-backdrop-blur: ;
  --tw-backdrop-brightness: ;
  --tw-backdrop-contrast: ;
  --tw-backdrop-grayscale: ;
  --tw-backdrop-hue-rotate: ;
  --tw-backdrop-invert: ;
  --tw-backdrop-opacity: ;
  --tw-backdrop-saturate: ;
  --tw-backdrop-sepia: ;
}

`

fs.writeFileSync(outPath, header + collected.join('\n') + '\n', 'utf8')
console.log(`扫描 ${scanned} 条规则，命中 ${collected.length} 条 → ${outPath}（${(fs.statSync(outPath).size / 1024).toFixed(1)} KB）`)