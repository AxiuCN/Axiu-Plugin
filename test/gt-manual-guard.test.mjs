/**
 * 手动过码 HTTP 接口的入参守卫（`model/GT-Manual/GT-Manual.js`）
 *
 * 回归的是「普通对象当 map」引出的两个真问题（CodeQL 报的是 reflected-xss，根因在这里）：
 * - `isRegister[key]` / `tmp[key]` / `result[key]` 用 `{}` 时，`constructor`、`__proto__`
 *   这些原型链上的名字一律被判为真值，守卫形同虚设；`GET /GTest/register/constructor`
 *   会把 `Object` 构造函数喂给 `res.send` 而抛错。
 * - `POST /GTest/validate/__proto__` 能改掉 `result` 的原型，之后任意 key 的
 *   `get_validate` 都会取到同一份伪造结果。
 *
 * 现在三处 map 换成无原型对象，四个路由再各自过 `KEY_RE`（6 位字母，与 register 的
 * key 生成规则对齐）。套件直接调 handler，不监听端口、不联网。
 */
import fs from 'node:fs'
import { checker, importMod, installFrameworkStubs, mod } from './_helper.mjs'

installFrameworkStubs()
const { default: GT_Manual } = await importMod('model/GT-Manual/GT-Manual.js')
const { check, finish } = checker()

/** 最小 res 替身：记录 send 的内容 */
const mkRes = () => {
  const out = { sent: undefined, finished: false }
  out.send = (v) => { out.sent = v; return out }
  out.status = () => out
  out.end = () => out
  return out
}
/** next 替身：记录被拒时的消息（有值即表示进了错误分支） */
const mkNext = () => { const calls = []; return { calls, fn: (m) => calls.push(m) } }

const gt = new GT_Manual()

console.log('=== 原型链名字必须被挡在门外 ===')
for (const bad of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']) {
  const res = mkRes()
  const nx = mkNext()
  gt.index({ params: { key: bad } }, res, nx.fn)
  check(`index 拒绝 ${bad}（不进 res.send）`, nx.calls.length === 1 && res.sent === undefined, String(res.sent))

  const res2 = mkRes()
  const nx2 = mkNext()
  gt.get_register({ params: { key: bad } }, res2, nx2.fn)
  check(`get_register 拒绝 ${bad}`, nx2.calls.length === 1 && res2.sent === undefined, String(res2.sent))

  const res3 = mkRes()
  const nx3 = mkNext()
  gt.get_validate({ params: { key: bad } }, res3, nx3.fn)
  check(`get_validate 拒绝 ${bad}`, nx3.calls.length === 1, String(res3.sent))
}

console.log('\n=== validate 不能改掉 result 的原型 ===')
{
  const res = mkRes()
  const nx = mkNext()
  gt.validate({ params: { key: '__proto__' }, body: { validate: 'FORGED' } }, res, nx.fn)
  check('validate 拒绝 __proto__', nx.calls.length === 1, String(res.sent))

  // 真正的伪造形态：把目标 key 直接写进 body，冒充 result 的原型成员
  const resForged = mkRes()
  const nxForged = mkNext()
  gt.validate({ params: { key: '__proto__' }, body: { ABCDEF: { validate: 'FORGED' } } }, resForged, nxForged.fn)
  check('validate 拒绝带 key 名的 __proto__ 载荷', nxForged.calls.length === 1, String(resForged.sent))

  const probe = mkRes()
  gt.get_validate({ params: { key: 'ABCDEF' } }, probe, () => {})
  check('未注册的 key 取不到伪造结果', probe.sent?.data === null, JSON.stringify(probe.sent))
}

console.log('\n=== 正常流程不被误伤 ===')
{
  const resReg = mkRes()
  gt.register({ body: { gt: 'G', challenge: 'C' } }, resReg, () => {})
  const link = resReg.sent?.data?.link || ''
  const key = (link.match(/\/GTest\/([A-Za-z]+)$/) || [])[1]
  check('register 返回 6 位字母 key', /^[A-Za-z]{6}$/.test(key || ''), String(link))

  const resIdx = mkRes()
  gt.index({ params: { key } }, resIdx, () => {})
  check('合法 key 正常渲染页面', typeof resIdx.sent === 'string' && resIdx.sent.includes(`key="${key}"`), String(resIdx.sent).slice(0, 60))

  const resG = mkRes()
  gt.get_register({ params: { key } }, resG, () => {})
  check('合法 key 取回 gt/challenge（统一信封：data.gt / data.challenge）',
    resG.sent?.status === 0 && resG.sent?.data?.gt === 'G' && resG.sent?.data?.challenge === 'C', JSON.stringify(resG.sent))
  const cfg = resG.sent && resG.sent.data
  check('页面 script.js 的取值方式（res.data）能拿到 gt/challenge',
    cfg?.gt === 'G' && cfg?.challenge === 'C', JSON.stringify(cfg))

  const resG2 = mkRes()
  const nxG2 = mkNext()
  gt.get_register({ params: { key } }, resG2, nxG2.fn)
  check('一次性：再取被拒', nxG2.calls.length === 1 && resG2.sent === undefined, JSON.stringify(resG2.sent))

  const resV = mkRes()
  gt.validate({ params: { key }, body: { validate: 'V' } }, resV, () => {})
  const resGV = mkRes()
  gt.get_validate({ params: { key } }, resGV, () => {})
  check('validate 正常写入并可读回', resGV.sent?.data?.validate === 'V', JSON.stringify(resGV.sent))

  const resIdx2 = mkRes()
  const nxIdx2 = mkNext()
  gt.index({ params: { key } }, resIdx2, nxIdx2.fn)
  check('validate 之后该 key 不再可进入页面', nxIdx2.calls.length === 1, String(resIdx2.sent))
}

console.log('\n=== 非 6 位字母的 key 一律拒绝（长度/字符越界） ===')
for (const bad of ['', 'ABC', 'ABCDEFG', 'ABC1EF', 'ABC-EF', '../etc']) {
  const res = mkRes()
  const nx = mkNext()
  gt.index({ params: { key: bad } }, res, nx.fn)
  check(`index 拒绝 ${JSON.stringify(bad)}`, nx.calls.length === 1 && res.sent === undefined)
}


console.log('=== 页面资源自托管（issue #3：img-hut.top 已 404） ===')
{
  /** 带 type / sendFile 的 res 替身 */
  const mkFileRes = () => {
    const out = { sent: undefined, finished: false }
    out.type = (v) => { out.mediaType = v; return out }
    out.sendFile = (file, cb) => { out.sent = file; if (cb) cb(null); return out }
    out.send = (v) => { out.sent = v; return out }
    out.status = () => out
    out.end = () => out
    return out
  }

  const resCss = mkFileRes()
  const nxCss = mkNext()
  gt.asset({ params: { file: 'style.css' } }, resCss, nxCss.fn)
  check('style.css 由本地文件提供',
    typeof resCss.sent === 'string' && /assets[\\/]style\.css$/.test(resCss.sent) && nxCss.calls.length === 0,
    String(resCss.sent))

  const resJs = mkFileRes()
  const nxJs = mkNext()
  gt.asset({ params: { file: 'script.js' } }, resJs, nxJs.fn)
  check('script.js 由本地文件提供',
    typeof resJs.sent === 'string' && /assets[\\/]script\.js$/.test(resJs.sent),
    String(resJs.sent))

  const resBg = mkFileRes()
  const nxBg = mkNext()
  gt.asset({ params: { file: 'Hutao_Hyacinthsora.webp' } }, resBg, nxBg.fn)
  check('背景图由 assets 下的原图提供且为 image/webp',
    resBg.mediaType === 'image/webp' && typeof resBg.sent === 'string' && /assets[\\/]Hutao_Hyacinthsora\.webp$/.test(resBg.sent) && nxBg.calls.length === 0,
    String(resBg.sent))

  const cssSrc = fs.readFileSync(mod('model/GT-Manual/assets/style.css'), 'utf8')
  check('style.css 背景用原图 70% center / cover（不拉伸）', /url\('Hutao_Hyacinthsora\.webp'\)\s+70%\s+center\s*\/\s*cover\s+no-repeat/.test(cssSrc), '')
  check('按钮为液态玻璃（半透明底 + backdrop-filter + 胶囊圆角）',
    /#btn\s*\{[^}]*background:\s*rgba\(40,28,28,\.30\)[^}]*backdrop-filter:\s*blur\(14px\)[^}]*border-radius:\s*999px/.test(cssSrc) || /#btn\s*\{[^}]*background:\s*rgba\(40,28,28,\.30\)[\s\S]*?border-radius:\s*999px/.test(cssSrc), '')
  check('卡片为浅色磨砂玻璃（半透明底 + backdrop-filter）',
    /#captcha\s*\{[^}]*background:\s*rgba\(255,255,255,\.58\)[\s\S]*?backdrop-filter:\s*blur\(18px\)/.test(cssSrc), '')
  check('页脚版权行为深色玻璃胶囊（深色底 + 白字 + 模糊）',
    /\.copyright\s*\{[^}]*background:\s*rgba\(0,0,0,\.32\)[^}]*backdrop-filter:\s*blur\(8px\)[^}]*color:\s*rgba\(255,255,255,\.92\)/.test(cssSrc), '')
  check('样式含无 backdrop-filter 的实色回退', /@supports not \(\(backdrop-filter: blur\(1px\)\) or \(-webkit-backdrop-filter: blur\(1px\)\)\)/.test(cssSrc), '')

  for (const bad of ['GT-Manual.js', '../GT-Manual.js', 'jquery.min.js', '', 'constructor', '__proto__', 'toString']) {
    const resBad = mkFileRes()
    const nxBad = mkNext()
    gt.asset({ params: { file: bad } }, resBad, nxBad.fn)
    check(`assets 白名单拒绝 ${JSON.stringify(bad)}`, nxBad.calls.length === 1 && resBad.sent === undefined, String(resBad.sent))
  }

  // 注册一个 key，再渲染页面，检查引用的资源地址
  const resReg = mkFileRes()
  gt.register({ body: { gt: 'gt-token', challenge: 'challenge-token' } }, resReg, () => {})
  const key = String(resReg.sent?.data?.link || '').split('/').pop()
  check('register 返回带 key 的链接', /^[A-Za-z]{6}$/.test(key), key)

  const resPage = mkFileRes()
  gt.index({ params: { key } }, resPage, () => {})
  const html = String(resPage.sent || '')
  check('页面不再引用 img-hut.top', !html.includes('img-hut.top'), html.slice(0, 120))
  check('页面引用本地 style.css', html.includes('/GTest/assets/style.css'), '')
  check('页面引用本地 script.js', html.includes('/GTest/assets/script.js'), '')
  check('gt.js 走极验官方 SDK', /https:\/\/static\.geetest\.com\/static\/js\/gt\.0\.4\.9\.js/.test(html), '')
  check('页面不再引入 jquery', !html.includes('jquery'), '')
  check('页脚版权行为 TRSS-Yunzai / Axiu-Plugin 版本号',
    /Created By (TRSS-Yunzai|Yunzai-Bot)( v[\d.]+)? & Axiu-Plugin v[\d.]+/.test(html), '')
  check('页脚不再出现 Copyright GT-Manual', !html.includes('Copyright GT-Manual'), '')

  // 交互：页面加载即取参初始化（点一次就能验证）；验证成功后同一个按钮点第二次关闭页面
  const scriptSrc = fs.readFileSync(mod('model/GT-Manual/assets/script.js'), 'utf8')
  check('script.js 页面加载即调用 load() 取参', /^\s*load\(\)\s*$/m.test(scriptSrc), '')
  check('script.js 取参走统一信封的 res.data', /var cfg = res && res\.data/.test(scriptSrc), '')
  check('script.js 按钮在 ready 状态触发 verify()（一次点击）', /state === 'ready' && captchaObj\) return captchaObj\.verify\(\)/.test(scriptSrc), '')
  check('script.js 验证成功后按钮文案与可点状态', /state = 'verified'[\s\S]*?setBtn\('已验证，请回到聊天窗口', true\)/.test(scriptSrc), '')
  check('script.js 已验证状态下点击按钮关闭页面', /state === 'verified'\) return closePage\(\)/.test(scriptSrc) && /window\.close\(\)/.test(scriptSrc), '')
}

finish()
