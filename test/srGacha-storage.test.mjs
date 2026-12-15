/** 星铁抽卡本地存档保护：临时磁盘上跑完整同步，只替换官方响应。 */
import fs from 'node:fs'
import path from 'node:path'
import { checker, importMod, installFrameworkStubs, tmpFile } from './_helper.mjs'

installFrameworkStubs()
const { StarRailGachaService } = await importMod('model/srGacha.js')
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
  const sync = ({ failLast, stars = [] } = {}) => new StarRailGachaService({
    poolDelayMs: 0,
    fetch: async url => {
      const { pathname, searchParams } = new URL(url)
      const pool = pathname.endsWith('/five_star_list') && searchParams.get('gacha_type')
      if (failLast && pool === '2') throw new Error('测试末池未能取数')
      return {
        ok: true,
        headers: { getSetCookie: () => ['e_hkrpg_token=fixture'] },
        json: async () => ({ retcode: 0, data: { cards: [], list: pool === '11' ? stars : [] } })
      }
    }
  }).updateByCookie({ qq, uid, region: 'prod_gf_cn', cookie: 'fixture=1' })
  const read = name => fs.readFileSync(file(name), 'utf8')
  return { dir, file, sync, read }
}

try {
  process.chdir(root)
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
