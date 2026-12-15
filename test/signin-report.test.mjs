/**
 * 签到报告（modules/signin/report.js + 发送工具 components/targets.js）
 *
 * 口径：用户三分类（完成/部分成功/失败）；云游戏未授权 = 未参与；失败明细只进日志，
 * 群/个人文案里不出现 retcode 与接口原文；群报告只列本群需重扫码的人。
 */
import fs from 'node:fs'
import path from 'node:path'
import { checker, importMod, installFrameworkStubs, pluginRoot } from './_helper.mjs'

const { check, finish } = checker()
installFrameworkStubs()

const {
  classifyUser, summarize, chainLines, buildHeader,
  buildGroupReport, buildMasterReport, buildPersonalReport, buildStatus,
  RESCAN_TEXT, CLOUD_TIP
} = await importMod('modules/signin/report.js')
const { numericIds, sleepRandom } = await importMod('components/targets.js')

/** 完成：游戏成功 + 社区成功，云游戏未参与 */
const completeUser = {
  qq: '10001',
  games: { gs: { total: 2, signed: 1, already: 1, failed: [] } },
  bbs: { status: 'ok', message: '成功 2、已签 0、失败 0', points: { canGet: 20 } },
  cloud: { genshin: { status: 'skipped', reason: 'no-token', message: '未授权云游戏' } }
}

/** 部分成功：星铁成功、社区失败（验证码），云游戏已签 */
const partialUser = {
  qq: '10002',
  games: { sr: { total: 1, signed: 1, already: 0, failed: [] } },
  bbs: { status: 'failed', message: '大别野：触发验证码', retcode: 1034 },
  cloud: { genshin: { status: 'already', message: '未获得免费时长' } }
}

/** 失败：游戏 sk 失效（需重扫码） */
const failedUser = {
  qq: '10003',
  games: { gs: { total: 1, signed: 0, already: 0, failed: [{ uid: '100000009', message: '登录已失效', retcode: -100, needsRescan: true }] } },
  bbs: { status: 'failed', message: '任务列表：登录失效(-100)', retcode: -100, needsRescan: true },
  cloud: { genshin: { status: 'skipped', reason: 'no-token', message: '未授权云游戏' } }
}

console.log('=== 用户三分类 ===')
{
  const a = classifyUser(completeUser)
  check('完成：有成功且无失败', a.complete && !a.partial && !a.failed && !a.needsRescan, JSON.stringify(a))
  const b = classifyUser(partialUser)
  check('部分成功：有成功也有失败', b.partial && !b.complete && !b.failed, JSON.stringify(b))
  const c = classifyUser(failedUser)
  check('失败：全失败且标记需重扫码', c.failed && c.needsRescan, JSON.stringify(c))
  const d = classifyUser({ qq: '1', games: {}, bbs: { status: 'skipped' }, cloud: { genshin: { status: 'skipped' } } })
  check('全部未参与 → empty（不进统计）', d.empty, JSON.stringify(d))
  check('云游戏未授权不算失败', classifyUser({ ...failedUser, cloud: { genshin: { status: 'skipped' }, zzz: { status: 'skipped' } } }).failed)
}

console.log('=== 汇总 ===')
{
  const agg = summarize([completeUser, partialUser, failedUser])
  check('参与人数', agg.users === 3, String(agg.users))
  check('三分类计数', agg.complete === 1 && agg.partial === 1 && agg.failed === 1, JSON.stringify(agg))
  check('需重扫码名单', agg.rescanUsers.join(',') === '10003', JSON.stringify(agg.rescanUsers))
  check('原神 UID 汇总', agg.games.gs.total === 3 && agg.games.gs.signed === 1 && agg.games.gs.already === 1 && agg.games.gs.failed === 1, JSON.stringify(agg.games.gs))
  check('云游戏只算参与账号（按游戏分别统计）', agg.cloud.genshin.total === 1 && agg.cloud.genshin.already === 1 && agg.cloud.zzz.total === 0, JSON.stringify(agg.cloud))
  check('失败明细带 retcode（只给日志）', agg.failures.some(f => f.retcode === -100 && f.needsRescan), JSON.stringify(agg.failures))
  check('未参与用户不进任何分类', summarize([{ qq: '2', games: {}, bbs: null, cloud: null }]).users === 0)
  const both = summarize([{ qq: '3', games: {}, bbs: null, cloud: { genshin: { status: 'ok', gainMinutes: 15 }, zzz: { status: 'already' } } }])
  check('两款云游戏分别计数', both.cloud.genshin.signed === 1 && both.cloud.zzz.already === 1, JSON.stringify(both.cloud))
  const bothLines = chainLines(both).join('\n')
  check('两款云游戏各出一行', bothLines.includes('云原神 1 个UID：加时长 1') && bothLines.includes('云绝区零 1 个UID：不加时长 1'), bothLines)
}

console.log('=== 群报告 ===')
{
  const agg = summarize([completeUser, partialUser, failedUser])
  const { text, rescan } = buildGroupReport(agg, { date: '2026-12-08', cloudEnabled: true })
  check('标题与三分类', text.startsWith('[签到] 2026-12-08\n本群 3 人参与｜完成 1｜部分成功 1｜失败 1'), text.split('\n').slice(0, 2).join(' | '))
  check('链路行只列参与的', text.includes('原神 3 个UID：成功 1、已签 1、失败 1') && text.includes('社区 3 个Stoken：成功 1、失败 2'), text)
  check('失败为 0 的段省略', !/原神 3 个UID：[^\n]*已签 0/.test(text) && text.includes('星铁 1 个UID：成功 1'), text)
  check('云游戏行只算已授权（文案是加时长/不加时长）', text.includes('云原神 1 个UID：不加时长 1'), text)
  check('固定提示', text.includes(`提示：${CLOUD_TIP}`), text)
  check('不出现 retcode / 接口原文', !/retcode|-100|1034|触发验证码|登录失效\(/.test(text), text)
  check('rescan 名单只含需重扫码的人', rescan.join(',') === '10003', JSON.stringify(rescan))
  const noCloud = buildGroupReport(agg, { date: 'd', cloudEnabled: false })
  check('云游戏关闭时不出现提示', !noCloud.text.includes(CLOUD_TIP))
}

console.log('=== master 汇总 ===')
{
  const agg = summarize([completeUser, partialUser, failedUser])
  const text = buildMasterReport(agg, { date: '2026-12-08', logHint: 'logs/command.2026-12-08.log', cloudEnabled: true })
  check('汇总标题', text.startsWith('[签到] 2026-12-08 汇总\n3 人参与｜完成 1｜部分成功 1｜失败 1'), text.split('\n').slice(0, 2).join(' | '))
  check('指向日志', text.includes('明细见日志：logs/command.2026-12-08.log'), text)
  check('需重扫码计数', text.includes('需重新扫码 1 个账号'), text)
  check('不逐人列状态', !/用户 1000/.test(text), text)
  const noCloudText = buildMasterReport(summarize([completeUser]), { date: 'd', cloudEnabled: true })
  check('没有云游戏账号时点明未参与', noCloudText.includes('本轮没有已授权账号'), noCloudText)
}

console.log('=== 个人回复 ===')
{
  const ok = buildPersonalReport(completeUser, { date: '2026-12-08', cloudEnabled: true })
  check('个人：成功链路与云游戏未授权', ok.includes('原神：成功 1、已签 1') && ok.includes('云原神：未授权'), ok)
  const bad = buildPersonalReport(failedUser, { date: 'd', cloudEnabled: true })
  check('个人：失效只给行动项', bad.includes(`原神：${RESCAN_TEXT}`) && !bad.includes('retcode') && !bad.includes('-100'), bad)
  const partial = buildPersonalReport(partialUser, { date: 'd', cloudEnabled: true })
  check('个人：失败不出现接口原文', !/触发验证码/.test(partial), partial)
  const gained = buildPersonalReport({ ...completeUser, cloud: { genshin: { status: 'ok', gainMinutes: 15 } } }, { date: 'd', cloudEnabled: true })
  check('个人：云原神加时长带分钟数', gained.includes('云原神：加时长 15 分钟'), gained)
  const noGain = buildPersonalReport({ ...completeUser, cloud: { genshin: { status: 'already', message: '未获得' } } }, { date: 'd', cloudEnabled: true })
  check('个人：云原神不加时长', noGain.includes('云原神：不加时长'), noGain)
  const cloudFail = buildPersonalReport({ ...completeUser, cloud: { genshin: { status: 'failed', message: '钱包接口失败' } } }, { date: 'd', cloudEnabled: true })
  check('个人：云原神失败只说失败', cloudFail.trim().endsWith('云原神：失败'), cloudFail)
  const zzzOnly = buildPersonalReport({ ...completeUser, cloud: { zzz: { status: 'ok', gainMinutes: 15 } } }, { date: 'd', cloudEnabled: true })
  check('个人：云绝区零单独一行', zzzOnly.includes('云绝区零：加时长 15 分钟'), zzzOnly)
}

console.log('=== 发送工具 ===')
{
  check('过滤 stdin 占位符', numericIds(['stdin', 87849947]).join(',') === '87849947')
  check('过滤 0 与空串', numericIds(['', 0, '0', '10001']).join(',') === '10001')
  const t0 = Date.now()
  await sleepRandom(10, 20)
  const cost = Date.now() - t0
  check('随机等待落在区间内', cost >= 10 && cost < 1000, String(cost))
}

console.log('=== 状态文本 ===')
{
  const user = { getMysUser: game => (game === 'gs' ? { ck: 'c', uids: { gs: ['1', '2'] } } : false) }
  const text = buildStatus({ user, config: { bbs: { enable: true, read: true }, cloud: { genshin: true } } })
  check('原神显示 CK 与 UID 数', text.includes('原神：CK 已绑定，2 个 UID'), text)
  check('星铁显示未绑定', text.includes('星铁：未绑定 CK'))
  check('云游戏开关与未授权提示', text.includes('云游戏：云原神 开启') && text.includes('#云游戏扫码登陆'), text)
  const bothOn = buildStatus({ user, config: { bbs: { enable: false }, cloud: { genshin: true, zzz: true } } })
  check('两款云游戏都开时点名', bothOn.includes('云游戏：云原神、云绝区零 开启'), bothOn)
  const off = buildStatus({ user, config: { bbs: { enable: false }, cloud: {} } })
  check('社区关闭 / 云游戏关闭', off.includes('社区签到：关闭') && off.includes('云游戏：关闭'), off)
}

console.log('=== 命令层 / 批量层接线（静态约束）===')
{
  const app = fs.readFileSync(path.join(pluginRoot, 'apps/signin.js'), 'utf8')
  // 报告链路在 modules/signin/batch.js（定时 / #全部签到 / 启动补跑共用）
  const batch = fs.readFileSync(path.join(pluginRoot, 'modules/signin/batch.js'), 'utf8')
  check('按群成员切片（不写别群的人）', batch.includes('memberSet.has(String(r.qq))'))
  check('@ 只给 rescan 名单', batch.includes('for (const qq of rescan)'))
  check('目标之间随机 3-7 秒', batch.includes('await sleepRandom()'))
  check('报告不再切条', !app.includes('chunkText') && !batch.includes('chunkText'))
  check('明细进日志', batch.includes('[签到][失败]') && batch.includes('[签到][汇总]'))
  // 落盘日志只收 mark 及以上：明细必须是 mark，否则 logs/ 里查不到失败率
  check('失败明细与汇总走 mark', batch.includes('logger?.mark(`${LOG_PREFIX}[签到][失败]') && batch.includes('logger?.mark(`${LOG_PREFIX}[签到][汇总]'), '')
  check('汇总带各链路占比', /games=\$\{games/.test(batch) && /bbs=\$\{ratio\(agg\.bbs\)/.test(batch) && /cloud=\$\{cloud/.test(batch), '')
  check('群通知受 notifyGroup 控制', batch.includes('cfg.notifyGroup === false'))
  check('取不到成员表就跳过群', batch.includes('取不到成员表，跳过群报告'))
  check('补跑静默（只写日志不发送）', batch.includes('if (silent) logResults(') && !batch.includes('if (silent) sendReports('))
  const runner = fs.readFileSync(path.join(pluginRoot, 'modules/signin/runner.js'), 'utf8')
  check('账号级短路', runner.includes('broken.add(') && runner.includes('broken.has('))
  check('云游戏未授权算跳过', runner.includes("status: 'skipped', reason: 'no-token'"))
  check('社区验证码失败换新挑战重试', runner.includes("ret.status === 'captcha'") && runner.includes('ret = await runOnce(source.ck)'))
  check('社区过码带 uid（日志不再出现空方括号）', runner.includes('uid: bbsUid'))
  check('单人签到先发开始文案', app.includes('正在签到，请稍候…'))
  check('批量/定时开始文案带账号数', app.includes('开始今日签到（') && app.includes('onStart'))
  check('定时开始通知发 master + 群', batch.includes('notifyStart('))
  const refresh = fs.readFileSync(path.join(pluginRoot, 'model/mys/ckRefresh.js'), 'utf8')
  check('换票失败有短期缓存', refresh.includes('recentFailures') && refresh.includes('FAIL_TTL'))
  check('并发锁返回真实结果', !/resolveLock\(null\)/.test(refresh))
  const love = fs.readFileSync(path.join(pluginRoot, 'model/loveMys.js'), 'utf8')
  const solveBlock = love.slice(love.indexOf('async solveGeetest'))
  check('求解器不再复用同一挑战重试', !/tnAttempt/.test(solveBlock) && solveBlock.includes('一个挑战只解一次'), '')
  check('求解失败写通道原始响应', love.includes('describeSolve(') && love.includes("result="), '')
}

finish()