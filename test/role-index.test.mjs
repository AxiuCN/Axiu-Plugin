/**
 * 数据总览整形（model/mys/roleIndex.js）
 *
 * 覆盖：上限防呆、宝箱获取率、家园行、地图探索的地区合并与跳过、七圣卡片、上限表读取。
 */
import fs from 'node:fs'
import { importMod, installFrameworkStubs, checker } from './_helper.mjs'

installFrameworkStubs()
const { check, finish } = checker()
const { shapeExplore, exploreView, limitDisplay, loadLimits, splitNumUnit } = await importMod('model/mys/roleIndex.js')

console.log('=== 上限防呆 ===')
{
  const ok = limitDisplay(79, 121)
  check('正常区间显示 x/y', ok.text === '79/121' && ok.percent === 65.3 && !ok.stale, JSON.stringify(ok))

  const stale = limitDisplay(1850, 1844)
  check('超过上限只显示已获得并标注', stale.text === '1850（上限待更新）' && stale.percent === null && stale.stale, JSON.stringify(stale))

  const empty = limitDisplay(5, 0)
  check('上限缺失只显示已获得', empty.text === '5' && empty.percent === null, JSON.stringify(empty))

  check('上限表可读且含成就', loadLimits().achievement > 0, JSON.stringify(loadLimits()).slice(0, 60))

  check('正常区间把当前值与上限拆开（模板分字重渲染）', ok.num === '79' && ok.extra === '121', JSON.stringify(ok))
  check('超上限不给出上限（避免 1850/1844 误导）', stale.extra === '', JSON.stringify(stale))
}

const limits = {
  achievement: 1844,
  avatar: 121,
  way_point: 839,
  domain: 74,
  common_chest: 3838,
  exquisite_chest: 3372,
  precious_chest: 1073,
  luxurious_chest: 410,
  magic_chest: 416,
  anemoculus: 66,
  geoculus: 131,
  electroculus: 181,
  dendroculus: 271,
  hydroculus: 271,
  pyroculus: 271,
  moonoculus: 271,
  iceculus: 140
}

const indexData = {
  role: { nickname: '阿修', level: 60, region: '天空岛', game_head_icon: 'https://x/head.png' },
  stats: {
    active_day_number: 840,
    spiral_abyss: '12-3',
    role_combat: { is_unlock: true, has_detail_data: true, max_round_id: 10, tarot_finished_cnt: 2 },
    hard_challenge: { is_unlock: true, has_data: true, difficulty: 6 },
    avatar_number: 79,
    full_fetter_avatar_num: 35,
    way_point_number: 882,
    domain_number: 74,
    achievement_number: 1850,
    common_chest_number: 3590,
    exquisite_chest_number: 3215,
    precious_chest_number: 1034,
    luxurious_chest_number: 398,
    magic_chest_number: 436,
    anemoculus_number: 66,
    geoculus_number: 131,
    electroculus_number: 181,
    dendroculus_number: 271,
    hydroculus_number: 271,
    pyroculus_number: 271,
    moonoculus_number: 271,
    iceculus_number: 230
  },
  homes: [{ level: 10, comfort_num: 65270, comfort_level_name: '贝阙珠宫', item_num: 11711, visit_num: 54 }],
  world_explorations: [
    { id: 1, name: '蒙德', exploration_percentage: 1000, level: 8, offerings: [] },
    { id: 6, name: '层岩巨渊', exploration_percentage: 1000, level: 0, offerings: [{ name: '流明石原矿', level: 10 }] },
    { id: 7, name: '层岩地下', exploration_percentage: 1000, level: 0, offerings: [] },
    { id: 10, name: '沉玉谷', exploration_percentage: 1000, level: 0, offerings: [{ name: '摹忆中枢', level: 10 }] },
    { id: 11, name: '来歆山', exploration_percentage: 1000, level: 0, offerings: [] },
    { id: 12, name: '沉玉谷·南陵', exploration_percentage: 1000, level: 0, offerings: [] },
    { id: 13, name: '沉玉谷·上谷', exploration_percentage: 1000, level: 0, offerings: [] },
    { id: 15, name: '纳塔', exploration_percentage: 1000, level: 0, offerings: [{ name: '燧石之火', level: 50 }] }
  ]
}

console.log('=== 总览整形 ===')
{
  const out = shapeExplore('100000001', indexData, { level: 10, avatar_card_num_gained: 26, avatar_card_num_total: 148, action_card_num_gained: 207, action_card_num_total: 953 }, limits)
  check('头部取角色信息', out.name === '阿修' && out.level === 60 && out.uid === '100000001', JSON.stringify({ name: out.name, level: out.level }))
  check('深渊/剧诗/危战文案', out.lines[0][1].text === '12-3' && out.lines[0][2].text === '第10幕 圣牌2' && out.lines[0][3].text === 'VI', JSON.stringify(out.lines[0]))
  check('成就超上限走防呆', out.lines[1][4].text === '1850（上限待更新）', out.lines[1][4].text)
  check('角色数按上限显示', out.lines[1][0].text === '79/121')
  check('宝箱总数按上限累计', out.lines[2][0].text === '8673/9109', out.lines[2][0].text)
  check('宝箱获取率有等级', /^[SCBA]\[.+%\]$/.test(out.lines[2][1].text), out.lines[2][1].text)
  check('冰神瞳走 iceculus 键', out.lines[4][4].text === '230（上限待更新）', out.lines[4][4].text)
  check('家园行存在', out.lines.length === 6 && out.lines[5][0].label === '家园等级', out.lines.length)
  check('七圣卡片', out.cards && out.cards.avatar === '26/148' && out.cards.action === '207/953', JSON.stringify(out.cards))
  check('探索地区数量（跳过 7/11/12/13）', out.areas.length === 4 && !out.areas.some(a => ['层岩地下', '来歆山'].includes(a.name)), out.areas.map(a => a.name).join(','))
  const mondstadt = out.areas.find(a => a.name === '蒙德')
  check('蒙德带声望', mondstadt.lines.some(l => l.name === '声望' && l.text === '8级'), JSON.stringify(mondstadt.lines))
  const chasm = out.areas.find(a => a.name === '层岩巨渊')
  check('层岩巨渊合并地下探索度', chasm.lines.some(l => l.name === '层岩地下' && l.text === '100%'), JSON.stringify(chasm.lines))
  check('层岩巨渊供奉名归一为流明石', chasm.lines.some(l => l.name === '流明石' && l.text === '10级'), JSON.stringify(chasm.lines))
  const chenyu = out.areas.find(a => a.name === '沉玉谷')
  check('沉玉谷合并地下三处', chenyu.lines.some(l => l.name === '沉玉谷·南陵') && chenyu.lines.some(l => l.name === '沉玉谷·上谷'), JSON.stringify(chenyu.lines))
  const natlan = out.areas.find(a => a.name === '纳塔')
  check('纳塔带供奉等级', natlan.lines.some(l => l.text === '50级'))
}

console.log('=== 宝箱超上限 ===')
{
  const out = shapeExplore('100000001', {
    ...indexData,
    stats: { ...indexData.stats, common_chest_number: 9999 }
  }, null, limits)
  check('宝箱超上限时百分比不再出现', out.lines[2][1].text.includes('上限待更新'), out.lines[2][1].text)
  check('七圣缺失时不渲染卡片', out.cards === false)
}

console.log('=== 数字与单位拆分（数字字体 / 正文字体）===')
{
  check('纯数字拆成 num', splitNumUnit('1234').num === '1234' && splitNumUnit('1234').unit === '')
  check('百分比拆出 %', splitNumUnit('87.5%').num === '87.5' && splitNumUnit('87.5%').unit === '%')
  check('等级拆出「级」', splitNumUnit('12级').num === '12' && splitNumUnit('12级').unit === '级')
  check('中文整段走 text', splitNumUnit('未解锁').text === '未解锁' && splitNumUnit('未解锁').num === '')
  check('「第12幕 圣牌3」不拆', splitNumUnit('第12幕 圣牌3').text === '第12幕 圣牌3')
  check('「12-3」不拆（别把后半截数字丢进正文字体）', splitNumUnit('12-3').text === '12-3')
  check('带说明的超上限不拆', splitNumUnit('1850（上限待更新）').text === '1850（上限待更新）')
}

console.log('=== 模板视图（genshin 原版 role-explore 字段）===')

{
  const basic = { level: 10, avatar_card_num_gained: 26, avatar_card_num_total: 148, action_card_num_gained: 207, action_card_num_total: 953 }
  const view = exploreView('100000001', indexData, basic, limits)
  check('头部字段对齐模板', view.gamename === '阿修' && view.gamelevel === 60 && view.gamefwq === '天空岛' && view.avatar === 'https://x/head.png', JSON.stringify([view.gamename, view.gamelevel, view.gamefwq]))
  check('行数据用 lable/num/extra/color', view.line[0][1].lable === '深境螺旋' && view.line[0][1].text === '12-3', JSON.stringify(view.line[0][1]))
  check('上限拆成 num/extra', view.line[1][0].num === '79' && view.line[1][0].extra === '121', JSON.stringify(view.line[1][0]))
  check('超上限整段落在 text 里（含中文不进数字字体）', view.line[1][4].text === '1850（上限待更新）' && view.line[1][4].num === '', JSON.stringify(view.line[1][4]))
  check('纯数字行走 num、不带 text', /^\d+$/.test(view.line[2][3].num) && view.line[2][3].text === '', JSON.stringify(view.line[2][3]))
  check('地图探索度拆成数字 + 单位', view.explor[0].line.every(l => l.unit === '%' || l.unit === '级' || l.text === ''), JSON.stringify(view.explor[0].line))
  check('宝箱获取率带颜色', /^#[0-9a-f]{6}$/i.test(view.line[2][1].color), view.line[2][1].color)
  check('带中文的评级整段走 text', view.line[2][1].text !== '' && view.line[2][1].num === '', JSON.stringify(view.line[2][1]))
  check('地图区块用 line 字段', Array.isArray(view.explor) && view.explor[0].line.length > 0 && view.explor[0].name === '纳塔', JSON.stringify(view.explor.map(e => e.name)))
  check('七圣召唤原样透传', view.basicInfo === basic)
  check('页头底图序号在 1~8', Number.isInteger(view.namecard) && view.namecard >= 1 && view.namecard <= 8, String(view.namecard))
  check('saveId 用 uid', view.saveId === '100000001')
}


console.log('=== 字体口径（表头/标签走汉仪文黑，数字走 tttgbnumber）===')
{
  const css = fs.readFileSync(new URL('../resources/html/player/role-explore.css', import.meta.url), 'utf8')
  check('注册了 HYWenHei-55W 且指向插件自有字体',
    /@font-face\s*\{[^}]*font-family:\s*"HYWenHei-55W"[^}]*HYWH-65W\.woff/s.test(css), '')
  check('body：数字族在前（表头的日期/ID 仍是数字体）、汉字族兜底',
    /body\s*\{[^}]*font-family:\s*"tttgbnumber",\s*"HYWenHei-55W"/s.test(css), (css.match(/body \{[^}]*\}/) || [''])[0])
  check('数字族的 @font-face 带 unicode-range（否则中文被抢成数字体）',
    /@font-face\s*\{[^}]*font-family:\s*"tttgbnumber"[^}]*unicode-range:/s.test(css), '')
  check('数字仍走 tttgbnumber', /\.num\s*\{[^}]*font-family:\s*"tttgbnumber"/s.test(css), '')
  check('单位（% / 级）跟数字同族、并保留字号与颜色继承（原版整串同色同号）',
    /\.num \.unit[^{]*\{[^}]*font-family:\s*"tttgbnumber",\s*"HYWenHei-55W"[^}]*color:\s*inherit[^}]*font-size:\s*inherit/s.test(css), '')
}

finish()
