/**
 * 终局页（危战 / 剧诗）版式与官方对齐的回归
 *
 * 依据 2026-11-29 的「原神终局查询页 UI 对照评估」+ 其修订版，逐条回官方 H5 的原始
 * 模板与编译 CSS 核实后落地：
 * - #1 剧诗「奇妙助益 / 神秘收获」丢掉 `is_enhanced` → 缺官方「已强化」角标
 * - #2 联动/特殊角色（10000062 / 10000117 / 10000118）官方强制 rarity=105 底图
 * - #3 危战第二段赋光吃不到官方 `tw-mt-4`（被自有 `.plus-block{margin:0 auto}` 抹掉）
 * - #4 最佳纪录条按官方 `.best-record`：高 60 / 内边距 32 / 勋章 72 + 右距 10 / 难度>5 用金色
 * - #5 收尾分割线下间距 74 → 40；官方只在「单人 + 有赋光」时画这条线，多人页没有
 *
 * 数据层（`buildRoleData` / `buildAvatarsMap`）不对外导出，用源码断言守住口径；
 * 模板层能渲的一律真渲。
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { appRoot, checker, pluginRoot } from './_helper.mjs'

const { check, finish } = checker()

const require = createRequire(path.join(appRoot, 'package.json'))
const tplModule = require('art-template')
const template = tplModule.default || tplModule

const resRoot = path.join(pluginRoot, 'resources', 'challenge')
const gsRoot = path.join(resRoot, 'GS')
const roleTpl = path.join(gsRoot, 'role.html')
const hardTpl = path.join(gsRoot, 'hard.html')

const renderTpl = (file, data) => {
  try {
    const src = fs.readFileSync(file, 'utf8')
    const html = template.compile(src, { filename: file, cache: false })({
      _res_path: path.join(pluginRoot, 'resources').replace(/\\/g, '/'),
      pluResPath: path.join(pluginRoot, 'resources').replace(/\\/g, '/') + '/',
      defaultLayout: path.join(pluginRoot, 'resources', 'common', 'layout', 'default.html'),
      sys: { copyright: 'test' },
      ...data
    })
    return { ok: true, html }
  } catch (err) {
    return { ok: false, error: err?.message ?? String(err) }
  }
}

/** 取某条选择器的声明块（够用即可，不处理嵌套与媒体查询） */
const ruleOf = (css, selector) => {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = new RegExp(esc + '\\s*\\{([^}]*)\\}').exec(css)
  return m ? m[1] : ''
}

const querySrc = fs.readFileSync(path.join(pluginRoot, 'modules', 'challenge', 'gsQuery.js'), 'utf8')
const hardCss = fs.readFileSync(path.join(gsRoot, 'hard.css'), 'utf8')
const hardOfficial = fs.readFileSync(path.join(gsRoot, 'hard-official.css'), 'utf8')
const hardSrc = fs.readFileSync(hardTpl, 'utf8')

/* ==================== 【1】剧诗「已强化」角标 ==================== */

console.log('【1】剧诗：奇妙助益 / 神秘收获的「已强化」角标')

const mkRound = ({ buffCards = [], choiceCards = [] } = {}) => ({
  medal: true,
  isTarot: false,
  tarot: 'I',
  roundId: 1,
  time: '2026.11.20 20:00:00',
  enemies: [],
  team: [{ id: 10000052, level: 90, type: 1, tag: '', image: '' }],
  buffLevel: 3,
  splendourBuffs: [{ icon: '/g/buff.webp', level: 2 }],
  buffs: buffCards,
  choices: choiceCards
})

const mkRoleData = (rounds) => ({
  uid: '100000001',
  role: {
    period: '2026.11.16-2026.12.16',
    difficulty: '卓越模式',
    difficultyId: 4,
    heraldry: 3,
    medalStat: '9/10',
    totalUseTime: '',
    best: { round: 10, tarot: 0, total: 10 },
    stat: { coin: 1200, bonus: 0, rent: 0, totalCoin: 1200 },
    medals: [true, false],
    fightStats: [],
    fastest: [],
    rounds
  },
  avatars: {
    10000052: { face: '/g/face.webp', level: 90, star: 5, elemIcon: 'elemicon-pyro.png', starBg: 'roleStarBg5.1ff411a0.png' }
  }
})

const enhancedBuff = renderTpl(roleTpl, mkRoleData([mkRound({ buffCards: [{ icon: '/g/buff.webp', enhanced: true }] })]))
check('奇妙助益带 enhanced 时渲染出「已强化」', enhancedBuff.ok && enhancedBuff.html.includes('已强化'), enhancedBuff.error)
check('角标是 buff-icon 之后的 span（官方 .not-expand-buff>div>span 样式才会命中）',
  enhancedBuff.ok && /<div data-v-01e78b74><div class="buff-icon"[^>]*>[\s\S]*?<\/div><span data-v-01e78b74>已强化<\/span><\/div>/.test(enhancedBuff.html),
  enhancedBuff.error)

const plainBuff = renderTpl(roleTpl, mkRoleData([mkRound({ buffCards: [{ icon: '/g/buff.webp' }] })]))
check('没有 enhanced 时不渲染「已强化」', plainBuff.ok && !plainBuff.html.includes('已强化'), plainBuff.error)

const enhancedChoice = renderTpl(roleTpl, mkRoleData([mkRound({ choiceCards: [{ icon: '/g/card.webp', enhanced: true }] })]))
check('神秘收获同样支持「已强化」', enhancedChoice.ok && enhancedChoice.html.includes('已强化'), enhancedChoice.error)

check('数据层把 is_enhanced 带出来（并受档期开关控制）',
  /enhanced: !!c\.is_enhanced && allScheduleData/.test(querySrc))
check('档期开关沿用官方口径 schedule_id > 3',
  /const allScheduleData = !\(Number\.isFinite\(scheduleId\) && scheduleId <= 3\)/.test(querySrc))
check('官方样式已在子集里（加节点即可，无需重跑抽取器）',
  /\.not-expand-buff>div>span\[data-v-01e78b74\]\{/.test(fs.readFileSync(path.join(gsRoot, 'role-official.css'), 'utf8')))

/* ==================== 【2】特殊角色 105 档底图 ==================== */

console.log('\n【2】联动/特殊角色的稀有度底图（官方 rarity=105）')

check('STAR_BG 有 105 档', /105: 'roleStarBg105\.[0-9a-f]+\.png'/.test(querySrc))
check('SP 名单与官方一致（埃洛伊 / 奇偶男 / 奇偶女）',
  /const SP_CHARACTER_ID = \[10000062, 10000117, 10000118\]/.test(querySrc))
check('buildAvatarsMap 命中 SP 时取 105 档',
  /SP_CHARACTER_ID\.includes\(Number\(char\.id\)\)\s*\n?\s*\?\s*STAR_BG\[105\]/.test(querySrc))
check('其余角色仍按 miao 稀有度取 4/5 档',
  /STAR_BG\[char\.star \|\| 4\] \|\| STAR_BG\[4\]/.test(querySrc))

const bg105 = /105: '([^']+)'/.exec(querySrc)?.[1]
check('105 档底图文件确实在仓库里',
  !!bg105 && fs.existsSync(path.join(gsRoot, 'images', bg105)), String(bg105))

/* ==================== 【3】危战最佳纪录条 ==================== */

console.log('\n【3】危战最佳纪录条：按官方 .best-record 规格')

const mkHardData = (hardOver = {}) => ({
  uid: '100000001',
  hard: {
    period: '2026.11.16-2026.12.16',
    mode: 'single',
    modeLabel: '单人模式',
    difficulty: 6,
    difficultyName: '绝境',
    second: 120,
    medal: 'medal_vi.1234.png',
    plus: [10000052],
    noPlus: [],
    bosses: [{
      name: '第一间',
      second: 60,
      monster: { icon: '/g/monster.webp', level: 110 },
      team: [{ id: 10000052, level: 90, cons: 2 }],
      topHit: { id: 10000052, dps: 123456 },
      topTotal: { id: 10000052, dps: 654321 }
    }],
    ...hardOver
  },
  avatars: { 10000052: { face: '/g/face.webp', level: 90, star: 5, elemIcon: 'elemicon-pyro.png', starBg: 'roleStarBg5.1ff411a0.png' } }
})

const bestBar = ruleOf(hardCss, '.best-bar')
check('条高 60（官方 tw-h-7.5）', /height:\s*60px/.test(bestBar), bestBar)
check('左右内边距 32（官方 tw-px-4）', /padding:\s*0 32px/.test(bestBar), bestBar)
check('与首卡间距 32（官方 tw-mb-4）', /margin:\s*18px auto 32px/.test(bestBar), bestBar)
check('不再保留「条 + 卡 36px」的自有间距', !/\.best-bar \+ \.boss/.test(hardCss))

const medal = ruleOf(hardCss, '.best-medal')
check('勋章 72×72、右距 10（官方 tw-h-9 / tw-w-9 / tw-mr-[5px]）',
  /width:\s*72px/.test(medal) && /height:\s*72px/.test(medal) && /margin-right:\s*10px/.test(medal), medal)
check('时间金色为 #ffcc33（官方 tw-text-ys-g-func-yellow）',
  /#ffcc33/.test(ruleOf(hardCss, '.best-time.is-gold')))

const goldTime = renderTpl(hardTpl, mkHardData({ difficulty: 6 }))
check('绝境（难度 > 5）时间用金色', goldTime.ok && goldTime.html.includes('best-time is-gold'), goldTime.error)
const plainTime = renderTpl(hardTpl, mkHardData({ difficulty: 4, difficultyName: '险恶' }))
check('难度 ≤ 5 时间是白色', plainTime.ok && plainTime.html.includes('class="best-time"') && !plainTime.html.includes('is-gold'), plainTime.error)
check('标题色与官方 tw-text-gt-l-text-white-2 一致',
  /color:\s*rgba\(255, 255, 255, 0\.9\)/.test(ruleOf(hardCss, '.best-title')))

/* ==================== 【4】收尾分割线 ==================== */

console.log('\n【4】收尾分割线：下间距 40，且只在单人 + 有赋光时渲染')

const divider = ruleOf(hardCss, '.tail-divider')
check('下间距 40（官方 tw-mb-5），不再是 74', /margin:\s*40px 30px 40px/.test(divider), divider)
check('仍保持 12px 高（官方 tw-h-1.5）', /height:\s*12px/.test(divider), divider)

const withDivider = renderTpl(hardTpl, mkHardData({ mode: 'single', plus: [10000052] }))
check('单人 + 有赋光 → 画线', withDivider.ok && withDivider.html.includes('tail-divider'), withDivider.error)

const noPlus = renderTpl(hardTpl, mkHardData({ mode: 'single', plus: [], noPlus: [] }))
check('没有赋光区块 → 不画线（官方这里也不画）',
  noPlus.ok && !noPlus.html.includes('tail-divider') && !noPlus.html.includes('plus-block'), noPlus.error)

const mpMode = renderTpl(hardTpl, mkHardData({ mode: 'mp', modeLabel: '多人模式', plus: [], noPlus: [] }))
check('多人模式 → 不画线（官方多人页整段没有）', mpMode.ok && !mpMode.html.includes('tail-divider'), mpMode.error)

const noPlusOnly = renderTpl(hardTpl, mkHardData({ mode: 'single', plus: [], noPlus: [10000052] }))
check('只有第二段赋光 → 照样画线', noPlusOnly.ok && noPlusOnly.html.includes('tail-divider'), noPlusOnly.error)

/* ==================== 【5】两段赋光的间距 ==================== */

console.log('\n【5】两段赋光之人：第二段的官方 tw-mt-4 不能被自有样式抹掉')

const plusBlock = ruleOf(hardCss, '.plus-block')
check('.plus-block 只写左右居中', /margin-left:\s*auto/.test(plusBlock) && /margin-right:\s*auto/.test(plusBlock), plusBlock)
check('.plus-block 不用 margin 简写（会把 tw-mt-4 的 margin-top 一起覆盖）', !/margin:/.test(plusBlock), plusBlock)
check('第二段赋光仍带官方 tw-mt-4', /class="plus-block tw-mt-4"/.test(hardSrc))
check('官方子集里 tw-mt-4 = 32', /\.tw-mt-4\{margin-top:calc\(16 \* var\(--gpx\)\)\}/.test(hardOfficial))
check('赋光标题 26px（官方 26 靠 html[mi18n-lang]，静态页必须明写）',
  /font-size:\s*26px/.test(ruleOf(hardCss, '.plus-block .plus-title')))

/* ==================== 【6】模式标注的两侧装饰 ==================== */

console.log('\n【6】模式标注：官方那两张装饰图（内联 base64 解出为文件）')

const modeLine = ruleOf(hardCss, '.mode-line')
check('文字 24px / 行高 36（官方 tw-text-xs + tw-leading-[18px]）',
  /font-size:\s*24px/.test(modeLine) && /line-height:\s*36px/.test(modeLine), modeLine)
check('文字色为官方 tw-text-gt-l-text-white-3（白 65%）', /rgba\(255, 255, 255, 0\.65\)/.test(modeLine), modeLine)
check('文字左右内边距 32（官方 tw-px-4）', /padding:\s*0 32px/.test(ruleOf(hardCss, '.mode-line span')))
check('装饰图 264×16（官方 tw-w-33 / tw-h-2）',
  /width:\s*264px/.test(ruleOf(hardCss, '.mode-orn')) && /height:\s*16px/.test(ruleOf(hardCss, '.mode-orn')))
check('两张装饰图文件都在仓库里',
  ['mode-orn-left.png', 'mode-orn-right.png'].every(f => fs.existsSync(path.join(gsRoot, 'images', f))))
check('模板引用左右两张图（不再用渐变细线）',
  /images\/mode-orn-left\.png/.test(hardSrc) && /images\/mode-orn-right\.png/.test(hardSrc) &&
  !/<i class="mode-orn">/.test(hardSrc))

const modeLineHtml = renderTpl(hardTpl, mkHardData({ modeLabel: '多人模式', mode: 'mp' }))
check('模式行渲染出两张图与文案',
  modeLineHtml.ok && modeLineHtml.html.includes('mode-orn-left.png') &&
  modeLineHtml.html.includes('mode-orn-right.png') && modeLineHtml.html.includes('多人模式'), modeLineHtml.error)

/* ==================== 【7】深渊出战次数榜的兜底字段 ==================== */

console.log('\n【7】深渊出战次数：头像与底图的兜底字段必须有人赋值')

check('出战榜条目补上接口头像（avatar_icon）', /icon: it\.avatar_icon \|\| ''/.test(querySrc))
check('miao 未收录时按接口 rarity 兜底底图',
  /SP_CHARACTER_ID\.includes\(Number\(it\.avatar_id\)\) \? STAR_BG\[105\] : \(STAR_BG\[rarity\] \|\| STAR_BG\[5\]\)/.test(querySrc))
check('已收录的角色不覆盖 avatars 里的底图（105 档才不会被 5★ 顶掉）',
  /starBg: known\s*\r?\n\s*\? ''/.test(querySrc))
check('出战榜角色也纳入 avatarIds 收集',
  /for \(const it of rawData\.reveal_rank \|\| \[\]\) \{\r?\n\s*if \(it\?\.avatar_id\) avatarIds\.add\(it\.avatar_id\)/.test(querySrc))

const abyssTpl = path.join(gsRoot, 'abyss.html')
const revealFallback = renderTpl(abyssTpl, {
  uid: '100000001',
  abyss: {
    period: '',
    total: 1,
    maxFloor: '',
    total_star: 0,
    reveal: [{ id: 99999999, star: 4, icon: '/g/new-face.webp', starBg: 'roleStarBg4.7a6c5841.png', value: 3 }],
    stats: [],
    floors: []
  },
  avatars: {}
})
check('avatars 缺条目时用条目自带的 icon 与 starBg 出图（旧数据只有 star）',
  revealFallback.ok && revealFallback.html.includes('/g/new-face.webp') &&
  revealFallback.html.includes('roleStarBg4.7a6c5841.png'), revealFallback.error)

/* ==================== 【8】页头：长群名片不能压到标题 ==================== */

console.log('\n【8】页头：长群名片走省略号，不压标题（三页同一套）')

for (const file of ['abyss.css', 'role.css', 'hard.css']) {
  const css = fs.readFileSync(path.join(gsRoot, file), 'utf8')
  const head = ruleOf(css, '.page-head')
  const left = ruleOf(css, '.head-left')
  const right = ruleOf(css, '.head-right')
  const name = ruleOf(css, '.head-name')
  const range = ruleOf(css, '.page-range')
  // 左栏按标题自然宽度占位（flex 0 0 auto）：一旦允许收缩，nowrap 的标题就会溢出到右栏
  check(`${file}：左栏不许收缩`, /flex:\s*0 0 auto/.test(left), left)
  check(`${file}：右栏吃掉剩余宽度且可收缩`, /flex:\s*1 1 auto/.test(right) && /min-width:\s*0/.test(right), right)
  check(`${file}：两栏间隔 16（标题末字不贴昵称）`, /gap:\s*16px/.test(head), head)
  check(`${file}：昵称单行 + 省略号`,
    /white-space:\s*nowrap/.test(name) && /overflow:\s*hidden/.test(name) && /text-overflow:\s*ellipsis/.test(name), name)
  check(`${file}：统计周期不折行`, /white-space:\s*nowrap/.test(range), range)
}

/* ==================== 【9】出图倍率的结论取证脚本 ==================== */

console.log('\n【9】出图倍率：只留取证脚本（1.5 倍需宿主渲染器支持，插件侧无法自行放大）')

check('提供「布局不变」的取证脚本', fs.existsSync(path.join(pluginRoot, 'scripts', 'check-dpr-layout.mjs')))
check('插件不向宿主传渲染器不认的字段（避免无效代码）',
  !/deviceScaleFactor/.test(fs.readFileSync(path.join(pluginRoot, 'components', 'render.js'), 'utf8')) &&
  !/'jpeg',\s*GS_RENDER_SCALE/.test(querySrc))

finish()