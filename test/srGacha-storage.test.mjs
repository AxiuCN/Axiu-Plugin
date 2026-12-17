/** 星铁抽卡本地存档保护：临时磁盘上跑完整同步，只替换官方响应。 */
import fs from 'node:fs'
import path from 'node:path'
import { checker, importMod, installFrameworkStubs, tmpFile } from './_helper.mjs'

installFrameworkStubs()
const { StarRailGachaService } = await importMod('model/srGacha.js')
const { importGacha, exportGacha } = await importMod('model/mys/gachaTransfer.js')
const { buildAllLog } = await importMod('model/mys/gachaAll.js')
const { check, finish } = checker()
const root = fs.mkdtempSync(tmpFile('sr-gacha-storage-'))
const cwd = process.cwd()
const uid = '200000001'
let nextQQ = 70000

function fixture (files = {}) {
  const qq = String(++nextQQ)
  const dir = path.join(root, 'data', 'srJson', qq, uid)
  const file = name => path.join(dir, name)
  if (Object.keys(files).length) fs.mkdirSync(dir, { recursive: true })
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(file(name), body)
  const sync = ({ failLast, stars = [], total = 0 } = {}) => new StarRailGachaService({
    poolDelayMs: 0,
    fetch: async url => {
      const { pathname, searchParams } = new URL(url)
      const type = searchParams.get('gacha_type')
      const pool = pathname.endsWith('/five_star_list') && type
      const cards = type === '11' ? [{ total_count: total }] : []
      if (failLast && pool === '2') throw new Error('测试末池未能取数')
      return {
        ok: true,
        headers: { getSetCookie: () => ['e_hkrpg_token=fixture'] },
        json: async () => ({ retcode: 0, data: { cards, list: pool === '11' ? stars : [] } })
      }
    }
  }).updateByCookie({ qq, uid, region: 'prod_gf_cn', cookie: 'fixture=1' })
  const read = name => fs.readFileSync(file(name), 'utf8')
  const target = { qq, uid, game: 'sr', icons: false }
  const put = list => importGacha({ qq, json: { hkrpg: [{ uid, list }] } })
  return { dir, file, sync, read, put, target }
}

try {
  process.chdir(root)
  process.env.AXIU_GACHA_DIR = path.join(root, 'data')
  fs.mkdirSync(path.join(root, 'data', 'uigf'), { recursive: true })
  fs.writeFileSync(path.join(root, 'data', 'uigf', 'sr.json'), '{}')
  const fresh = fixture()
  check('全新目录可首建六个池', (await fresh.sync()).ok &&
    ['1', '2', '11', '12', '21', '22'].every(n => JSON.parse(fresh.read(n + '.json')).length === 0))
  check('已有空池可重复更新', (await fresh.sync()).ok)

  const history = '[{"id":"9","name":"符玄","rank_type":"5"},{"id":"8","name":"三月七","rank_type":4}]'
  for (const [label, data] of [
    ['真实记录', history],
    ['带 UTF-8 BOM 的真实记录', '\uFEFF' + history],
    ['没有 ID 的旧五星', '[{"name":"符玄","rank_type":"5"}]'],
    ['数值星级的旧五星', '[{"name":"符玄","rank_type":5,"id":"1"}]'],
    ['元数据尚未补齐的导入记录', '[{"id":"7","item_id":"1224","time":"2026-01-01 00:00:00"}]']
  ]) {
    const pool = fixture({ '11.json': data })
    check(label + '在远端无新增时原样保留', (await pool.sync()).ok && pool.read('11.json') === data)
  }

  const imported = fixture({ '11.json': '\uFEFF' + history })
  const stars = [{ id: '10', time: '2026-10-01 00:00:00', item: { name: '黄泉' }, gacha_count: 1 }]
  const update = await imported.sync({ stars })
  const stored = imported.read('11.json')
  const rows = JSON.parse(stored)
  check('有新增时仅追加新五星，保留原始逐抽记录', update.added === 1 &&
    rows[0].name === '黄泉' && JSON.stringify(rows.slice(1)) === history)
  check('同一批次重试不重复追加', (await imported.sync({ stars })).added === 0 && imported.read('11.json') === stored)

  // 同一批 5 抽：第 3 抽出金，之后垫 2 抽。接口仅返回五星及计数。
  const details = [2, 1, 0, -1, -2].map(i => ({
    id: String(1735689600 + i) + '000000101', uid, gacha_type: '11',
    time: new Date((1735689600 + 28800 + i) * 1000).toISOString().replace('T', ' ').slice(0, 19),
    name: i ? '箭镞' : '黄泉', rank_type: i ? '3' : '5',
    item_id: i ? '20001' : '1308', item_type: i ? '光锥' : '角色'
  }))
  const batch = { stars: [{ gacha_count: 2 }, { id: details[2].id, item: { name: '黄泉' }, gacha_count: 3 }] }
  const verify = async (pool, label) => {
    const { totalNum, data } = await buildAllLog(pool.target)
    check(label, totalNum === 5 && data[0].noFiveNum === 2 && data[0].fiveNum === 1)
  }
  const recent = fixture()
  await recent.put(details.slice(0, 2))
  await recent.sync(batch)
  await verify(recent, '补录更早的五星时扣除已有的两条垫抽')
  await recent.sync(batch)
  await verify(recent, '重复同步不改变已有垫抽')
  await recent.put(details.slice(3))
  await verify(recent, '导入早期明细可替换追加同步留下的间隔占位')

  const starOnly = fixture()
  await starOnly.put([details[2]])
  await starOnly.sync(batch)
  check('仅导入五星后同步仍保留物品 ID', JSON.parse(starOnly.read('11.json'))[2].item_id === '1308')

  const mini = fixture()
  await mini.sync(batch)
  await mini.put([details[1], details[1]])
  await verify(mini, '只补一条明细时替换同一侧的一个占位，重复 ID 不多扣')
  await mini.put([details[1], details[3]])
  await verify(mini, '跨五星分段替换，已导入的明细不重复扣占位')
  await mini.put(details)
  await mini.put(details)
  await mini.sync(batch)
  await verify(mini, '小程序后导入完整逐抽明细，再导入、同步均不多计')
  const complete = JSON.parse(mini.read('11.json'))
  check('五星两侧的占位全由明细替代，逐条保留原 ID 和物品', complete.length === 5 &&
    details.every((r, i) => r.id === complete[i].id && r.item_id === complete[i].item_id))

  // 首次同步之后再出金，原有的两条垫抽已属于这个新五星，不能留在池头。
  const nextStar = { ...details[2], id: '1735689603000000101', time: '2025-01-01 08:00:03' }
  const later = fixture()
  await later.sync(batch)
  const meta = JSON.parse(later.read('_meta.json'))
  meta.updatedAt = '2025-01-01T00:00:02.500Z'
  fs.writeFileSync(later.file('_meta.json'), JSON.stringify(meta))
  await later.put([{ ...details[0], id: nextStar.id, time: nextStar.time }])
  const laterLog = await buildAllLog(later.target)
  check('同步后才抽到的新明细不能抵消旧垫抽', laterLog.totalNum === 6 && laterLog.data[0].noFiveNum === 3)

  const extended = { stars: [{ gacha_count: 0 }, { ...batch.stars[1], id: nextStar.id }, batch.stars[1]] }
  for (const part of [[], details.slice(0, 1), details]) {
    const pool = fixture()
    await pool.sync(batch)
    await pool.put([nextStar, ...part])
    await pool.sync(extended)
    const { totalNum, data } = await buildAllLog(pool.target)
    check(`续抽出金并导入 ${part.length} 条旧明细时旧垫抽计入新五星间隔`,
      totalNum === 6 && data[0].noFiveNum === 0 && data[0].fiveLog.map(row => row.num).join() === '3,3')
    await pool.put([nextStar, ...details])
    await pool.sync(extended)
    const saved = JSON.parse(pool.read('11.json'))
    check('补全后只保留六条真实记录', saved.length === 6 &&
      [nextStar, ...details].every((row, i) => saved[i].id === row.id && saved[i].item_id === row.item_id))
  }

  // 导入片段含最新五星。总数、五星间隔和垫抽一致，才有依据补回片段之前的记录。
  const fragment = fixture()
  const tail = [nextStar, details[0]]
  await fragment.put(tail)
  const fragmentBefore = fragment.read('11.json')
  await fragment.sync({ ...extended, total: 5 })
  check('接口总数与间隔不符时保留导入片段', fragment.read('11.json') === fragmentBefore)
  await fragment.sync({ ...extended, total: 6 })
  const restored = await buildAllLog(fragment.target)
  check('同源完整统计补回导入片段之前的五星与间隔', restored.totalNum === 6 &&
    restored.data[0].noFiveNum === 0 && restored.data[0].fiveLog.map(row => row.num).join() === '3,3')
  const firstSync = fragment.read('11.json')
  const real = JSON.parse(firstSync).filter(row => tail.some(original => original.id === row.id))
  check('补齐间隔未改变已有逐抽字段', JSON.stringify(real) === JSON.stringify(JSON.parse(fragmentBefore)))
  await fragment.sync({ ...extended, total: 6 })
  check('重试不再补数', fragment.read('11.json') === firstSync)
  await fragment.put([nextStar, ...details])
  check('逐抽明细到齐后没有额外占位', JSON.parse(fragment.read('11.json')).length === 6 &&
    !fragment.read('11.json').includes('占位记录'))

  const intact = fixture()
  await intact.put(details)
  const before = intact.read('11.json')
  for (const type of ['11', '12']) {
    const bad = { ...details[1], gacha_type: type }
    delete bad.item_id
    delete bad.rank_type
    const res = await intact.put([{ ...details[0], name: '不应写入' }, bad])
    check('首行有效、后续行无法读回时拒绝整次导入', res.ok === false && Boolean(res.reason))
    check('无效数据不覆盖原记录，也不创建其他池', intact.read('11.json') === before && !fs.existsSync(intact.file('12.json')))
  }
  check('拒绝后仍能导入完整记录', (await intact.put(details)).ok)
  await verify(intact, '拒绝后原记录可查')

  const bom = fixture({ '11.json': '\uFEFF' + JSON.stringify(details) })
  await bom.sync(batch)
  await verify(bom, '带 BOM 的存档可同步、查询')
  check('带 BOM 的存档可导出且原文件未重写', (await exportGacha(bom.target)).count === 5 &&
    bom.read('11.json') === '\uFEFF' + JSON.stringify(details))

  for (const data of [Buffer.from('[{}]'), Buffer.from('[{"name":"\xff","rank_type":3}]', 'latin1')]) {
    const broken = fixture({ '11.json': data })
    for (const read of [buildAllLog, exportGacha, () => broken.put(details), () => broken.sync(batch)]) {
      let rejected = false
      try { await read(broken.target) } catch { rejected = true }
      check('损坏的字节或结构阻止读写并保留原件', rejected && fs.readFileSync(broken.file('11.json')).equals(data))
    }
  }

  for (const [label, bad, failLast] of [
    ['末池 JSON 截断', history.slice(0, -1)],
    ['末池不是数组', '{}'],
    ['末池含空记录', '[null]'],
    ['末池缺少可识别字段', '[{}]'],
    ['末池路径不可读', null],
    ['末池接口失败', '[]', true]
  ]) {
    const old = { '11.json': '[ ]', '_meta.json': '{"unchanged":true}' }
    const pool = fixture(bad === null ? old : { ...old, '2.json': bad })
    if (bad === null) fs.mkdirSync(pool.file('2.json'))
    let error
    try { await pool.sync({ failLast }) } catch (err) { error = err }
    check(label + '时同步失败', !!error && !error.message.includes(uid) && !error.message.includes(root))
    check(label + '时不改动其他池与元信息', pool.read('11.json') === old['11.json'] &&
      pool.read('_meta.json') === old['_meta.json'] && fs.readdirSync(pool.dir).length === 3)
    check(label + '时原档不变', bad === null ? fs.statSync(pool.file('2.json')).isDirectory() : pool.read('2.json') === bad)
  }
} finally {
  process.chdir(cwd)
  fs.rmSync(root, { force: true, recursive: true })
}
finish()
