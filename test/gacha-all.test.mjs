/**
 * 全部抽卡记录（model/mys/gachaAll.js + apps/gachaAllLog.js + resources/gacha/all-log.*）
 *
 * 覆盖：
 * - 单池统计：五星间隔（新在前）、保底/歪、四星最多、未知五星剔除、无五星池
 * - UP 判定：常驻五星算歪；历史限定角色按时间窗判定；武器不参与歪
 * - 总览两行：角色 / 常驻 / 武器 / 集录 / 新手 各自的字段与单位（星铁用星琼）
 * - 组装：多池汇总、各池五星卡片补齐、字段齐全（测试关掉图标，不加载 miao）
 * - 命令入口：正则与优先级、无记录时的引导文案
 * - 模板：真实编译（UP 角标数量、空位、各池时间、样式与图片存在）
 *
 * 不联网、不出图（模板只编译）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { appRoot, checker, importMod, installFrameworkStubs, pluginRoot, tmpDir } from './_helper.mjs'

const { check, finish } = checker()
installFrameworkStubs()
if (!globalThis.plugin) {
  globalThis.plugin = class {
    constructor (options = {}) { Object.assign(this, options) }
  }
}

const dataRoot = path.join(tmpDir, 'gacha-all')
fs.rmSync(dataRoot, { recursive: true, force: true })
process.env.AXIU_GACHA_DIR = dataRoot

const { analysePool, buildLine, buildAllLog, checkIsUp, ALL_POOLS } = await importMod('model/mys/gachaAll.js')
const { default: GachaStore } = await importMod('model/mys/gachaStore.js')

/** 造一条记录 */
const rec = (id, rank, name, itemType = '角色', time = '2024-01-01 12:00:00') => ({
  id: String(id), uid: '100000001', name, item_type: itemType, rank_type: String(rank), gacha_type: '301', time
})

/* ==================== 【1】单池统计 ==================== */

console.log('【1】单池统计')
{
  // 新在前：3★，胡桃(5)，3★，3★，莫娜(5)
  const records = [
    rec(5, 3, '三星'),
    rec(4, 5, '胡桃'),
    rec(3, 3, '三星'),
    rec(2, 3, '三星'),
    rec(1, 5, '莫娜')
  ]
  const stats = analysePool(records, { game: 'gs', type: 301 })
  check('总抽数', stats.allNum === 5, String(stats.allNum))
  check('五星数', stats.fiveNum === 2, String(stats.fiveNum))
  check('未出五星（距最新五星）', stats.noFiveNum === 1, String(stats.noFiveNum))
  check('五星间隔按新在前算（胡桃 3 抽）', stats.fiveLog[0]?.num === 3, JSON.stringify(stats.fiveLog.map(f => f.num)))
  check('最旧五星取剩余抽数（莫娜 1）', stats.fiveLog[1]?.num === 1, String(stats.fiveLog[1]?.num))
  check('五星顺序新在前', stats.fiveLog.map(f => f.name).join(',') === '胡桃,莫娜', stats.fiveLog.map(f => f.name).join(','))
  check('常驻五星算歪', stats.fiveLog[1].isUp === false && stats.wai === 1, JSON.stringify({ isUp: stats.fiveLog[1].isUp, wai: stats.wai }))
  check('限定五星算 UP', stats.fiveLog[0].isUp === true)
  check('五星平均', stats.fiveAvg === 2, String(stats.fiveAvg))
  check('小保底不歪按大保底扣（0.0%）', stats.noWaiRate === '0.0', stats.noWaiRate)
  check('UP 平均 = (总抽 - 未出五星) / UP 数', stats.isvalidNum === 4, String(stats.isvalidNum))
  check('UP 花费 = UP 平均 × 160', stats.upYs === '640', String(stats.upYs))
  check('五星历史取首末记录', stats.firstTime === '2024-01-01 12:00' && stats.lastTime === '2024-01-01 12:00', `${stats.firstTime}~${stats.lastTime}`)
  check('武器池最大抽数 80，其余 90', analysePool([], { game: 'gs', type: 302 }).max === 80 && stats.max === 90)
}
{
  // 三个五星、间隔不同：每个五星拿到的是「它到上一个（更旧）五星」的抽数
  const records = [
    rec(8, 3, '三星'),
    rec(7, 5, '胡桃'),
    rec(6, 3, '三星'),
    rec(5, 3, '三星'),
    rec(4, 3, '三星'),
    rec(3, 5, '钟离'),
    rec(2, 3, '三星'),
    rec(1, 5, '莫娜')
  ]
  const stats = analysePool(records, { game: 'gs', type: 301 })
  check('三个五星的间隔各自独立（4 / 2 / 1）',
    stats.fiveLog.map(f => f.num).join(',') === '4,2,1',
    stats.fiveLog.map(f => `${f.name}:${f.num}`).join(','))
}

{
  // 四星：两个不同四星，取出现最多的；未出四星 = 距最新四星的抽数
  const records = [
    rec(6, 3, '三星'),
    rec(5, 4, '四星武器', '武器'),
    rec(4, 3, '三星'),
    rec(3, 4, '四星武器', '武器'),
    rec(2, 4, '四星角色'),
    rec(1, 3, '三星')
  ]
  const stats = analysePool(records, { game: 'gs', type: 301 })
  check('四星总数', stats.fourNum === 3, String(stats.fourNum))
  check('四星最多', stats.maxFour.name === '四星武器' && stats.maxFour.num === 2, JSON.stringify(stats.maxFour))
  check('四星武器计数', stats.weaponFourNum === 2, String(stats.weaponFourNum))
  check('未出四星 = 1（最新记录是三星）', stats.noFourNum === 1, String(stats.noFourNum))
  check('四星平均', stats.fourAvg === Math.round((6 - 1) / 3), String(stats.fourAvg))
}
{
  // 全无五星
  const stats = analysePool([rec(2, 3, '三星'), rec(1, 4, '四星')], { game: 'gs', type: 200 })
  check('无五星时未出五星 = 总抽数', stats.noFiveNum === 2 && stats.fiveLog.length === 0, JSON.stringify({ noFiveNum: stats.noFiveNum }))
  check('无五星时平均为 0', stats.fiveAvg === 0)
}
{
  // 未知五星剔除，并把它的抽数从总抽数里扣掉
  const records = [rec(5, 3, '三星'), rec(4, 5, '未知'), rec(3, 3, '三星'), rec(2, 3, '三星'), rec(1, 5, '胡桃')]
  const stats = analysePool(records, { game: 'gs', type: 301 })
  check('未知五星被剔除', stats.fiveLog.length === 1 && stats.fiveLog[0].name === '胡桃', JSON.stringify(stats.fiveLog.map(f => f.name)))
  check('未知五星的抽数从总数扣除', stats.allNum === 2, String(stats.allNum))
  check('五星数同步扣减', stats.fiveNum === 1, String(stats.fiveNum))
}

for (const [game, type] of [['gs', 301], ['sr', 12]]) {
  const stats = analysePool([
    rec(6, 4, '凝光'), rec(5, 3, '三星'), rec(4, 3, '三星'),
    rec(3, 3, '三星'), rec(2, 4, '凝光'), rec(1, 3, '三星')
  ], { game, type })
  check(game + ' 最新抽是四星，未出为零', stats.noFourNum === 0)
  check(game + ' 两个已完成区间分别为 2 和 4 抽', stats.fourAvg === 3)
  const none = analysePool([rec(2, 5, '莫娜'), rec(1, 3, '三星')], { game, type })
  check(game + ' 尚无四星，未出等于有效总抽数', none.noFourNum === 2 && none.fourAvg === 0)
}
{
  const stats = analysePool([
    rec(6, 5, '胡桃'), rec(5, 5, '未知'), rec(4, 3, '三星'),
    rec(3, 3, '三星'), rec(2, 3, '三星'), rec(1, 4, '凝光')
  ], { game: 'gs', type: 301 })
  check('扣除未知五星区间，四星统计不混入被扣的抽数',
    stats.allNum === 1 && stats.noFourNum === 1 && stats.fourNum === 0 && stats.fourAvg === 0)
  check('未知五星不计入歪和保底', stats.wai === 0 && stats.bigNum === 0 && stats.noWaiRate === '100.0')
}
{
  const latest = rec(3, 4, '保留角色', '角色', '2026-12-01 00:00:00')
  const list = [latest, rec(2, 5, '未知', '光锥'), rec(1, 4, '剔除光锥', '光锥')]
  const stats = analysePool(list, { game: 'sr', type: 12 })
  check('四星最多、光锥数和时间只使用保留记录', stats.allNum === 1 && stats.fourNum === 1 &&
    stats.maxFour.name === '保留角色' && stats.weaponFourNum === 0 && stats.weaponNum === 0 &&
    stats.firstTime === '2026-12-01 00:00' && stats.lastTime === stats.firstTime)
  check('原始导入记录未删改', list.length === 3 && list[1].name === '未知')
}

/* ==================== 【2】UP 判定 ==================== */

console.log('\n【2】UP 判定')
{
  check('常驻五星算歪（莫娜）', checkIsUp({ name: '莫娜', itemType: '角色' }) === false)
  check('普通限定算 UP（胡桃）', checkIsUp({ name: '胡桃', itemType: '角色' }) === true)
  check('武器不参与歪', checkIsUp({ name: '护摩之杖', itemType: '武器' }) === true)
  check('历史限定：当期限定区间内算 UP（刻晴 2021）',
    checkIsUp({ name: '刻晴', itemType: '角色', time: '2021-02-20 12:00:00' }) === true)
  check('历史限定：进常驻之后算歪（刻晴 2024）',
    checkIsUp({ name: '刻晴', itemType: '角色', time: '2024-02-20 12:00:00' }) === false)
  check('历史限定：缺时间按歪处理', checkIsUp({ name: '刻晴', itemType: '角色' }) === false)
  check('星铁常驻（姬子）算歪', checkIsUp({ name: '姬子', itemType: '角色' }) === false)
}

/* ==================== 【3】总览两行 ==================== */

console.log('\n【3】总览两行（分池字段）')
{
  const labels = (stats) => buildLine(stats).flat().map(i => i.lable)
  const mk = (type, game = 'gs') => analysePool([rec(2, 5, '胡桃'), rec(1, 3, '三星')], { game, type })

  const role = labels(mk(301))
  check('角色池：小保底不歪 / UP平均 / UP花费', ['小保底不歪', 'UP平均', 'UP花费原石'].every(k => role.includes(k)), role.join(','))
  check('角色池：五星常驻', role.includes('五星常驻'))
  check('星铁角色池：UP 花费单位是星琼', labels(mk(11, 'sr')).includes('UP花费星琼'), labels(mk(11, 'sr')).join(','))
  check('常驻池：五星武器 / 四星最多', labels(mk(200)).includes('五星武器') && labels(mk(200)).includes('四星最多'), labels(mk(200)).join(','))
  check('武器池：四星武器', labels(mk(302)).includes('四星武器'), labels(mk(302)).join(','))
  check('集录池：五星武器', labels(mk(500)).includes('五星武器'), labels(mk(500)).join(','))
  check('新手池（星铁 2）：五星光锥', buildLine(mk(2, 'sr')).flat().some(i => i.lable === '五星光锥'), labels(mk(2, 'sr')).join(','))
  check('每行列数与模板 5 列一致', buildLine(mk(301)).every(row => row.length === 5))
}

/* ==================== 【4】组装 ==================== */

console.log('\n【4】组装（多池汇总）')
{
  const seed = (game, qq, uid, type, records) => {
    const store = new GachaStore({ user_id: qq, isSr: game === 'sr' })
    store.uid = uid
    store.type = type
    store.writeJson(records)
  }
  seed('gs', '41001', '100000001', 301, [rec(4, 5, '胡桃'), rec(3, 3, '三星'), rec(2, 5, '莫娜'), rec(1, 3, '三星')])
  seed('gs', '41001', '100000001', 200, [rec(2, 5, '迪卢克'), rec(1, 3, '三星')])

  const data = await buildAllLog({ qq: '41001', uid: '100000001', game: 'gs', icons: false })
  check('两池都有数据', data.data.length === 2, String(data.data.length))
  check('数据按角色在前', data.data.map(p => p.type).join(',') === '301,200', data.data.map(p => p.type).join(','))
  check('池名带中文', data.data[0].typeName === '角色' && data.data[1].typeName === '常驻')
  check('左栏只放角色池', data.columns.find(c => c.key === 'main')?.pools.map(p => p.type).join(',') === '301',
    JSON.stringify(data.columns.map(c => ({ key: c.key, types: c.pools.map(p => p.type) }))))
  check('右栏放其余池', data.columns.find(c => c.key === 'side')?.pools.map(p => p.type).join(',') === '200')
  check('池名标题 = 池名 + 池', data.data[0].title === '角色池' && data.data[1].title === '常驻池', data.data.map(p => p.title).join(','))
  check('总抽数 = 各池之和', data.totalNum === 6, String(data.totalNum))
  check('五星卡片不再补空位（长度 = 实际五星数）',
    data.data.map(p => p.fiveLog.length).join(',') === '2,1', data.data.map(p => p.fiveLog.length).join(','))
  check('五星带颜色档', data.data[0].fiveLog[0]?.className === 'gold', String(data.data[0].fiveLog[0]?.className))
  check('测试关掉图标时 icon 为空', data.data[0].fiveLog[0]?.icon === '')
  check('没有记录的池不出现（武器池）', !data.data.some(p => p.type === 302))
}
{
  const data = await buildAllLog({ qq: '41999', uid: '100000001', game: 'gs', icons: false })
  check('无数据时返回空列表', data.data.length === 0 && data.totalNum === 0)
  check('无数据时没有栏目', data.columns.length === 0)
}
{
  // 版式顺序：左栏只有角色池，右栏依次是武器/常驻/集录（星铁：光锥/联动/常驻/新手）
  const sideTypes = (game) => ALL_POOLS[game].filter(p => p.col === 'side').map(p => p.type).join(',')
  const mainTypes = (game) => ALL_POOLS[game].filter(p => p.col === 'main').map(p => p.type).join(',')
  check('原神左栏只有角色池', mainTypes('gs') === '301', mainTypes('gs'))
  check('原神右栏顺序：武器 → 常驻 → 集录', sideTypes('gs') === '302,200,500', sideTypes('gs'))
  check('星铁左栏只有角色池', mainTypes('sr') === '11', mainTypes('sr'))
  check('星铁右栏顺序：光锥 → 角色联动 → 光锥联动 → 常驻 → 新手', sideTypes('sr') === '12,21,22,1,2', sideTypes('sr'))
}

/* ==================== 【5】命令入口 ==================== */

console.log('\n【5】命令入口')
const { gachaAllLog: AllApp } = await importMod('apps/gachaAllLog.js')
{
  const app = new AllApp()
  const fncOf = (msg) => app.rule.find(r => new RegExp(r.reg).test(msg))?.fnc
  check('#全部记录', fncOf('#全部记录') === 'allLog')
  check('#全部抽卡记录', fncOf('#全部抽卡记录') === 'allLog')
  check('#星铁全部记录', fncOf('#星铁全部记录') === 'allLog')
  check('#原神全部记录', fncOf('#原神全部记录') === 'allLog')
  check('#全部记录一下 不匹配', fncOf('#全部记录一下') === undefined)
  check('#角色记录 不抢（归 miao）', fncOf('#角色记录') === undefined)
  check('priority 早于 genshin gcLog(300)', app.priority < 300, String(app.priority))
}
{
  const replies = []
  const e = {
    user_id: '41002', isSr: false, msg: '#全部记录', uid: '',
    reply: async m => replies.push(String(m))
  }
  const app = new AllApp()
  const ok = await app.allLog(e)
  check('无记录时给出引导', ok === true && /暂无抽卡记录/.test(replies[0] || ''), replies.join('|'))
  check('原神引导 #更新抽卡记录', (replies[0] || '').includes('#更新抽卡记录'), replies[0])
}
{
  const replies = []
  const e = {
    user_id: '41003', isSr: true, msg: '#星铁全部记录', uid: '',
    reply: async m => replies.push(String(m))
  }
  const app = new AllApp()
  await app.allLog(e)
  check('星铁引导 *更新星铁抽卡记录', (replies[0] || '').includes('*更新星铁抽卡记录'), replies[0])
}

/* ==================== 【6】模板 ==================== */

console.log('\n【6】模板编译')
{
  const require = createRequire(path.join(appRoot, 'package.json'))
  const tplModule = require('art-template')
  const template = tplModule.default || tplModule
  const tplPath = path.join(pluginRoot, 'resources', 'gacha', 'all-log.html')
  const resRoot = path.join(pluginRoot, 'resources')

  const seed = (type, records) => {
    const store = new GachaStore({ user_id: '41004', isSr: false })
    store.uid = '100000001'
    store.type = type
    store.writeJson(records)
  }
  seed(301, [rec(3, 5, '胡桃', '角色', '2024-05-01 10:00:00'), rec(2, 5, '莫娜', '角色', '2024-04-01 10:00:00'), rec(1, 3, '三星', '武器', '2024-03-01 10:00:00')])
  seed(200, [rec(1, 5, '迪卢克', '角色', '2024-02-01 10:00:00')])

  const data = await buildAllLog({ qq: '41004', uid: '100000001', game: 'gs', icons: false })
  const compile = (extra = {}) => template.compile(fs.readFileSync(tplPath, 'utf8'), { filename: tplPath, cache: false })({
    _res_path: resRoot.replace(/\\/g, '/') + '/',
    defaultLayout: path.join(resRoot, 'common', 'layout', 'default.html'),
    sys: { copyright: 'test' },
    _miao_path: '/miao/',
    ...data,
    ...extra
  })

  let html = ''
  let err = ''
  try {
    html = compile()
  } catch (e) {
    err = e?.message ?? String(e)
  }
  check('编译成功', !err, err)
  check('标题与汇总进入 HTML', html.includes('原神抽卡记录') && html.includes('共 4 抽'), html.match(/共 \d+ 抽/)?.[0])
  check('每个池都有卡片', (html.match(/class="pool-card"/g) || []).length === 2)
  check('两栏都渲染', (html.match(/class="all-col all-col-/g) || []).length === 2)
  check('左栏是角色池', /all-col-main[\s\S]*?角色池/.test(html))
  check('右栏是其余池', /all-col-side[\s\S]*?常驻池/.test(html))
  check('卡片头用池名标题', (html.match(/class="pool-name"/g) || []).length === 2 &&
    html.includes('<div class="pool-name">角色池</div>'), (html.match(/pool-name">[^<]*/g) || []).join('|'))
  check('卡片不再重复 UID', !html.includes('UID:'), (html.match(/UID[^<]*/g) || []).slice(0, 3).join('|'))
  check('不再用胶囊标签展示池名', !/class="pool-tag"/.test(html))
  check('卡片头是各池自己的抽数与五星数', html.includes('共 3 抽 · 2 个五星') && html.includes('共 1 抽 · 1 个五星'),
    (html.match(/共 \d+ 抽 · \d+ 个五星/g) || []).join('|'))
  check('UP 角标只给 UP 的五星（莫娜不算）', (html.match(/class="five-up"/g) || []).length === 1,
    String((html.match(/class="five-up"/g) || []).length))
  check('各池用自己的五星历史时间（旧 ~ 新）', html.includes('2024-03-01 10:00 ~ 2024-05-01 10:00') && html.includes('2024-02-01 10:00 ~ 2024-02-01 10:00'),
    (html.match(/五星历史[^<]*/g) || []).join(' | '))
  check('空数据也能编译', (() => {
    try {
      compile({ data: [], totalNum: 0 })
      return true
    } catch { return false }
  })())

  // 样式与图片
  check('样式表链接存在', (html.match(/href="[^"]*gacha\/all-log\.css"/) || []).length === 1)
  for (const asset of ['all-log.css', 'images/bg5.png', 'images/genshin-logo.png', 'images/starrail-logo.png']) {
    check(`资源存在：${asset}`, fs.existsSync(path.join(resRoot, 'gacha', asset)), path.join(resRoot, 'gacha', asset))
  }
  const css = fs.readFileSync(path.join(resRoot, 'gacha', 'all-log.css'), 'utf8')
  check('CSS 引用的底图存在', css.includes('bg5.png') && fs.existsSync(path.join(resRoot, 'gacha', 'images', 'bg5.png')))
  check('CSS 只用 Axiu 自带字体（Number / YS）', /font-family:[^;]*Number/.test(css) && !/tttgbnumber|HYWenHei/.test(css))
  // 左右两栏必须等宽：曾用 flex: 0 0 820px 写死左栏，右栏被挤窄
  check('两栏由 .all-col 均分（flex: 1 1 0）', /\.all-col\s*\{[^}]*flex:\s*1 1 0/.test(css), css.match(/\.all-col\s*\{[^}]*\}/)?.[0] || '')
  check('没有给单侧栏写死宽度', !/\.all-col-(main|side)\s*\{[^}]*flex:\s*0 0/.test(css))
}

finish()
