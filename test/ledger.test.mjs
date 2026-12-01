/**
 * 札记整形（model/mys/ledger.js）
 *
 * 覆盖：月份解析（数字/中文/默认/最近三个月限制/星铁 YYYYMM）、金额缩写、原神与星铁字段映射、来源配色。
 */
import { importMod, installFrameworkStubs, checker } from './_helper.mjs'

installFrameworkStubs()
const { check, finish } = checker()
const { parseMonth, formatAmount, shapeLedger } = await importMod('model/mys/ledger.js')

const NOW = new Date('2026-12-15T12:00:00+08:00')

console.log('=== 月份解析 ===')
{
  const def = parseMonth('#原石', 'gs', NOW)
  check('无月份参数取当月', def.month === 12 && def.apiMonth === 12, JSON.stringify(def))

  const prev = parseMonth('#原石11', 'gs', NOW)
  check('上月可查', prev.month === 11 && prev.label === '2026年11月', JSON.stringify(prev))

  const cn = parseMonth('#原石十一月', 'gs', NOW)
  check('中文月份', cn.month === 11, JSON.stringify(cn))

  const tooOld = parseMonth('#原石5', 'gs', NOW)
  check('超出三个月提示错误', !!tooOld.error, JSON.stringify(tooOld))

  const sr = parseMonth('#星琼11', 'sr', NOW)
  check('星铁接口月份为 YYYYMM', sr.apiMonth === '202611', JSON.stringify(sr))

  const crossYear = parseMonth('#原石11', 'sr', new Date('2027-01-10T12:00:00+08:00'))
  check('跨年取上年月份', crossYear.apiMonth === '202611' && crossYear.label === '2026年11月', JSON.stringify(crossYear))
}

console.log('=== 金额缩写 ===')
{
  check('万以下原样', formatAmount(9999) === '9999')
  check('万以上按 w 保留两位', formatAmount(12345) === '1.23w')
  check('十万', formatAmount(100000) === '10.00w')
}

console.log('=== 原神札记 ===')
{
  const out = shapeLedger('gs', '100000001', {
    month_data: {
      current_primogems: 12345,
      last_primogems: 8000,
      current_mora: 500000,
      group_by: [
        { action_name: '每日任务', num: 100, percent: 60 },
        { action_name: '活动', num: 66, percent: 40 }
      ]
    },
    day_data: { current_primogems: 300 }
  }, '2026年12月')
  check('本月原石与抽数', out.summary[0].value === '1.23w' && out.summary[0].note === '约 77 抽', JSON.stringify(out.summary[0]))
  check('上月同期', out.summary[1].value === '8000' && out.summary[1].note === '约 50 抽')
  check('本月摩拉', out.summary[2].label === '本月摩拉' && out.summary[2].value === '50.00w')
  check('今日所得', out.summary[3].value === '300')
  check('来源与配色', out.sources.length === 2 && out.sources[0].color !== out.sources[1].color && out.sources[1].name === '活动', JSON.stringify(out.sources))
  check('头部月份', out.monthLabel === '2026年12月' && out.game === 'gs')
}

console.log('=== 星铁札记 ===')
{
  const out = shapeLedger('sr', '200000001', {
    month_data: {
      current_hcoin: 16000,
      last_hcoin: 3200,
      current_rails_pass: 10,
      group_by: [{ action_name: '每日实训', num: 50, percent: 100 }]
    },
    day_data: { current_hcoin: 160 }
  }, '2026年12月')
  check('星琼字段映射', out.summary[0].label === '本月星琼' && out.summary[0].value === '1.60w', JSON.stringify(out.summary[0]))
  check('星轨通票字段', out.summary[2].label === '本月星轨通票' && out.summary[2].value === '10')
  check('今日星琼', out.summary[3].value === '160')
}

finish()
