/**
 * 抽卡记录导入导出（model/mys/gachaUigf.js + model/mys/gachaTransfer.js）
 *
 * 覆盖：
 * - UIGF / SRGF 解析：v4（hk4e/hkrpg 分键）、v2（list 平铺）、拒绝非标准文件与缺字段
 * - 导出：v4 / v2 结构、记录按时间升序、uigf_gacha_type 归并（301/400）、item_id 补齐、重复 id 去重
 * - 导入：按文件内容判定游戏、与本地记录按 id 合并（不覆盖本地）、只认已知卡池
 * - 名称补齐：只有 item_id 的记录用官方配置表回填名字与类型
 * - 文件落点与清理、文件名归一化（不写出目录）
 *
 * 数据目录走 AXIU_GACHA_DIR 指向临时目录，不碰仓库里的 data/；网络全部打桩。
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { importMod, installFrameworkStubs, checker, tmpDir } from './_helper.mjs'

const dataRoot = path.join(tmpDir, 'gacha-transfer')
fs.rmSync(dataRoot, { recursive: true, force: true })
process.env.AXIU_GACHA_DIR = dataRoot

/* ==================== 网络桩 ==================== */

const DICT = {
  gs: { 天空之刃: 11501, 旅行者: 10000005 },
  sr: { 三月七: 1224 }
}
const CONFIG = {
  gs: {
    data: {
      all_avatar: [{ id: '10000005', name: '旅行者', level: 5 }],
      all_weapon: [{ id: '11501', name: '天空之刃', level: 5 }]
    }
  },
  sr: {
    data: {
      avatar: [{ id: '1224', name: '三月七', rarity: 4 }],
      equipment: [{ id: '23000', name: '于夜色中', rarity: 5 }]
    }
  }
}

/** 供 #导入记录 两步交互下载的 UIGF 文件（原神，301 池一条新记录） */
const IMPORT_FILE = {
  info: { uid: '100000001', uigf_version: 'v2.3' },
  list: [{
    id: '5001', gacha_type: '301', item_type: '角色', name: '导入的新角色',
    rank_type: '5', time: '2024-05-01 10:00:00'
  }]
}

let dictMode = 'ok'
globalThis.fetch = async url => {
  const u = String(url)
  if (new URL(u).hostname === 'api.uigf.org') {
    if (dictMode === 'fail') throw new Error('network down')
    const game = u.includes('starrail') ? 'sr' : 'gs'
    return { ok: true, text: async () => JSON.stringify(DICT[game]) }
  }
  if (u.includes('platsimulator')) return { ok: true, json: async () => CONFIG.gs }
  if (u.includes('rpgsimulator')) return { ok: true, json: async () => CONFIG.sr }
  if (u.includes('download.test')) {
    return { ok: true, arrayBuffer: async () => Buffer.from(JSON.stringify({ hello: 1 })) }
  }
  if (u.includes('import.test')) {
    return { ok: true, arrayBuffer: async () => Buffer.from(JSON.stringify(IMPORT_FILE)) }
  }
  return { ok: false, status: 404 }
}

installFrameworkStubs()
const { check, finish } = checker()
const { default: GachaStore } = await importMod('model/mys/gachaStore.js')
const {
  parseImport, groupByPool, buildExport, detectGame
} = await importMod('model/mys/gachaUigf.js')
const {
  exportGacha, importGacha, resolveGachaUid, loadItemIds,
  safeImportName, urlFromMessage, nameFromUrl, downloadToFile, importFilePath
} = await importMod('model/mys/gachaTransfer.js')

const GS_UID = '100000001'
const SR_UID = '200000002'
const GS_POOL_FILE = path.join(dataRoot, 'gachaJson', '40001', GS_UID, '301.json')

/** 直接落一份本地记录（绕过命令层） */
function seedLocal (game, qq, uid, type, records) {
  const store = new GachaStore({ user_id: qq, isSr: game === 'sr' })
  store.uid = uid
  store.type = type
  store.writeJson(records)
}

/* ==================== 【1】解析 ==================== */

console.log('【1】UIGF / SRGF 解析')
{
  const v4 = {
    info: { export_time: '2026-01-01 00:00:00', export_app: 'x', export_app_version: '1', version: 'v4.0' },
    hk4e: [{
      uid: GS_UID, lang: 'zh-cn', timezone: 8,
      list: [{ uigf_gacha_type: '301', gacha_type: '301', item_id: '10000005', time: '2024-01-01 10:00:00', id: '1001' }]
    }]
  }
  const res = parseImport(v4)
  check('v4 文件解析成功', res.ok === true, JSON.stringify(res).slice(0, 120))
  check('v4 判定为原神', res.game === 'gs', String(res.game))
  check('v4 取到 UID 与记录', res.uid === GS_UID && res.list.length === 1, JSON.stringify([res.uid, res.list?.length]))

  const srgf = {
    info: { uid: SR_UID, srgf_version: 'v1.0' },
    list: [{ id: '2001', gacha_type: '11', item_type: '角色', name: '三月七', time: '2024-01-01 10:00:00' }]
  }
  const sr = parseImport(srgf)
  check('SRGF v2 解析成功并判定为星铁', sr.ok === true && sr.game === 'sr', JSON.stringify(sr).slice(0, 120))

  check('非 UIGF 文件被拒', parseImport({ foo: 1 }).ok === false, JSON.stringify(parseImport({ foo: 1 })))
  check('空记录被拒', parseImport({ hk4e: [{ uid: GS_UID, list: [] }] }).ok === false)
  check('缺 UID 被拒', parseImport({ hk4e: [{ list: [{ id: '1', gacha_type: '301', item_id: '1', time: '2024-01-01 10:00:00' }] }] }).ok === false)
  check('字段不足被拒（v2/v4 两套都不满足）', parseImport({
    hk4e: [{ uid: GS_UID, list: [{ time: '2024-01-01 10:00:00' }] }]
  }).ok === false)
  check('detectGame 认 hkrpg', detectGame({ hkrpg: [] }) === 'sr')
  check('detectGame 不认随机对象', detectGame({ list: [] }) === 'gs' && detectGame(null) === false)
}

/* ==================== 【2】分组 ==================== */

console.log('\n【2】按卡池分组')
{
  const gs = groupByPool([
    { gacha_type: '301' }, { gacha_type: '400', uigf_gacha_type: '301' },
    { gacha_type: '200', uigf_gacha_type: '200' }, { gacha_type: '100', uigf_gacha_type: '100' }
  ], 'gs')
  check('301 与 400 归到同一池', gs.groups['301']?.length === 2, JSON.stringify(Object.keys(gs.groups)))
  check('常驻单列', gs.groups['200']?.length === 1)
  check('不在支持范围的卡池计数跳过', gs.skipped === 1, String(gs.skipped))

  const sr = groupByPool([
    { gacha_type: '11' }, { gacha_type: '11' }, { gacha_type: '21' }
  ], 'sr')
  check('星铁按 gacha_type 分组', sr.groups['11']?.length === 2 && sr.groups['21']?.length === 1, JSON.stringify(Object.keys(sr.groups)))
}

/* ==================== 【3】导出结构 ==================== */

console.log('\n【3】导出结构（v4 / v2）')
const now = new Date('2026-12-02T12:00:00+08:00')
{
  const records = [
    { id: '1002', gacha_type: '301', name: '天空之刃', time: '2024-01-02 10:00:00' },
    { id: '1001', gacha_type: '301', name: '旅行者', time: '2024-01-01 10:00:00' }
  ]
  const v4 = buildExport({ game: 'gs', uid: GS_UID, records, appVersion: '2.7.0', itemIds: DICT.gs, now })
  check('v4 版本号', v4.info?.version === 'v4.0', String(v4.info?.version))
  check('v4 用 hk4e 分键', Array.isArray(v4.hk4e) && v4.hk4e[0].uid === GS_UID)
  check('v4 时区与语言', v4.hk4e[0].timezone === 8 && v4.hk4e[0].lang === 'zh-cn')
  check('导出按时间升序（旧在前）', v4.hk4e[0].list.map(r => r.id).join(',') === '1001,1002',
    v4.hk4e[0].list.map(r => r.id).join(','))
  check('item_id 按名字补齐', v4.hk4e[0].list[0].item_id === '10000005' && v4.hk4e[0].list[1].item_id === '11501',
    JSON.stringify(v4.hk4e[0].list.map(r => r.item_id)))
  check('导出时间可注入', v4.info.export_time === '2026-12-02 12:00:00', String(v4.info.export_time))
  check('导出时间戳为秒', v4.info.export_timestamp === String(Math.floor(now.getTime() / 1000)))
}
{
  const records = [
    { id: '3001', gacha_type: '400', name: '某角色', time: '2024-02-01 10:00:00' },
    { id: '3002', gacha_type: '200', name: '某武器', time: '2024-02-02 10:00:00' }
  ]
  const v4 = buildExport({ game: 'gs', uid: GS_UID, records, now })
  check('gacha_type 400 归到 uigf 301', v4.hk4e[0].list[0].uigf_gacha_type === '301', v4.hk4e[0].list[0].uigf_gacha_type)
  check('常驻保持 200', v4.hk4e[0].list[1].uigf_gacha_type === '200')
  check('已有 item_id 不被覆盖', buildExport({ game: 'gs', uid: GS_UID, records: [{ id: '1', name: '旅行者', item_id: '9', gacha_type: '301', time: '2024-01-01 10:00:00' }], itemIds: DICT.gs, now }).hk4e[0].list[0].item_id === '9')
}
{
  const v2 = buildExport({ game: 'gs', uid: GS_UID, records: [{ id: '1', gacha_type: '301', name: '旅行者', time: '2024-01-01 10:00:00' }], version: 'v2', now })
  check('v2 用 list 平铺', Array.isArray(v2.list) && !v2.hk4e, JSON.stringify(Object.keys(v2)))
  check('v2 标记 UIGF 2.3', v2.info.uigf_version === 'v2.3', String(v2.info.uigf_version))
  check('v2 带 uid 与时区', v2.info.uid === GS_UID && v2.info.region_time_zone === 8)

  const srgf = buildExport({ game: 'sr', uid: SR_UID, records: [{ id: '2', gacha_type: '11', name: '三月七', time: '2024-01-01 10:00:00' }], version: 'v2', now })
  check('星铁 v2 标记 SRGF 1.0', srgf.info.srgf_version === 'v1.0', String(srgf.info.srgf_version))
  check('星铁 v2 不写 uigf_version', srgf.info.uigf_version === undefined)

  const srV4 = buildExport({ game: 'sr', uid: SR_UID, records: [{ id: '2', gacha_type: '11', name: '三月七', time: '2024-01-01 10:00:00' }], itemIds: DICT.sr, now })
  check('星铁 v4 用 hkrpg 分键', Array.isArray(srV4.hkrpg) && !srV4.hk4e)
  check('星铁 v4 补齐 item_id', srV4.hkrpg[0].list[0].item_id === '1224', String(srV4.hkrpg[0].list[0].item_id))
}
{
  const records = [
    { id: '1234567890123', gacha_type: '301', name: 'A', time: '2024-01-01 10:00:00' },
    { id: 'dup', gacha_type: '301', name: 'B', time: '2024-01-01 10:00:00' },
    { id: 'dup', gacha_type: '301', name: 'C', time: '2024-01-01 10:00:00' },
    { gacha_type: '301', name: 'D', time: '2024-01-01 10:00:00' }
  ]
  const list = buildExport({ game: 'gs', uid: GS_UID, records, now }).hk4e[0].list
  const ids = list.map(r => r.id)
  check('13 位旧 id 补零到 19 位', ids.includes('1234567890123000000'), ids.join(','))
  check('重复 id 去重（非数字加 -dup）', ids.filter(id => id.startsWith('dup')).length === 2 &&
    new Set(ids).size === ids.length, ids.join(','))
  check('缺 id 按时间生成 19 位', list.some(r => /^\d{19}$/.test(r.id) && r.name === 'D'), ids.join(','))
}

/* ==================== 【4】导出落盘 ==================== */

console.log('\n【4】导出落盘与 UID 解析')
{
  seedLocal('gs', '40001', GS_UID, 301, [
    { id: '2002', gacha_type: '301', name: '天空之刃', item_type: '武器', rank_type: '5', time: '2024-03-02 10:00:00' },
    { id: '2001', gacha_type: '301', name: '旅行者', item_type: '角色', rank_type: '5', time: '2024-03-01 10:00:00' }
  ])

  const res = await exportGacha({ game: 'gs', qq: '40001', uid: GS_UID, appVersion: '2.7.0' })
  check('导出成功', res.ok === true, JSON.stringify(res).slice(0, 120))
  check('文件落在 <qq>/<uid>/<uid>.json', res.file?.replace(/\\/g, '/').endsWith(`/gachaJson/40001/${GS_UID}/${GS_UID}.json`), res.file)
  check('条数等于全部卡池记录数', res.count === 2, String(res.count))
  const written = JSON.parse(fs.readFileSync(res.file, 'utf8'))
  check('落盘内容是 v4', written.info?.version === 'v4.0' && written.hk4e?.[0]?.list?.length === 2)
  check('字典缓存到 <data>/uigf/gs.json', fs.existsSync(path.join(dataRoot, 'uigf', 'gs.json')))

  check('绑定 UID 有记录时优先用它', resolveGachaUid({ game: 'gs', qq: '40001', boundUid: GS_UID }) === GS_UID)
  check('无记录返回 false', resolveGachaUid({ game: 'gs', qq: '49999' }) === false)

  const empty = await exportGacha({ game: 'sr', qq: '40001', uid: SR_UID })
  check('无记录时导出返回原因', empty.ok === false && /暂无抽卡记录/.test(empty.reason), JSON.stringify(empty))
}

/* ==================== 【5】导入合并 ==================== */

console.log('\n【5】导入：与本地合并、不丢本地记录')
{
  seedLocal('gs', '40001', GS_UID, 301, [
    { id: '100', gacha_type: '301', name: '本地记录', item_type: '角色', rank_type: '3', time: '2024-01-01 09:00:00' },
    { id: '099', gacha_type: '301', name: '导入文件里没有的旧记录', item_type: '角色', rank_type: '3', time: '2023-12-31 09:00:00' }
  ])

  const json = {
    info: { uid: GS_UID, uigf_version: 'v2.3' },
    list: [
      { id: '101', gacha_type: '301', name: '新角色', item_type: '角色', rank_type: '5', time: '2024-01-02 10:00:00' },
      { id: '102', gacha_type: '301', name: '新武器', item_type: '武器', rank_type: '4', time: '2024-01-03 10:00:00' },
      { id: '100', gacha_type: '301', name: '同名覆盖', item_type: '角色', rank_type: '3', time: '2024-01-01 09:00:00' },
      { id: '900', gacha_type: '100', name: '新手池', item_type: '角色', rank_type: '5', time: '2024-01-04 10:00:00' }
    ]
  }
  const res = await importGacha({ qq: '40001', json })
  check('导入成功', res.ok === true, JSON.stringify(res).slice(0, 160))
  check('按文件内容判定为原神', res.game === 'gs')
  check('只新增 2 条', res.pools?.[0]?.added === 2, JSON.stringify(res.pools))
  check('总数 4 条（本地 2 + 新增 2）', res.pools?.[0]?.total === 4)
  check('不支持的卡池计入跳过', res.skipped === 1, String(res.skipped))

  const back = JSON.parse(fs.readFileSync(GS_POOL_FILE, 'utf8'))
  check('本地记录仍在', back.some(r => r.id === '100'))
  check('导入文件里没有的本地记录不被覆盖掉', back.some(r => r.id === '099'))
  check('同 id 由导入记录覆盖', back.find(r => r.id === '100')?.name === '同名覆盖', JSON.stringify(back.find(r => r.id === '100')))
  check('落盘按新在前排序', back.map(r => r.id).join(',') === '102,101,100,099', back.map(r => r.id).join(','))
}

console.log('\n【5b】导入：星铁文件按内容落到 srJson')
{
  const json = {
    info: { uid: SR_UID, srgf_version: 'v1.0' },
    list: [{ id: '2001', gacha_type: '11', item_id: '1224', time: '2024-01-01 10:00:00' }]
  }
  const res = await importGacha({ qq: '40002', json })
  check('星铁导入成功', res.ok === true && res.game === 'sr', JSON.stringify(res).slice(0, 120))
  const file = path.join(dataRoot, 'srJson', '40002', SR_UID, '11.json')
  check('写入星铁目录', fs.existsSync(file), file)
  const record = JSON.parse(fs.readFileSync(file, 'utf8'))[0]
  check('缺名字时用配置表补齐', record.name === '三月七' && record.item_type === '角色' && record.rank_type === '4',
    JSON.stringify(record))
}

/* ==================== 【6】工具函数 ==================== */

console.log('\n【6】文件名与链接')
{
  check('去掉路径穿越', safeImportName('../../etc/passwd', '40001') === 'passwd.json', safeImportName('../../etc/passwd', '40001'))
  check('中文名保留', safeImportName('记录.json', '40001') === '记录.json')
  check('无扩展名补 .json', safeImportName('mydata', '40001') === 'mydata.json')
  check('空名回退 QQ', safeImportName('', '40001') === '40001.json')
  check('消息里取链接', urlFromMessage('看看 https://x.test/a.json 谢谢') === 'https://x.test/a.json')
  check('链接尾巴标点去掉', urlFromMessage('https://x.test/a.json，') === 'https://x.test/a.json')
  check('query 里的文件名优先', nameFromUrl('https://x.test/d?filename=foo.json', 'b.json') === 'foo.json')
  check('其次取路径末段', nameFromUrl('https://x.test/a/b.json', 'b.json') === 'b.json')
  check('临时落点在 uigf 目录下', importFilePath('40001').replace(/\\/g, '/').includes('/uigf/import-40001-'))

  const dest = path.join(dataRoot, 'uigf', 'download.json')
  check('下载文件成功', await downloadToFile('https://x.test/download.test', dest) === true)
  check('下载内容落盘', JSON.parse(fs.readFileSync(dest, 'utf8')).hello === 1)
}

console.log('\n【6b】字典下载失败不阻断导出')
{
  fs.rmSync(path.join(dataRoot, 'uigf', 'gs.json'), { force: true })
  dictMode = 'fail'
  const dict = await loadItemIds('gs')
  check('下载失败返回空表', JSON.stringify(dict) === '{}', JSON.stringify(dict))
  const res = await exportGacha({ game: 'gs', qq: '40001', uid: GS_UID })
  check('无字典也能导出', res.ok === true, JSON.stringify(res).slice(0, 120))
  dictMode = 'ok'
}

/* ==================== 【7】命令入口 ==================== */

console.log('\n【7】命令入口：正则、群聊限制、两步导入')
const { gachaTransfer: TransferApp } = await importMod('apps/gachaTransfer.js')
{
  const app = new TransferApp()
  const match = (msg) => app.rule.filter(r => new RegExp(r.reg).test(msg)).map(r => r.fnc)
  check('#导入记录', match('#导入记录')[0] === 'importLog')
  check('#导入记录json', match('#导入记录json')[0] === 'importLog')
  check('#强制导入记录', match('#强制导入记录')[0] === 'importLog')
  check('#星铁导入记录（框架把 * 标准化为 #星铁）', match('#星铁导入记录')[0] === 'importLog')
  check('#原神导入记录', match('#原神导入记录')[0] === 'importLog')
  check('#导入记录一下 不匹配', match('#导入记录一下').length === 0)
  check('#导出记录', match('#导出记录')[0] === 'exportLog')
  check('#导出记录 v2', match('#导出记录 v2')[0] === 'exportLog')
  check('#导出记录v4', match('#导出记录v4')[0] === 'exportLog')
  check('#星铁强制导出记录v2', match('#星铁强制导出记录v2')[0] === 'exportLog')
  check('#导出记录 v3 不匹配', match('#导出记录 v3').length === 0)
}
{
  const replies = []
  const e = { user_id: '40001', isGroup: true, group_id: '90001', msg: '#导入记录', isSr: false, reply: async m => replies.push(String(m)) }
  const app = new TransferApp()
  app.e = e
  await app.importLog(e)
  check('群聊导入要求「强制」', /强制导入记录/.test(replies[0] || ''), replies.join('|'))
  check('提示用 # 前缀（原神）', replies[0]?.includes('【#强制导入记录】'), replies[0])

  replies.length = 0
  const sr = { user_id: '40001', isGroup: true, group_id: '90001', msg: '#星铁导入记录', isSr: true, reply: async m => replies.push(String(m)) }
  app.e = sr
  await app.importLog(sr)
  check('星铁提示用 * 前缀', sr.reply && replies[0]?.includes('【*强制导入记录】'), replies[0])
}
{
  // 私聊：先回执，再收文件；文件按内容（原神）落库
  const replies = []
  const e = { user_id: '40001', isGroup: false, msg: '#导入记录', isSr: false, reply: async m => replies.push(String(m)) }
  const app = new TransferApp()
  app.e = e
  await app.importLog(e)
  check('私聊第一步提示发文件', /Json 文件/.test(replies[0] || ''), replies.join('|'))

  const fileEvent = {
    user_id: '40001', isGroup: false, msg: '', isSr: false,
    file: { name: '旧记录.json', url: 'https://x.test/import.test' },
    reply: async m => replies.push(String(m))
  }
  app.e = fileEvent
  await app.gachaImportFile()
  check('导入回执含成功与新增条数', /导入成功/.test(replies[1] || '') && /新增 1/.test(replies[1] || ''), replies.slice(1).join('|'))
  check('导入回执点名文件名', (replies[1] || '').includes('旧记录.json'), replies[1])
  check('临时文件已删除', fs.readdirSync(path.join(dataRoot, 'uigf')).every(f => !f.startsWith('import-')), JSON.stringify(fs.readdirSync(path.join(dataRoot, 'uigf'))))
  const back = JSON.parse(fs.readFileSync(GS_POOL_FILE, 'utf8'))
  check('入口导入的记录已落盘', back.some(r => r.id === '5001' && r.name === '导入的新角色'), back.map(r => r.id).join(','))
}
{
  // 非文件消息不消费上下文，交回给其它插件
  const app = new TransferApp()
  const e = { user_id: '40002', isGroup: false, msg: '随便聊聊', isSr: false, reply: async () => {} }
  app.e = e
  check('普通消息不消费上下文', await app.gachaImportFile() === false)
}
{
  // 群聊导出：先拒绝，再「强制」成功发送并删文件
  const replies = []
  const sent = []
  const e = {
    user_id: '40001', isGroup: true, group_id: '90001', msg: '#导出记录', isSr: false,
    group: { sendFile: async file => sent.push(file) },
    reply: async m => replies.push(String(m))
  }
  const app = new TransferApp()
  app.e = e
  await app.exportLog(e)
  check('群聊导出要求「强制」', /强制导出记录/.test(replies[0] || ''), replies.join('|'))
  check('未强制时不发文件', sent.length === 0)

  const forced = { ...e, msg: '#强制导出记录', reply: async m => replies.push(String(m)) }
  app.e = forced
  await app.exportLog(forced)
  check('导出回执含条数', /导出成功/.test(replies[1] || '') && /共 \d+ 条/.test(replies[1] || ''), replies.slice(1).join('|'))
  check('发送了导出文件', sent.length === 1 && sent[0].endsWith('.json'), JSON.stringify(sent))
  check('发送后删除临时导出文件', !fs.existsSync(sent[0]), sent[0])
}
{
  // 发送失败：不能先报「导出成功」，且临时文件仍要清掉
  const replies = []
  const sent = []
  const e = {
    user_id: '40001', isGroup: true, group_id: '90001', msg: '#强制导出记录', isSr: false,
    group: { sendFile: async file => { sent.push(file); throw new Error('upload failed') } },
    reply: async m => replies.push(String(m))
  }
  const app = new TransferApp()
  app.e = e
  await app.exportLog(e)
  check('发送失败时不报导出成功', !replies.some(m => /导出成功/.test(m)), replies.join('|'))
  check('发送失败给出原因与下一步', /导出失败/.test(replies[0] || '') && /稍后重试/.test(replies[0] || ''), replies[0])
  check('发送失败也删除临时文件', sent.length === 1 && !fs.existsSync(sent[0]), JSON.stringify(sent))
}

console.log('\n=== 导出时间与宿主时区无关（TZ=UTC 子进程判别） ===')
if (!process.env.AXIU_TZ_CHILD) {
  // 本机是 UTC+8，旧写法（getFullYear/getHours）在这里也过；真正的判别是 UTC 主机。
  // 用子进程把 TZ 改掉再跑一遍本套件：那一遍红了，说明 export_time 又回到「按宿主时区」。
  let out = ''
  let ok = false
  try {
    out = execFileSync(process.execPath, [fileURLToPath(import.meta.url)], {
      env: { ...process.env, TZ: 'UTC', AXIU_TZ_CHILD: '1' },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    })
    ok = true
  } catch (e) {
    out = String(e.stdout || '') + String(e.stderr || '')
  }
  const m = out.match(/结果：通过 (\d+) \/ 失败 (\d+)/)
  check('TZ=UTC 下同样全部通过（export_time 固定东八区）', ok && m && Number(m[2]) === 0,
    m ? `子进程 通过 ${m[1]} / 失败 ${m[2]}` : '子进程没有输出结果行：' + out.slice(-200))
}

finish()
