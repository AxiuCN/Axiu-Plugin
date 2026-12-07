/**
 * 签到报告与状态文本（modules/signin/report.js）
 *
 * 报告口径：统计头 + 分类统计 + 失败明细；成功明细默认不给（群聊不刷屏）。
 */
import { checker, importMod, installFrameworkStubs } from './_helper.mjs'

const { check, finish } = checker()
installFrameworkStubs()

const { aggregate, buildReport, buildStatus } = await importMod('modules/signin/report.js')

const results = [
  {
    qq: '10001',
    skipped: false,
    games: {
      gs: { total: 2, signed: 1, already: 1, failed: [] },
      sr: { total: 1, signed: 1, already: 0, failed: [] }
    },
    bbs: { status: 'signed', message: '成功 2、已签 0、失败 0', detail: [] },
    cloud: { status: 'signed', message: 'ok', freeMinutes: 120 }
  },
  {
    qq: '10002',
    skipped: false,
    games: {
      gs: { total: 1, signed: 0, already: 0, failed: [{ uid: '100000009', message: 'CK 失效' }] }
    },
    bbs: { status: 'failed', message: 'CK 失效', detail: [] },
    cloud: null
  }
]

console.log('=== 汇总 ===')
{
  const agg = aggregate(results)
  check('用户数', agg.users === 2, String(agg.users))
  check('完成/失败人数', agg.ok === 1 && agg.failed === 1, JSON.stringify({ ok: agg.ok, failed: agg.failed }))
  check('原神合计', agg.games.gs.total === 3 && agg.games.gs.signed === 1 && agg.games.gs.already === 1 && agg.games.gs.failed === 1, JSON.stringify(agg.games.gs))
  check('社区合计', agg.bbs.signed === 1 && agg.bbs.failed === 1, JSON.stringify(agg.bbs))
  check('云游戏合计', agg.cloud.signed === 1, JSON.stringify(agg.cloud))
  check('失败明细两条', agg.failures.length === 2, agg.failures.join(' | '))
}

console.log('=== 报告文本 ===')
{
  const text = buildReport({ results, date: '2026-12-03' })
  check('带日期头', text.startsWith('[签到] 2026-12-03'), text.split('\n')[0])
  check('带人数统计', text.includes('用户 2 人｜完成 1｜失败 1'), text)
  check('原神行含成功与已签', /原神 3 个UID：成功 1、已签 1、失败 1/.test(text), text)
  check('社区行', /社区：成功 1、失败 1/.test(text), text)
  check('失败明细带 QQ 与 UID', text.includes('10002 原神 100000009：CK 失效'), text)
  check('默认不写成功明细', !text.includes('全部完成，无失败'))
  check('withSuccess 且无失败时补一句', buildReport({ results: [results[0]], withSuccess: true }).includes('全部完成，无失败'))
}

console.log('=== 状态文本 ===')
{
  const user = {
    getMysUser: (game) => game === 'gs' ? { ck: 'c', uids: { gs: ['1', '2'] } } : false
  }
  const text = buildStatus({
    user,
    config: { schedule: '0 0 5 * * ?', bbs: { enable: true, read: true, like: false, cancelLike: false, share: false }, cloud: { genshin: true } }
  })
  check('原神显示 CK 与 UID 数', text.includes('原神：CK 已绑定，2 个 UID'), text)
  check('星铁显示未绑定', text.includes('星铁：未绑定 CK'), text)
  check('社区列出已开任务', text.includes('社区签到：开启（看帖）'), text)
  check('云游戏开关', text.includes('云游戏：云原神 开启'), text)
  check('未授权时给出授权指令', text.includes('#云游戏扫码登陆'), text)
  const authorized = buildStatus({ user, config: { bbs: { enable: true }, cloud: { genshin: true } }, cloudAuthorized: true })
  check('已授权时标已授权', authorized.includes('已授权'), authorized)

  const off = buildStatus({ user, config: { bbs: { enable: false }, cloud: {} } })
  check('社区关闭', off.includes('社区签到：关闭'), off)
  check('云游戏关闭', off.includes('云游戏：关闭'), off)
}

finish()
