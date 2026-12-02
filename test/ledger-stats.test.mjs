/**
 * 札记快照与统计（model/mys/ledgerStore.js + ledger.js 的 collectStats / shapeStats）
 *
 * 覆盖：
 * - 快照路径沿用 genshin（data/NoteData、data/SR_NoteData），月度写入幂等
 * - 年度聚合与最近 12 个月聚合
 * - 统计页数值：总额、抽数、最多月份、来源占比
 * - 星铁字段（星琼 / 星轨通票）与抽数口径
 */
import fs from 'node:fs'
import path from 'node:path'
import { importMod, installFrameworkStubs, checker, tmpDir } from './_helper.mjs'

const dir = path.join(tmpDir, 'ledger')
fs.rmSync(dir, { recursive: true, force: true })
process.env.AXIU_LEDGER_DIR = dir

installFrameworkStubs()

// 补录只走 ys_ledger / 设备指纹两类请求
let ledgerCalls = 0
globalThis.fetch = async url => {
  const u = String(url)
  if (u.includes('device-fp/api/getFp')) {
    return { ok: true, json: async () => ({ retcode: 0, data: { device_fp: 'FP' } }) }
  }
  if (u.includes('ledger')) {
    ledgerCalls++
    return {
      ok: true,
      json: async () => ({
        retcode: 0,
        data: {
          month_data: { current_primogems: 500, current_mora: 1000, group_by: [] },
          day_data: { current_primogems: 0 }
        }
      })
    }
  }
  return { ok: true, json: async () => ({ retcode: 0, data: {} }) }
}

const { check, finish } = checker()

const store = await importMod('model/mys/ledgerStore.js')
const { collectStats, shapeStats } = await importMod('model/mys/ledger.js')

const monthData = (primogem, mora, sources = []) => ({
  month_data: {
    current_primogems: primogem,
    last_primogems: 0,
    current_mora: mora,
    group_by: sources
  },
  day_data: { current_primogems: 0 }
})

console.log('=== 快照路径与读写 ===')
{
  const file = store.storeFile('gs', '100000001')
  check('原神快照路径沿用 genshin', file.replace(/\\/g, '/').endsWith('/NoteData/100000001.json'), file)
  const srFile = store.storeFile('sr', '200000001')
  check('星铁快照路径沿用 genshin', srFile.replace(/\\/g, '/').endsWith('/SR_NoteData/200000001.json'), srFile)

  store.saveMonth('gs', '100000001', 2026, 10, monthData(1000, 100000, [{ action_name: '每日', num: 100 }]))
  store.saveMonth('gs', '100000001', 2026, 10, monthData(1200, 100000, [{ action_name: '每日', num: 100 }]))
  check('同月重复写入为覆盖', store.getMonth('gs', '100000001', 2026, 10).month_data.current_primogems === 1200)
  check('文件已落盘', fs.existsSync(file))
}

console.log('=== 年度聚合 ===')
{
  store.saveMonth('gs', '100000001', 2026, 11, monthData(2000, 200000, [{ action_name: '每日', num: 150 }, { action_name: '活动', num: 50 }]))
  store.saveMonth('gs', '100000001', 2026, 12, monthData(3000, 300000, [{ action_name: '活动', num: 100 }]))

  const agg = collectStats('gs', '100000001', { year: 2026 })
  check('按月升序取三个月', agg.months.map(m => m.month).join(',') === '10,11,12', JSON.stringify(agg.months.map(m => m.month)))
  check('总原石与摩拉', agg.totals.primogem === 6200 && agg.totals.mora === 600000, JSON.stringify(agg.totals))
  check('来源按名称合并并降序', agg.sources[0].name === '每日' && agg.sources[0].num === 250 && agg.sources[1].name === '活动' && agg.sources[1].num === 150, JSON.stringify(agg.sources))

  const empty = collectStats('gs', '100000001', { year: 2025 })
  check('无数据年份返回空', empty.months.length === 0)

  const recent = collectStats('gs', '100000001', { now: new Date('2026-12-15T12:00:00+08:00') })
  check('最近 12 个月聚合含 3 个月', recent.months.length === 3 && recent.totals.primogem === 6200)

  const out = shapeStats('gs', '100000001', agg, { year: 2026 })
  check('标题为指定年份', out.yearText === '2026年', out.yearText)
  check('总原石与总抽数', out.totals[0].value === '6200' && out.totals[1].value === '39抽', JSON.stringify(out.totals))
  check('最多月份与该月原石', out.totals[2].value === '12月' && out.totals[3].value === '3000', JSON.stringify(out.totals))
  check('月份柱状数据', out.months.length === 3 && out.months[2].label === '12月' && out.months[2].percent === 100, JSON.stringify(out.months))
  check('来源占比', out.sources[0].percent === 62.5 && out.sources[1].percent === 37.5, JSON.stringify(out.sources))
  check('月份计数', out.monthCount === 3)
}

console.log('=== 星铁字段 ===')
{
  const srMonth = (hcoin, pass) => ({
    month_data: { current_hcoin: hcoin, current_rails_pass: pass, group_by: [{ action_name: '每日实训', num: 60 }] },
    day_data: { current_hcoin: 0 }
  })
  store.saveMonth('sr', '200000001', 2026, 12, srMonth(1600, 10))
  const agg = collectStats('sr', '200000001', { year: 2026 })
  const out = shapeStats('sr', '200000001', agg, { year: 2026 })
  check('星琼总额与通票', out.totals[0].value === '1600' && out.totals[4].value === '10张', JSON.stringify(out.totals))
  check('星铁抽数含通票', out.totals[1].value === '20抽', out.totals[1].value)
  check('星铁标题', out.totals[0].label === '总星琼')
}

console.log('=== 补录最近三个月 ===')
{
  const dir2 = path.join(tmpDir, 'ledger-backfill')
  fs.rmSync(dir2, { recursive: true, force: true })
  process.env.AXIU_LEDGER_DIR = dir2

  // 当月已存在，只应补 11、10
  store.saveMonth('gs', '100000002', 2026, 12, monthData(500, 1000))
  ledgerCalls = 0
  const { backfillRecent } = await importMod('model/mys/ledger.js')
  const saved = await backfillRecent({
    game: 'gs',
    uid: '100000002',
    ck: 'ltuid=96000001;account_id=96000001;',
    now: new Date('2026-12-15T12:00:00+08:00')
  })
  check('只补缺失月份', saved === 2 && ledgerCalls === 2, `saved=${saved} calls=${ledgerCalls}`)
  check('补录内容已落盘', store.getMonth('gs', '100000002', 2026, 11)?.month_data?.current_primogems === 500)

  ledgerCalls = 0
  const again = await backfillRecent({
    game: 'gs',
    uid: '100000002',
    ck: 'ltuid=96000001;account_id=96000001;',
    now: new Date('2026-12-15T12:00:00+08:00')
  })
  check('已补齐后不再请求', again === 0 && ledgerCalls === 0, `saved=${again} calls=${ledgerCalls}`)
}

finish()
