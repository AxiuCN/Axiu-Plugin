/**
 * 札记月度页（model/mys/ledger.js 的 parseMonth / ledgerView）
 *
 * 覆盖：月份解析（数字/中文/默认/最近三个月/星铁 YYYYMM）、抽数换算、万位缩写、
 * 来源配色与 JSON 串、星铁字段与配色映射、日期文案、快照原文不被改写。
 */
import { importMod, installFrameworkStubs, checker } from './_helper.mjs'

installFrameworkStubs()
const { check, finish } = checker()
const { parseMonth, ledgerView } = await importMod('model/mys/ledger.js')

const NOW = new Date('2026-12-15T12:00:00+08:00')

console.log('=== 入参正则不能指数回溯（js/redos 回归） ===')
{
  const { ledger: LedgerApp } = await importMod('apps/ledger.js')
  const reg = new LedgerApp().rule?.[0]?.reg
  check('取到入参正则', reg instanceof RegExp, String(reg))
  const started = Date.now()
  const hit = reg.test('#原石' + '一'.repeat(60) + '!')
  const cost = Date.now() - started
  check('长串中文数字不匹配且迅速返回', hit === false && cost < 200, `hit=${hit} cost=${cost}ms`)
  check('正常写法仍匹配', reg.test('#原石十一月') && reg.test('#星琼11') && reg.test('#原石'), '')
}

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

console.log('=== 原神月度页 ===')
{
  const raw = {
    data_month: 12,
    month_data: {
      current_primogems: 12345,
      current_mora: 555000,
      last_primogems: 8000,
      last_mora: 30000,
      group_by: [
        { action: '每日活跃', action_id: 3, num: 3000, percent: 30 },
        { action: '活动奖励', action_id: 6, num: 5000, percent: 40 },
        { action: '未知来源', action_id: 99, num: 10, percent: 1 }
      ]
    },
    day_data: { current_primogems: 300, current_mora: 12000 }
  }
  const v = ledgerView('gs', '100000001', raw, { month: 12, year: 2026, now: NOW })

  check('当月查询日期到号', v.day === '12月15号', v.day)
  check('原石超万按 w 两位（原版口径）', v.month_data.current_primogems === '1.23 w', String(v.month_data.current_primogems))
  check('摩拉超万按 w 一位', v.month_data.current_mora === '55.5 w', String(v.month_data.current_mora))
  check('本月抽数按 160 换算', v.month_data.gacha === '77', String(v.month_data.gacha))
  check('上月抽数', v.month_data.last_gacha === '50', String(v.month_data.last_gacha))
  check('上月原石未超万保持数字', v.month_data.last_primogems === 8000, String(v.month_data.last_primogems))
  check('来源配色按 action_id 取色', v.month_data.group_by[0].color === '#bd9a5a', v.month_data.group_by[0].color)
  check('未知 action_id 退回第一档配色', v.month_data.group_by[2].color === '#73a9c6', v.month_data.group_by[2].color)
  check('group_by 以 JSON 串传给图表脚本', JSON.parse(v.group_by).length === 3 && Array.isArray(JSON.parse(v.color)), v.group_by.slice(0, 40))
  check('color 与来源一一对应', JSON.parse(v.color).length === JSON.parse(v.group_by).length)
  check('快照原文不被改写（统计要读数字）', raw.month_data.current_primogems === 12345 && !('gacha' in raw.month_data))
  check('历史月份只显示月份', ledgerView('gs', '1', raw, { month: 11, year: 2026, now: NOW }).day === '11月')
}

console.log('=== 星铁月度页 ===')
{
  const raw = {
    data_month: '202612',
    month_data: {
      current_hcoin: 16000,
      last_hcoin: 3200,
      current_rails_pass: 12,
      last_rails_pass: 5,
      group_by: [
        { action: 'daily_reward', action_name: '每日实训', num: 5000, percent: 40 },
        { action: 'abyss_reward', action_name: '限时活动奖励', num: 3000, percent: 30 }
      ]
    },
    day_data: { current_hcoin: 160 }
  }
  const v = ledgerView('sr', '200000001', raw, { month: 12, year: 2026, now: NOW })

  check('星琼字段映射', v.month_data.current_hcoin === '1.60 w', String(v.month_data.current_hcoin))
  check('专票未超万保持数字', v.month_data.current_rails_pass === 12, String(v.month_data.current_rails_pass))
  check('星铁来源名截到 4 个字', v.month_data.group_by[1].action_name === '限时活动', v.month_data.group_by[1].action_name)
  check('星铁配色按 action 字符串映射', v.month_data.group_by[0].color === '#bd9a5a', v.month_data.group_by[0].color)
  check('日期文案与星期', /^12月15号$/.test(v.day) && /^星期/.test(v.srday), JSON.stringify([v.day, v.srday]))
  check('nowDay 为中文日期', /^\d{4}年\d{2}月\d{2}日$/.test(v.nowDay), v.nowDay)
  check('页头头像为字符串（缺 miao 时为空串）', typeof v.icon === 'string', String(v.icon))
}

finish()
