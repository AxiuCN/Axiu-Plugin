/**
 * 签到报告（modules/signin/report.js + 发送工具 components/targets.js）
 *
 * 口径：统计头 + **按用户分组**的失败明细；成功明细只在 master 私聊（withSuccess）；
 * 群聊里失败用户能 @ 就 @（判据：数字 QQ 且在群成员表里）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { checker, importMod, installFrameworkStubs, pluginRoot } from './_helper.mjs'

const { check, finish } = checker()
installFrameworkStubs()

const { aggregate, buildReport, buildSummary, buildStatus, userLines } = await importMod('modules/signin/report.js')
const { numericIds, chunkText } = await importMod('components/targets.js')

const results = [
  {
    qq: '10001',
    skipped: false,
    games: {
      gs: { total: 2, signed: 1, already: 1, failed: [] },
      sr: { total: 1, signed: 1, already: 0, failed: [] }
    },
    bbs: { status: 'signed', message: '成功 2、已签 0、失败 0', detail: [], points: { canGet: 20, already: 60, total: 80 } },
    cloud: { status: 'signed', message: '签到成功：获得 15 分钟免费时长', freeMinutes: 120 }
  },
  {
    qq: '10002',
    skipped: false,
    games: {
      gs: { total: 1, signed: 0, already: 0, failed: [{ uid: '100000009', message: 'CK 失效' }] }
    },
    bbs: { status: 'failed', message: '版块签到：登录失效(-100)', detail: [] },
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
  check('失败明细两条（扁平口径保留）', agg.failures.length === 2, agg.failures.join(' | '))
}

console.log('=== 单用户明细 ===')
{
  const ok = userLines(results[0])
  check('成功行带各链路数值', ok.successes.length === 4, JSON.stringify(ok.successes))
  check('社区带可领米游币', ok.successes.some(l => l.includes('可领 20 米游币')), JSON.stringify(ok.successes))
  check('云原神带分钟数', ok.successes.some(l => l.includes('15 分钟')), JSON.stringify(ok.successes))
  check('成功用户无失败行', ok.failures.length === 0, JSON.stringify(ok.failures))

  const bad = userLines(results[1])
  check('失败行带 UID 与原因', bad.failures[0] === '原神 100000009：CK 失效', JSON.stringify(bad.failures))
  check('社区失败进失败行', bad.failures.some(l => l.startsWith('社区：')), JSON.stringify(bad.failures))
}

console.log('=== 报告结构（群聊 / 私聊共用头）===')
{
  const summary = buildSummary({ results, date: '2026-12-03' })
  check('带日期头', summary.header.startsWith('[签到] 2026-12-03'), summary.header.split('\n')[0])
  check('带人数统计', summary.header.includes('用户 2 人｜完成 1｜失败 1'), summary.header)
  check('原神行含成功与已签', /原神 3 个UID：成功 1、已签 1、失败 1/.test(summary.header), summary.header)
  check('失败用户按人分组', summary.failedUsers.length === 1 && summary.failedUsers[0].qq === '10002', JSON.stringify(summary.failedUsers))
  check('成功用户按人分组（只有真正签到的用户）', summary.successUsers.length === 1 && summary.successUsers[0].qq === '10001', JSON.stringify(summary.successUsers.map(u => u.qq)))
}

console.log('=== 报告文本 ===')
{
  const text = buildReport({ results, date: '2026-12-03' })
  check('失败块按用户分组', text.includes('失败：\n用户 10002') && text.includes('  原神 100000009：CK 失效'), text)
  check('默认不写成功明细', !text.includes('成功明细') && !text.includes('全部完成，无失败'), text.slice(-60))
  check('withSuccess 追加成功明细', buildReport({ results, withSuccess: true }).includes('--- 成功明细 ---'))
  check('全部成功时补一句', buildReport({ results: [results[0]], withSuccess: true }).includes('全部完成，无失败'))
  const many = buildReport({
    results: [{ qq: '10003', games: { gs: { total: 25, signed: 0, already: 0, failed: Array.from({ length: 25 }, (_, i) => ({ uid: String(1000 + i), message: '失败' })) } } }]
  })
  check('单用户失败明细超过 20 条折叠', many.includes('…另有 5 条'), many.slice(-120))
}

console.log('=== 发送目标 ===')
{
  check('过滤 stdin 占位符', numericIds(['stdin', 87849947]).join(',') === '87849947', JSON.stringify(numericIds(['stdin', 87849947])))
  check('过滤空串与 0', numericIds(['', 0, '0', '10001']).join(',') === '10001', JSON.stringify(numericIds(['', 0, '0', '10001'])))
  check('去重并保持顺序', numericIds([10001, '10001', 10002]).join(',') === '10001,10002', JSON.stringify(numericIds([10001, '10001', 10002])))
  check('逗号串先切开再过滤（调用方负责 split）', numericIds('123,456'.split(',')).join(',') === '123,456', JSON.stringify(numericIds('123,456'.split(','))))
  check('整串带逗号不当作单个号', numericIds('123,456').length === 0, JSON.stringify(numericIds('123,456')))
  check('长文本按行切块', chunkText('a'.repeat(10) + '\n' + 'b'.repeat(10), 12).length === 2)
  check('单块不切', chunkText('短文本').length === 1)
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

console.log('=== 命令层接线（静态约束）===')
{
  const app = fs.readFileSync(path.join(pluginRoot, 'apps/signin.js'), 'utf8')
  check('发送目标走数字过滤（stdin 占位符不发）', app.includes('numericIds('), 'apps/signin.js')
  check('群通知受 notifyGroup 开关控制', app.includes('cfg.notifyGroup === false'))
  check('报告先汇总再分渠道组装', app.includes('buildSummary(') && app.includes('_groupSegments('))
  check('私聊长报告按长度切条', app.includes('chunkText('))
  check('群聊失败用户支持 @', app.includes("type: 'at'"))
  check('报告带版权行', app.includes('buildCopyrightText()'))
  check('定时任务支持随机延迟', app.includes('randomDelayMin'))
  const refresh = fs.readFileSync(path.join(pluginRoot, 'apps/rankRefresh.js'), 'utf8')
  check('排行汇总同样过滤非数字 master', refresh.includes('numericIds('))
}

finish()