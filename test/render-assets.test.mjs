/**
 * 渲染资源完整性（`resources/**` 下的 CSS 与字体）
 *
 * 覆盖口径：
 * - 所有 CSS 的 `url(...)` 引用（含 `@font-face` 的字体文件）必须指向**真实存在**的文件：
 *   路径写错时浏览器只会静默回落（字体回落到系统字体、背景/图标直接不显示），页面照常出图，很难被发现
 * - 模板依赖的字体族必须都有 `@font-face` 定义（`YS` / `YS2` / `Number` / `NZBZ` / `SR` / `HWZS`）
 * - 说明块正文（`.cont-body`）用的 `YS` 家族必须指向存在的字体文件（本次回归点）
 *
 * 只读文件系统，不渲染、不联网。
 */
import fs from 'node:fs'
import path from 'node:path'
import { checker, pluginRoot } from './_helper.mjs'

const { check, finish } = checker()
const resRoot = path.join(pluginRoot, 'resources')
const commonCssPath = path.join(resRoot, 'common', 'common.css')

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
  const p = path.join(dir, d.name)
  return d.isDirectory() ? walk(p) : [p]
})
const cssFiles = walk(resRoot).filter(f => f.endsWith('.css'))

/** 收集某份 CSS 里所有 url() 引用（跳过 data:/http(s):/# 与内联 SVG） */
const urlRefs = (file) => {
  const css = fs.readFileSync(file, 'utf8')
  const out = []
  for (const m of css.matchAll(/url\((['"]?)([^'")]+)\1\)/g)) {
    const u = m[2].trim()
    if (/^(data:|https?:|#)/.test(u)) continue
    out.push({ url: u, target: path.resolve(path.dirname(file), u.split('?')[0]) })
  }
  return out
}

/* ==================== 【1】CSS 资源引用全部存在 ==================== */

console.log('【1】CSS 的 url() 引用（含字体文件）必须都存在')
let totalRefs = 0
const missing = []
for (const file of cssFiles) {
  for (const ref of urlRefs(file)) {
    totalRefs++
    if (!fs.existsSync(ref.target)) missing.push(`${path.relative(resRoot, file)} -> ${ref.url}`)
  }
}
check('扫描覆盖到足够多的 CSS 与引用（否则断言等于没跑）',
  cssFiles.length >= 10 && totalRefs >= 50, `${cssFiles.length} 个 CSS / ${totalRefs} 处引用`)
check('CSS 引用的资源全部存在（缺失会静默回落，出图看不出）',
  missing.length === 0, missing.slice(0, 8).join(' | '))

/* ==================== 【2】字体族定义齐全且文件存在 ==================== */

console.log('\n【2】字体族：@font-face 定义齐全，且每个 src 至少有一个真文件')
const commonCss = fs.readFileSync(commonCssPath, 'utf8')
/** 解析 @font-face 块：family → [url...] */
const fontFaces = {}
for (const m of commonCss.matchAll(/@font-face\s*\{([\s\S]*?)\}/g)) {
  const block = m[1]
  const family = /font-family:\s*["']?([^;"'}]+)["']?/.exec(block)?.[1]?.trim()
  if (!family) continue
  const urls = [...block.matchAll(/url\((['"]?)([^'")]+)\1\)/g)]
    .map(x => x[2].trim())
    .filter(u => !/^(data:|https?:)/.test(u))
    .map(u => path.resolve(path.dirname(commonCssPath), u.split('?')[0]))
  fontFaces[family] = urls
}
const expectedFamilies = ['YS', 'YS2', 'Number', 'NZBZ', 'SR', 'HWZS']
const undefinedFamilies = expectedFamilies.filter(f => !fontFaces[f])
check('模板用到的字体族都有 @font-face 定义', undefinedFamilies.length === 0, undefinedFamilies.join(','))
const noFileFamilies = expectedFamilies.filter(f => fontFaces[f] && !fontFaces[f].some(p => fs.existsSync(p)))
check('每个字体族的 src 至少有一个真实文件', noFileFamilies.length === 0, noFileFamilies.join(','))

console.log('\n【3】说明块正文的 YS 字体（路径写错就会回落到系统字体）')
check('common.css 定义了 YS 且指向存在的字体文件',
  !!fontFaces.YS && fontFaces.YS.some(p => fs.existsSync(p)), (fontFaces.YS || []).join(' | '))
check('.cont-body（说明块正文）使用 YS 家族',
  /\.cont-body\s*\{[^}]*font-family:\s*[^;}]*YS/.test(commonCss))
check('YS 与 YS2 不再指向不存在的 HYWH-85W',
  !/HYWH-85W/i.test(commonCss))

/* ==================== 【4】模板引用的样式表存在 ==================== */

console.log('\n【4】模板里的样式表链接指向存在的文件')
const htmlFiles = walk(resRoot).filter(f => f.endsWith('.html'))
const badLinks = []
let linkCount = 0
for (const file of htmlFiles) {
  const html = fs.readFileSync(file, 'utf8')
  for (const m of html.matchAll(/href="\{\{\s*pluResPath\s*\}\}([^"]+)"/g)) {
    linkCount++
    const target = path.join(resRoot, m[1])
    if (!fs.existsSync(target)) badLinks.push(`${path.relative(resRoot, file)} -> ${m[1]}`)
  }
}
check('扫描覆盖到模板里的 pluResPath 链接', linkCount >= 5, `${linkCount} 处`)
check('模板引用的样式/资源文件都存在', badLinks.length === 0, badLinks.slice(0, 8).join(' | '))

/* ==================== 【5】模板里的静态图片路径存在 ==================== */

// 图片路径写错时浏览器同样只是空图（出图看不出），而模板里的路径常常是手写的文件名。
// 这里只校验“字面量”路径：含 {{ }} 插值（如角色底图角色名、稀有度底图）无法静态判断，跳过。
console.log('\n【5】模板里的静态图片 src 必须指向存在的文件')
const badSrcs = []
let srcCount = 0
for (const file of htmlFiles) {
  const html = fs.readFileSync(file, 'utf8')
  for (const m of html.matchAll(/src="\{\{\s*(?:_res_path|pluResPath)\s*\}\}([^"]*)"/g)) {
    const rel = m[1].trim()
    if (!rel || rel.includes('{{')) continue
    srcCount++
    const target = path.join(resRoot, rel)
    if (!fs.existsSync(target)) badSrcs.push(`${path.relative(resRoot, file)} -> ${rel}`)
  }
}
check('扫描覆盖到模板里的静态图片引用', srcCount >= 10, `${srcCount} 处`)
check('模板里的静态图片都存在（写错只会静默空图）', badSrcs.length === 0, badSrcs.slice(0, 8).join(' | '))

/* ==================== 【6】排行榜底图与玩法的对应关系 ==================== */

// 排行底图按玩法换（深渊/剧诗/危战、末日/虚构/忘却/仲裁），
// 两边各自在 JS 里维护「type → 底图类名」的映射，CSS 里给同名规则配底图。
// 任一侧漏了就会退回纯色底（不报错、只是难看），所以这里静态对齐一下。
console.log('\n【6】排行榜：每个玩法都要有对应的底图规则和模板样式引用')
const readRes = (rel) => fs.readFileSync(path.join(resRoot, rel), 'utf8')
const bgMapOf = (file) => {
  const src = readRes(path.join('..', 'modules', 'challenge', file))
  const m = /_RANK_BG\s*=\s*\{([^}]+)\}/.exec(src)
  return m ? [...m[1].matchAll(/'([a-z]+)'/g)].map(x => x[1]) : []
}
const gsBg = [...new Set(bgMapOf('gsRank.js'))]
const srBg = [...new Set(bgMapOf('srRank.js'))]
const gsCss = readRes('challenge/GS/rank.css')
const srCss = readRes('challenge/SR/rank.css')
check('原神排行映射覆盖 3 套玩法底图', ['abyss', 'role', 'hard'].every(n => gsBg.includes(n)), gsBg.join(','))
check('星铁排行映射覆盖 4 套玩法底图', ['boss', 'story', 'forgotten', 'peak'].every(n => srBg.includes(n)), srBg.join(','))
const missGs = gsBg.filter(n => !new RegExp(`body\\.rank-bg-${n}\\s+\\.container`).test(gsCss))
const missSr = srBg.filter(n => !new RegExp(`body\\.rank-bg-${n}\\s+\\.container`).test(srCss))
check('原神侧每个底图类名都有对应的 CSS 规则', missGs.length === 0, missGs.join(','))
check('星铁侧每个底图类名都有对应的 CSS 规则', missSr.length === 0, missSr.join(','))
for (const [label, rel, scene] of [['原神', 'challenge/GS/rank.html', 'challenge/GS/rank.css'], ['星铁', 'challenge/SR/rank.html', 'challenge/SR/rank.css']]) {
  const html = readRes(rel)
  check(`${label}排行模板先引公共样式、再引本玩法样式`,
    html.indexOf('challenge/rank-base.css') > 0 && html.indexOf(scene) > html.indexOf('challenge/rank-base.css'))
}

/* ==================== 【7】render 调用口径 ==================== */

// 页面渲染统一走 components/render.js：_res_path / _miao_path / headImg / 两套 layout 都在那里注入。
// 调用方再传一堆路径变量，一旦某个变量没定义，运行期就是 ReferenceError（#体力 踩过：
// 模板换版时把常量删了，调用处还在用，单测与渲染探针都没经过命令层，直到线上才炸）。
console.log('\n【7】render 调用：不传已被收口的路径变量，模板名必须存在')
const srcFiles = [
  ...walk(path.join(pluginRoot, 'apps')),
  ...walk(path.join(pluginRoot, 'modules'))
].filter(f => f.endsWith('.js'))

const callSites = []
for (const file of srcFiles) {
  const src = fs.readFileSync(file, 'utf8')
  for (const m of src.matchAll(/render\(\s*'([^']+)'\s*,\s*(?:'([^']+)'|`([^`]+)`)([\s\S]{0,200})/g)) {
    callSites.push({ file, dir: m[1], tpl: m[2] || m[3], rest: m[4] || '' })
  }
}
check('扫描到足够多的 render 调用', callSites.length >= 8, `${callSites.length} 处`)

const passPath = callSites.filter(c => /_miao_path\s*:/.test(c.rest))
check('调用方不再传 _miao_path（render 统一注入）', passPath.length === 0,
  passPath.map(c => `${path.relative(pluginRoot, c.file)} -> ${c.tpl}`).join(' | '))

const undefinedMiao = []
for (const file of srcFiles) {
  const src = fs.readFileSync(file, 'utf8')
  if (!/\bMIAO_RESOURCE\b/.test(src)) continue
  if (!/const\s+MIAO_RESOURCE\s*=/.test(src)) undefinedMiao.push(path.relative(pluginRoot, file))
}
check('使用 MIAO_RESOURCE 的文件都自己定义了它（否则运行期 ReferenceError）', undefinedMiao.length === 0, undefinedMiao.join(', '))

const missingTpl = []
for (const call of callSites) {
  const dir = path.join(resRoot, call.dir)
  if (!fs.existsSync(dir)) { missingTpl.push(`${path.relative(pluginRoot, call.file)} -> ${call.dir}/${call.tpl}`); continue }
  if (call.tpl.includes('${')) {
    // 动态模板：`ledger-${game}` → 目录里必须存在 ledger-* 前缀的文件
    const prefix = call.tpl.slice(0, call.tpl.indexOf('${'))
    if (!fs.readdirSync(dir).some(name => name.startsWith(prefix))) {
      missingTpl.push(`${path.relative(pluginRoot, call.file)} -> ${call.dir}/${call.tpl}（无 ${prefix}* 模板）`)
    }
  } else if (!fs.existsSync(path.join(dir, `${call.tpl}.html`))) {
    missingTpl.push(`${path.relative(pluginRoot, call.file)} -> ${call.dir}/${call.tpl}.html`)
  }
}
check('render 的模板文件都存在', missingTpl.length === 0, missingTpl.slice(0, 6).join(' | '))


// ==================== 原版搬迁页：正文必须声明可显示中文的字体 ====================
// 这些页面**不加载 common.css**（layout 只挂本页 CSS），漏写 body 字体时中文会静默落到
// 浏览器默认字体；只写 tttgbnumber 更糟——那是 193 个字形、0 个汉字的数字子集（2026-12 修）。
const migratedPages = [
  'html/player/daily-note-gs.css',
  'html/player/daily-note-sr.css',
  'html/player/role-explore.css',
  'html/ledger/ledger-gs.css',
  'html/ledger/ledger-sr.css',
  'html/ledger/ledger-count-gs.css',
  'html/ledger/ledger-count-sr.css',
  'html/user/uid-list.css'
]
const fontBad = []
for (const rel of migratedPages) {
  const css = fs.readFileSync(path.join(resRoot, rel), 'utf8')
  const faceOk = /@font-face\s*\{[^}]*font-family:\s*"HYWenHei-55W"[^}]*HYWH-65W\.woff/s.test(css)
  // 数字族必须限量（unicode-range），否则它会用数字子集去「接」汉字，中文反而没字体
  const rangeOk = /@font-face\s*\{[^}]*font-family:\s*"tttgbnumber"[^}]*unicode-range:/s.test(css)
  const body = (css.match(/body \{[^}]*\}/) || [''])[0]
  // 数字族在前、汉字族兜底：这样同一行里的「ID：12345 01:46 星期四」各取所需
  const bodyOk = /font-family:\s*"tttgbnumber",\s*"HYWenHei-55W"/.test(body)
  if (!faceOk) fontBad.push(rel + '(缺 HYWenHei-55W 的 @font-face)')
  if (!rangeOk) fontBad.push(rel + '(tttgbnumber 缺 unicode-range)')
  if (!bodyOk) fontBad.push(rel + '(body 不是「数字族在前 + 汉字族兜底」)')
}
check('八个搬迁页：数字族在前且带 unicode-range、汉字族兜底（否则中文或数字会串字体）', fontBad.length === 0, fontBad.join(' | '))

// ==================== 搬迁页：数字族接拉丁、汉字族只认汉字 ====================
// 原版 #原石 页的 body 只写 `"tttgbnumber"`，英文（ID / Lv. / 版权行）走的就是这个族的拉丁字形。
// 2.11.9 给数字族加 unicode-range 时只留了数字，英文被挤到别的字体、观感变细（2026-12 反馈）；
// 现在数字族的 range 覆盖拉丁字母，汉字族限定在汉字区段，两边各管各的。
const hangulBad = []
for (const rel of migratedPages) {
  const css = fs.readFileSync(path.join(resRoot, rel), 'utf8')
  // 用字符串查找而不是正则：这几个判断只关心「某段里有某句」
  const at = css.indexOf('font-family: "HYWenHei-55W"')
  const face = at < 0 ? '' : css.slice(at, css.indexOf('}', at))
  if (!face.includes('unicode-range: U+3000-303F')) hangulBad.push(rel + '(汉字族缺 unicode-range，会抢走英文)')
  // 不自创字体：插件只有 common/font 里那几个族，正文写系统具名字体（如 Segoe UI）在别的渲染机上会静默回落
  if (/Segoe UI/.test(css)) hangulBad.push(rel + '(出现插件里没有的具名字体 Segoe UI)')
  // 拉丁字母必须由数字族接住：原版 #原石 页英文就是 tttgbnumber 的拉丁字形（body 只写这一个族）
  if (!css.includes('U+0041-005A') || !css.includes('U+0061-007A')) hangulBad.push(rel + '(数字族的 unicode-range 没覆盖拉丁字母)')
  if (!css.includes('"tttgbnumber", "HYWenHei-55W"')) hangulBad.push(rel + '(body 字体栈不是数字族在前、汉字族兜底)')
}
check('八个搬迁页：数字族接住数字与拉丁、汉字族只认汉字、不出现插件外的具名字体',
  hangulBad.length === 0, hangulBad.join(' | '))

// ==================== 版权行：layout 与固定高度 ====================
// #原石 / #体力 用的是 resources/html/layout/default.html（原版 genshin 没有页脚），
// 补了页脚后容器若仍写死 height，版权行会被截掉一半。
const layoutDefault = fs.readFileSync(path.join(resRoot, 'html', 'layout', 'default.html'), 'utf8')
check('默认版式带版权行（#原石 / #体力 出图页脚）',
  /\{\{@sys\.copyright\}\}/.test(layoutDefault) && /class="logo"/.test(layoutDefault))
const fixedHeightBad = []
for (const rel of ['html/ledger/ledger-gs.css', 'html/player/daily-note-gs.css']) {
  const css = fs.readFileSync(path.join(resRoot, rel), 'utf8')
  const box = (/\.container\s*\{[^}]*\}/.exec(css) || [''])[0]
  if (/(?<![\w-])height:\s*\d/.test(box)) fixedHeightBad.push(rel)
}
check('用默认版式的页面容器不再写死 height（否则底部队版权行被裁）',
  fixedHeightBad.length === 0, fixedHeightBad.join(' | '))

// ==================== #全部记录：一行 6 个（与原版一致） ====================
// 原版一行 6 个卡片（每池框只有 465px）；两栏拉到 690px 时会被塞进 8 个，
// 卡面变小、手机上看不清（2026-12 反馈）。容器收到 1100px，按 6 列铺满。
const allLogCss = fs.readFileSync(path.join(resRoot, 'gacha', 'all-log.css'), 'utf8')
check('#全部记录 一行 6 个五星（与原版一致）',
  /\.five-list\s*\{[^}]*grid-template-columns:\s*repeat\(6,\s*1fr\)/s.test(allLogCss))
check('#全部记录 容器宽 1100px（6 列 70px 卡片刚好铺满，不留行尾空档）',
  /\.container\s*\{[^}]*width:\s*1100px/s.test(allLogCss) && /\.five-item\s*\{[^}]*width:\s*100%/s.test(allLogCss))


finish()
