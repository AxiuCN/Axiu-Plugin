/**
 * 外部审查 C 组（3 项）的回归
 *
 * - #9 星铁「垫 N」兜底方向：记录规范是「新在前」，旧实现固定从数组末尾（最旧端）数
 * - #10 排行榜名次与展示值必须来自同一次观测：名次取最优、`extra` 却取最新
 * - #7 锅巴写 MihoyoBBSTools 模板：模板缺节会 TypeError、未提交的键被默认值抹掉、非原子写
 */
import fs from 'node:fs'
import path from 'node:path'
import YAML from 'yaml'
import { checker, importMod, installFrameworkStubs, pluginRoot, tmpDir } from './_helper.mjs'

/* ---------------- 锅巴配置目录重定向（不碰仓库 config/） ---------------- */
const cfgDir = path.join(tmpDir, 'review-c-cfg')
fs.rmSync(cfgDir, { recursive: true, force: true })
fs.mkdirSync(cfgDir, { recursive: true })
for (const name of ['config.yaml.example', 'group_config.yaml.example', 'MihoyoBBSTools_config.yaml.example']) {
  const src = path.join(pluginRoot, 'config', name)
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(cfgDir, name))
}
process.env.AXIU_CONFIG_DIR = cfgDir

const store = installFrameworkStubs()
globalThis.plugin = class { constructor (cfg = {}) { Object.assign(this, cfg) } }
globalThis.logger.error = () => {}
globalThis.logger.warn = () => {}

const { currentPity } = await importMod('model/srGacha.js')
const { default: Gs } = await importMod('model/gsChallengeRank.js')
const { default: Sr } = await importMod('model/srChallengeRank.js')
const { supportGuoba } = await importMod('guoba/index.js')

const { check, finish } = checker()

console.log('=== #9 垫抽方向：规范记录是「新在前」，要从下标 0 数 ===')
{
  // 新在前：最新一条是 2 个垫抽，然后才是五星
  const records = [
    { rank_type: '3', id: 'c' },
    { rank_type: '3', id: 'b' },
    { rank_type: '5', id: 'a' }
  ]
  check('新在前：垫抽为最新的 2 连（旧实现返回 0）', currentPity(records, 'newest') === 2, String(currentPity(records, 'newest')))
  check('旧在前：同一条数组倒过来数同样得 2', currentPity([...records].reverse(), 'oldest') === 2,
    String(currentPity([...records].reverse(), 'oldest')))

  const noFive = [{ rank_type: '3' }, { rank_type: '3' }, { rank_type: '3' }]
  check('整池没五星时等于总条数', currentPity(noFive) === 3, String(currentPity(noFive)))
  check('最新一条就是五星时垫抽为 0', currentPity([{ rank_type: '5' }, { rank_type: '3' }]) === 0,
    String(currentPity([{ rank_type: '5' }, { rank_type: '3' }])))
  check('空数组返回 0', currentPity([]) === 0 && currentPity(null) === 0)
}

console.log('\n=== #10 名次与展示值来自同一次观测 ===')
{
  const SID = '1001'
  const uidKeyOf = (uid) => `Axiu:gsAbyss:rank:uid:${uid}`
  const abyssData = ({ floor = '12-3', star = 3, battles = 20 } = {}) => ({
    max_floor: floor,
    floors: [{ index: 12, star }],
    total_battle_times: battles,
    total_star: star,
    start_time: 1700000000
  })
  const slotOf = (uid) => JSON.parse(store.strings.get(uidKeyOf(uid)))[0][SID]

  store.strings.clear()
  store.zsets.clear()
  const uid = '100009001'
  await Gs.report(uid, '10001', '123', 0, abyssData({ floor: '12-3', star: 3, battles: 20 }), SID)
  // 更差的一次观测：层数退到 11-3，战斗次数涨到 30
  await Gs.report(uid, '10001', '123', 0, abyssData({ floor: '11-3', star: 3, battles: 30 }), SID)
  const slot = slotOf(uid)
  check('名次键字段保持最优（12-3）', slot.scores.floor === 123, String(slot.scores.floor))
  check('展示层数也保持最优（旧实现会变成 11-3）', slot.extra.max_floor === '12-3', String(slot.extra.max_floor))
  check('累计类字段按最新刷新（战斗 30）', slot.extra.battle_num === 30, String(slot.extra.battle_num))
  check('scores 里的累计字段同样刷新', slot.scores.battle === -30, String(slot.scores.battle))

  // 成绩变好：名次与展示一起更新
  await Gs.report(uid, '10001', '123', 0, abyssData({ floor: '12-3', star: 9, battles: 31 }), SID)
  const slot2 = slotOf(uid)
  check('成绩变好时展示值跟着最优走', slot2.extra.max_floor === '12-3' && slot2.extra.max_floor_star === 9,
    `${slot2.extra.max_floor}/${slot2.extra.max_floor_star}`)
}

console.log('\n=== #10 星铁侧同样成立 ===')
{
  const SID = '1001'
  const key = (uid) => `Axiu:challenge:rank:uid:${uid}`
  const srData = ({ score = 100, battles = 5 } = {}) => ({
    // extractScores 读的是 all_floor_detail[0]（最深一层）+ max_floor + battle_num
    max_floor: '2',
    battle_num: battles,
    all_floor_detail: [{ index: 2, star_num: 3, score, round_num: 1 }],
    schedule_id: SID,
    start_time: 1700000000
  })
  store.strings.clear()
  store.zsets.clear()
  const uid = '200009001'
  await Sr.report(uid, '10001', '123', 1, srData({ score: 500, battles: 5 }), SID)
  await Sr.report(uid, '10001', '123', 1, srData({ score: 100, battles: 9 }), SID)
  const slot = JSON.parse(store.strings.get(key(uid)))[1][SID]
  check('更差的分不覆盖名次键', slot.scores.score === 500, String(slot.scores.score))
  check('展示总分也保持 500（旧实现会变成 100）', slot.extra.total_score === 500, String(slot.extra.total_score))
  check('累计类字段仍刷新（战斗 9）', slot.extra.battle_num === 9, String(slot.extra.battle_num))
}

console.log('\n=== #7 锅巴写模板：未提交的键沿用文件值 ===')
{
  const info = supportGuoba().configInfo
  const Result = { ok: () => ({ status: 'ok' }), error: msg => ({ status: 'error', msg }) }
  const bbsPath = path.join(cfgDir, 'MihoyoBBSTools_config.yaml')

  // 用完整的参考模板，先把 like 手动打开
  fs.copyFileSync(path.join(pluginRoot, 'config', 'MihoyoBBSTools_config.yaml.example'), bbsPath)
  const full = YAML.parse(fs.readFileSync(bbsPath, 'utf8'))
  full.mihoyobbs = { ...(full.mihoyobbs || {}), enable: true, checkin: true, like: true }
  fs.writeFileSync(bbsPath, YAML.stringify(full), 'utf8')

  const data = info.getConfigData()
  check('读回时 like 是文件里的 true', data['mihoyobbs.like'] === true, String(data['mihoyobbs.like']))
  delete data['mihoyobbs.like'] // 模拟面板没提交这个键
  const res = await info.setConfigData(data, { Result })
  check('保存成功', res?.status === 'ok', JSON.stringify(res))
  const after = YAML.parse(fs.readFileSync(bbsPath, 'utf8'))
  check('未提交的 like 沿用文件值（旧实现被默认 false 抹掉）', after.mihoyobbs?.like === true, JSON.stringify(after.mihoyobbs))
}

console.log('\n=== #7 锅巴写模板：模板缺节不炸、原子写 ===')
{
  const info = supportGuoba().configInfo
  const Result = { ok: () => ({ status: 'ok' }), error: msg => ({ status: 'error', msg }) }
  const bbsPath = path.join(cfgDir, 'MihoyoBBSTools_config.yaml')

  // 故意给一份缺 games.cn.genshin / web_activity 的模板
  fs.writeFileSync(bbsPath, [
    'account:',
    '  cookie: ""',
    'mihoyobbs:',
    '  enable: true',
    '  checkin: true',
    'games:',
    '  cn:',
    '    enable: true',
    '  os: {}',
    ''
  ].join('\n'), 'utf8')

  const data = info.getConfigData()
  let res
  let threw = false
  try {
    res = await info.setConfigData(data, { Result })
  } catch {
    threw = true
  }
  check('模板缺节时保存不抛 TypeError', threw === false)
  check('保存成功（旧实现报 Cannot set properties of undefined）', res?.status === 'ok', JSON.stringify(res))

  const after = YAML.parse(fs.readFileSync(bbsPath, 'utf8'))
  check('缺的节被逐层建出来', after.games?.cn?.genshin?.checkin === true, JSON.stringify(after.games?.cn))
  check('web_activity 也建出来了', after.web_activity?.enable === false, JSON.stringify(after.web_activity))

  const leftovers = fs.readdirSync(cfgDir).filter(f => f.includes('.tmp') || f.endsWith('.bak'))
  check('原子写不留临时文件', leftovers.length === 0, leftovers.join(','))
}

finish()