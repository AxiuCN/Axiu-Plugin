/**
 * 札记统计页（model/mys/ledgerStore.js + ledger.js 的 ledgerCountView）
 *
 * 覆盖：快照路径沿用 genshin、月度写入幂等、按年/最近 12 个月两种取数、
 * 总额与抽数口径、最多月份、来源聚合去重与排序、星铁 data_month 只取月份、无数据返回 false。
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
const { ledgerCountView, backfillRecent } = await importMod('model/mys/ledger.js')

/** 造一个月度快照（原神） */
const gsMonth = (month, primogem, mora, sources = []) => ({
  data_month: month,
  month_data: { current_primogems: primogem, current_mora: mora, group_by: sources },
  day_data: { current_primogems: 0 }
})

console.log('=== 快照路径与读写 ===')
{
  const file = store.storeFile('gs', '100000001')
  check('原神快照路径沿用 genshin', file.replace(/\\/g, '/').endsWith('/NoteData/100000001.json'), file)
  const srFile = store.storeFile('sr', '200000001')
  check('星铁快照路径沿用 genshin', srFile.replace(/\\/g, '/').endsWith('/SR_NoteData/200000001.json'), srFile)

  store.saveMonth('gs', '100000001', 2026, 10, gsMonth(10, 1000, 100000, [{ action: '每日', num: 100 }]))
  store.saveMonth('gs', '100000001', 2026, 10, gsMonth(10, 1200, 100000, [{ action: '每日', num: 100 }]))
  check('同月重复写入为覆盖', store.getMonth('gs', '100000001', 2026, 10).month_data.current_primogems === 1200)
  check('文件已落盘', fs.existsSync(file))
}

console.log('=== 按年统计（原神）===')
{
  store.saveMonth('gs', '100000001', 2026, 11, gsMonth(11, 2000, 200000, [{ action: '每日', action_id: 3, num: 150 }, { action: '活动', action_id: 6, num: 50 }]))
  store.saveMonth('gs', '100000001', 2026, 12, gsMonth(12, 3000, 300000, [{ action: '活动', action_id: 6, num: 100 }]))

  const v = ledgerCountView('gs', '100000001', store.readAll('gs', '100000001'), { year: 2026 })
  check('标题带年份', v.yearText === '2026年-', v.yearText)
  check('总额与抽数', v.allPrimogemsShow === '0.62w' && v.allGacha === '39', JSON.stringify([v.allPrimogemsShow, v.allGacha]))
  check('总摩拉按 w 取整', v.allMora === '60w', v.allMora)
  check('最多月份与该月原石', v.maxPrimogems.month === '12' && v.maxPrimogems.value === 3000, JSON.stringify(v.maxPrimogems))
  check('柱状图数据按月升序', JSON.parse(v.primogemsMonth).map(m => m.month).join(',') === '10,11,12', v.primogemsMonth)
  check('柱状图带系列名', JSON.parse(v.primogemsMonth)[0].name === '原石')
  check('来源聚合去重且按数量降序', v.group_by.length === 2 && v.group_by[0].action === '每日' && v.group_by[0].num === 250, JSON.stringify(v.group_by))
  check('饼图与配色一一对应', JSON.parse(v.pieData).length === JSON.parse(v.color).length && JSON.parse(v.color).length === 2)
  check('按年统计不触发「只显示最近 12 个月」', v.hasMore === false)
  check('无数据年份返回 false', ledgerCountView('gs', '100000001', store.readAll('gs', '100000001'), { year: 2025 }) === false)
  check('未存过快照的 UID 返回 false', ledgerCountView('gs', '199999999', {}, {}) === false)
}

console.log('=== 最近 12 个月 ===')
{
  const snap = {}
  for (let i = 0; i < 12; i++) {
    const date = new Date('2026-12-15T12:00:00+08:00')
    date.setMonth(date.getMonth() - i)
    const y = date.getFullYear()
    const m = date.getMonth() + 1
    snap[y] = snap[y] || {}
    snap[y][m] = gsMonth(m, 100 * (i + 1), 1000 * (i + 1))
  }
  const v = ledgerCountView('gs', '100000002', snap, { now: new Date('2026-12-15T12:00:00+08:00') })
  check('默认取最近 12 个月', JSON.parse(v.primogemsMonth).length === 12)
  check('满 12 个月时提示只显示最近 12 个月', v.hasMore === true)
  check('未指定年份时标题不带年份', v.yearText === '', JSON.stringify(v.yearText))
  check('柱状图仍按月升序', JSON.parse(v.primogemsMonth)[0].month === '1', JSON.parse(v.primogemsMonth)[0].month)
}

console.log('=== 星铁口径 ===')
{
  // 星铁 data_month 是 YYYYMM，图上只取月份两位
  const srMonth = (dataMonth, hcoin, pass, sources = []) => ({
    data_month: dataMonth,
    month_data: { current_hcoin: hcoin, current_rails_pass: pass, group_by: sources },
    day_data: { current_hcoin: 0 }
  })
  store.saveMonth('sr', '200000001', 2026, 11, srMonth('202611', 1600, 10, [{ action: 'daily_reward', action_name: '每日实训', num: 60 }]))
  store.saveMonth('sr', '200000001', 2026, 12, srMonth('202612', 3200, 10, [{ action: 'daily_reward', action_name: '每日实训', num: 40 }]))

  const v = ledgerCountView('sr', '200000001', store.readAll('sr', '200000001'), { year: 2026 })
  check('星铁总额与通票显示', v.allPrimogemsShow === '0.48w' && v.allMora === '20张', JSON.stringify([v.allPrimogemsShow, v.allMora]))
  // 4800 星琼 = 30 抽，再加 20 张通票 → 50
  check('星铁总抽数含通票', v.allGacha === '50', v.allGacha)
  check('星铁月份取 data_month 后两位', JSON.parse(v.primogemsMonth).map(m => m.month).join(',') === '11,12', v.primogemsMonth)
  check('星铁柱状系列名为星琼', JSON.parse(v.primogemsMonth)[0].name === '星琼')
  check('星铁来源名截 4 字并合并', v.group_by.length === 1 && v.group_by[0].action === '每日实训' && v.group_by[0].num === 100, JSON.stringify(v.group_by))
  check('星铁配色按 action 映射', v.group_by[0].action_id === 3 && JSON.parse(v.color)[0] === '#bd9a5a', JSON.stringify([v.group_by[0].action_id, v.color]))
}

console.log('=== 补录最近三个月 ===')
{
  const dir2 = path.join(tmpDir, 'ledger-backfill')
  fs.rmSync(dir2, { recursive: true, force: true })
  process.env.AXIU_LEDGER_DIR = dir2

  // 当月已存在，只应补 11、10
  store.saveMonth('gs', '100000002', 2026, 12, gsMonth(12, 500, 1000))
  ledgerCalls = 0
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