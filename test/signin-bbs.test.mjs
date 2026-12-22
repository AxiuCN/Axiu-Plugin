/**
 * 社区签到（model/signin/bbsSign.js）
 *
 * 对齐 MihoyoBBSTools mihoyobbs.py：两套请求头分工、1034 走 bbs 域挑战、-100 的两种含义、
 * 帖子任务开了才拉列表。不联网：fetch 打桩。
 */
import fs from 'node:fs'
import { checker, importMod, installFrameworkStubs, mod } from './_helper.mjs'

const { check, finish } = checker()
installFrameworkStubs()

let routes = {}
const calls = []
globalThis.fetch = async (url, options = {}) => {
  const u = String(url)
  calls.push({ url: u, options })
  const hit = Object.keys(routes).find(key => u.includes(key))
  const body = hit ? routes[hit] : { retcode: -404, message: 'no stub' }
  const payload = typeof body === 'function' ? body(u, options) : body
  return { ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload) }
}

const { runBbs, BBS_FORUMS, signForum } = await importMod('model/signin/bbsSign.js')
const { getPluginConfig } = await importMod('components/config.js')

const okMission = { retcode: 0, data: { can_get_points: 15, already_received_points: 0, total_points: 100, states: [] } }
const ACCOUNT_CK = 'ltuid=305071844;cookie_token=t'
const STOKEN = { stuid: '305071844', stoken: 'v2_abc', mid: 'MID1' }

console.log('=== 默认开关：社区签到开，帖子任务关 ===')
{
  const bbs = getPluginConfig().signin.bbs
  check('社区签到默认开启', bbs.enable === true)
  check('看帖默认关', bbs.read === false)
  check('点赞默认关', bbs.like === false)
  check('取消点赞默认关', bbs.cancelLike === false)
  check('分享默认关', bbs.share === false)
  check('默认版块是 5,2', String(bbs.gids) === '5,2')
}

console.log('=== 版块签到 ===')
{
  calls.length = 0
  let signHits = 0
  routes = {
    getUserMissionsState: okMission,
    signIn: () => { signHits++; return { retcode: 0, message: '签到成功' } }
  }
  const r = await runBbs({ ck: ACCOUNT_CK, options: { gids: ['5', '2'] }, pace: false })
  check('两个版块各签一次', signHits === 2, String(signHits))
  check('状态 signed', r.status === 'signed', JSON.stringify(r))
  check('明细含两个版块名', r.detail.length === 2 && r.detail[0].includes('大别野'), r.detail.join(' | '))
  check('没有拉帖子列表（帖子任务未开）', !calls.some(c => c.url.includes('getForumPostList')))
}

console.log('=== 任务已完成就不签版块 ===')
{
  calls.length = 0
  routes = {
    getUserMissionsState: { retcode: 0, data: { can_get_points: 0, already_received_points: 15, total_points: 100, states: [] } },
    signIn: { retcode: 0, message: '签到成功' }
  }
  const r = await runBbs({ ck: ACCOUNT_CK, options: { gids: ['5', '2'] }, pace: false })
  check('不发签到请求', !calls.some(c => c.url.includes('signIn')), calls.map(c => c.url).join(' '))
  check('明细点明今天已完成', r.detail.some(d => d.includes('今天已完成')), r.detail.join(' | '))
}

console.log('=== 版块表 ===')
{
  check('版块 5 是大别野', BBS_FORUMS[5]?.name === '大别野')
  check('版块 2 的 forumId 是 26', BBS_FORUMS[2]?.forumId === '26')
  routes = { getUserMissionsState: okMission, signIn: { retcode: 0, message: 'ok' } }
  check('未知版块被跳过而不是报错', (await runBbs({ ck: ACCOUNT_CK, options: { gids: ['999'] }, pace: false })).detail.length === 0)
}

console.log('=== retcode 语义 ===')
{
  routes = { getUserMissionsState: okMission, signIn: { retcode: 0, message: '已签到' } }
  check('文案含已签 → already', (await runBbs({ ck: ACCOUNT_CK, options: { gids: ['5'] }, pace: false })).status === 'already')

  routes = { getUserMissionsState: okMission, signIn: { retcode: 1034, message: '验证码' } }
  check('1034 且没有 solver → captcha', (await runBbs({ ck: ACCOUNT_CK, options: { gids: ['5'] }, pace: false })).status === 'captcha')

  routes = { getUserMissionsState: okMission, signIn: { retcode: -100, message: '登录失效' } }
  const expired = await runBbs({ ck: ACCOUNT_CK, options: { gids: ['5'] }, pace: false })
  check('版块 -100 → ckExpired（phase=sign）', expired.status === 'ckExpired' && expired.phase === 'sign', JSON.stringify(expired))

  routes = { getUserMissionsState: { retcode: -100, message: '登录失效' } }
  const taskExpired = await runBbs({ ck: ACCOUNT_CK, options: { gids: ['5'] }, pace: false })
  check('任务列表 -100 → ckExpired（phase=task）', taskExpired.status === 'ckExpired' && taskExpired.phase === 'task', JSON.stringify(taskExpired))

  routes = { getUserMissionsState: { retcode: 500, message: 'boom' }, signIn: { retcode: 0 } }
  check('任务列表非 0 → failed', (await runBbs({ ck: ACCOUNT_CK, options: { gids: ['5'] }, pace: false })).status === 'failed')
}

console.log('=== 帖子任务：开了才拉帖子列表 ===')
{
  calls.length = 0
  routes = {
    getUserMissionsState: { retcode: 0, data: { can_get_points: 15, already_received_points: 0, states: [] } },
    signIn: { retcode: 0, message: 'ok' },
    getForumPostList: { retcode: 0, data: { list: [{ post: { post_id: '111', subject: '帖子A' } }, { post: { post_id: '222', subject: '帖子B' } }] } },
    getPostFull: { retcode: 0, message: 'OK' },
    upvotePost: { retcode: 0, message: 'OK' },
    getShareConf: { retcode: 0, message: 'OK' }
  }
  const r = await runBbs({ ck: ACCOUNT_CK, options: { gids: ['2'], read: true, like: true, share: true, readNum: 1, likeNum: 1 }, pace: false })
  check('看帖被调用', calls.some(c => c.url.includes('getPostFull')))
  check('点赞被调用', calls.some(c => c.url.includes('upvotePost')))
  check('分享被调用', calls.some(c => c.url.includes('getShareConf')))
  check('状态 signed 且明细含帖子任务', r.status === 'signed' && r.detail.some(d => d.includes('帖子任务')), r.detail.join(' | '))
  const list = calls.find(c => c.url.includes('getForumPostList'))
  check('帖子列表用 App 头（带 DS 与 verify_key）', !!list?.options?.headers?.DS && list?.options?.headers?.['x-rpc-verify_key'] === 'bll8iq97cem8', JSON.stringify(list?.options?.headers || {}))
  check('帖子列表 forum_id 取第一个版块', String(list?.url).includes('forum_id=26'), String(list?.url))
}

console.log('=== 验证码：bbs 域挑战 ===')
{
  calls.length = 0
  let signHits = 0
  routes = {
    getUserMissionsState: okMission,
    'misc/api/createVerification': { retcode: 0, data: { gt: 'G-1', challenge: 'C-1' } },
    'misc/api/verifyVerification': { retcode: 0, data: { challenge: 'CH-OK' } },
    signIn: (url, options) => {
      signHits++
      if (!options?.headers?.['x-rpc-challenge']) return { retcode: 1034, message: '验证码' }
      return { retcode: 0, message: '签到成功' }
    }
  }
  const seen = []
  const r = await runBbs({
    ck: ACCOUNT_CK,
    stoken: STOKEN,
    options: { gids: ['5'] },
    pace: false,
    solve: async ({ gt, challenge }) => { seen.push([gt, challenge]); return 'V-1' }
  })
  const created = calls.find(c => c.url.includes('misc/api/createVerification'))
  const verify = calls.find(c => c.url.includes('misc/api/verifyVerification'))
  const retry = calls.filter(c => c.url.includes('signIn')).pop()
  check('挑战走 bbs 域且带 is_high', String(created?.url).includes('is_high=true') && new URL(String(created?.url)).hostname === 'bbs-api.miyoushe.com', String(created?.url))
  check('verify 带三字段', String(verify?.options?.body).includes('geetest_validate') && String(verify?.options?.body).includes('|jordan'), String(verify?.options?.body))
  check('solver 拿到 gt/challenge', seen[0]?.[0] === 'G-1' && seen[0]?.[1] === 'C-1', JSON.stringify(seen))
  check('重放带 x-rpc-challenge', String(retry?.options?.headers?.['x-rpc-challenge']) === 'CH-OK', String(retry?.options?.headers?.['x-rpc-challenge']))
  check('解完即签到成功', r.status === 'signed' && signHits === 2, JSON.stringify({ r, signHits }))
}

console.log('=== 凭据分工：任务列表用账号 cookie，签到用 stoken ===')
{
  calls.length = 0
  routes = { getUserMissionsState: okMission, signIn: { retcode: 0, message: 'ok' } }
  await runBbs({ ck: ACCOUNT_CK, stoken: STOKEN, options: { gids: ['5'] }, pace: false })
  const missions = calls.find(c => c.url.includes('getUserMissionsState'))
  const signIn = calls.find(c => c.url.includes('signIn'))
  check('任务列表用账号 cookie', String(missions?.options?.headers?.Cookie).includes('cookie_token=t'), String(missions?.options?.headers?.Cookie))
  check('任务列表不带 DS', !missions?.options?.headers?.DS)
  check('签到用 stuid;stoken;mid', String(signIn?.options?.headers?.Cookie) === 'stuid=305071844;stoken=v2_abc;mid=MID1', String(signIn?.options?.headers?.Cookie))
  check('签到头带 verify_key', signIn?.options?.headers?.['x-rpc-verify_key'] === 'bll8iq97cem8')
  check('签到头 client_type=2', signIn?.options?.headers?.['x-rpc-client_type'] === '2')
  check('签到头带 DS', !!signIn?.options?.headers?.DS)
  check('设备号 UUID 形态', /^[0-9a-f]{8}-[0-9a-f]{4}-3[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(String(signIn?.options?.headers?.['x-rpc-device_id'] || '')), String(signIn?.options?.headers?.['x-rpc-device_id']))
}

console.log('=== 没有 stoken 时 App 头退回账号 cookie ===')
{
  calls.length = 0
  routes = { getUserMissionsState: okMission, signIn: { retcode: 0, message: 'ok' } }
  await runBbs({ ck: ACCOUNT_CK, options: { gids: ['5'] }, pace: false })
  const signIn = calls.find(c => c.url.includes('signIn'))
  check('没有 stoken 就用账号 cookie', String(signIn?.options?.headers?.Cookie).includes('cookie_token=t'), String(signIn?.options?.headers?.Cookie))
}

console.log('=== 版块 -100 不换凭据重试（同 signing 的中断语义） ===')
{
  calls.length = 0
  routes = { getUserMissionsState: okMission, signIn: { retcode: -100, message: '登录失效，请重新登录' } }
  const r = await runBbs({ ck: ACCOUNT_CK, stoken: STOKEN, options: { gids: ['5', '2'] }, pace: false })
  check('只打一次就中断', calls.filter(c => c.url.includes('signIn')).length === 1, String(calls.filter(c => c.url.includes('signIn')).length))
  check('消息带版块名', r.message.includes('大别野'), r.message)
}

console.log('=== 点赞触发验证码：取一次 challenge 重试 ===')
{
  calls.length = 0
  let likeHits = 0
  routes = {
    getUserMissionsState: { retcode: 0, data: { can_get_points: 15, already_received_points: 0, states: [] } },
    signIn: { retcode: 0, message: 'ok' },
    getForumPostList: { retcode: 0, data: { list: [{ post: { post_id: '111', subject: 'A' } }] } },
    'misc/api/createVerification': { retcode: 0, data: { gt: 'G', challenge: 'C' } },
    'misc/api/verifyVerification': { retcode: 0, data: { challenge: 'CH-LIKE' } },
    upvotePost: (url, options) => {
      likeHits++
      if (!options?.headers?.['x-rpc-challenge']) return { retcode: 1034, message: '验证码' }
      return { retcode: 0, message: 'OK' }
    }
  }
  const r = await runBbs({
    ck: ACCOUNT_CK,
    stoken: STOKEN,
    options: { gids: ['5'], like: true, likeNum: 1 },
    pace: false,
    solve: async () => 'V'
  })
  check('点赞重试一次并成功', likeHits === 2, String(likeHits))
  check('重试带 challenge', String(calls.filter(c => c.url.includes('upvotePost')).pop()?.options?.headers?.['x-rpc-challenge']) === 'CH-LIKE', '')
  check('整体状态 signed', r.status === 'signed', JSON.stringify(r))
}

console.log('=== 接线：runner 传 stoken / solve / pace ===')
{
  const src = fs.readFileSync(mod('modules/signin/runner.js'), 'utf8')
  check('社区把 stoken 传进 runBbs', /runBbs\(\{[\s\S]{0,160}stoken,/.test(src), '')
  check('社区传入 solve', /solve: \(\{ gt, challenge \}\) => solveGeetest/.test(src), '')
  check('社区传入 pace', /\bpace,/.test(src), '')
  check('任务列表 -100 才换票重试', /phase === 'task'/.test(src), '')
  check('游戏签到传入 solve 与 pace', /signOne\(\{ uid, game, region, ck: mys\.ck, solve, retries, pace \}\)/.test(src), '')
  // 检查实际发给各签到端点的区服，避免依赖 runner 的函数签名或换行。
  const { signUser } = await importMod('modules/signin/runner.js')
  const uids = { gs: ['500000001'], sr: ['200000002'], zzz: ['100000003'], bh3: ['100000004'] }
  const mys = { ck: ACCOUNT_CK, ltuid: '305071844', uids }
  const user = { getMysUser: game => uids[game] && mys }
  routes = {
    getUserGameRolesByCookie: { retcode: 0, data: { list: [
      { game_biz: 'bh3_cn', game_uid: '100000004', region: 'android01' }
    ] } },
    '/info?': { retcode: 0, data: { is_sign: true, total_sign_day: 1 } }
  }
  calls.length = 0
  const result = await signUser({ qq: '10001', user, config: { pace: false, bbs: { enable: false } } })
  const regions = Object.fromEntries(calls.filter(c => c.url.includes('/info?')).map(c => {
    const params = new URL(c.url).searchParams
    return [params.get('uid'), params.get('region')]
  }))
  check('四款游戏均完成签到状态检查', Object.keys(uids).every(game => result.games[game]?.already === 1))
  check('区服按游戏取（原神、星铁、绝区零按 UID，崩三用角色列表）',
    regions['500000001'] === 'cn_qd01' && regions['200000002'] === 'prod_gf_cn' &&
    regions['100000003'] === 'prod_gf_cn' && regions['100000004'] === 'android01', JSON.stringify(regions))

  const loveMys = fs.readFileSync(mod('model/loveMys.js'), 'utf8')
  const solveBlock = loveMys.slice(loveMys.indexOf('async solveGeetest'))
  check('一个挑战只解一次（重试交给调用方换新挑战）', !/tnAttempt/.test(solveBlock) && solveBlock.includes('一个挑战只解一次'), '')
  check('求解失败记录通道原始响应', solveBlock.includes('describeSolve('), '')
  check('失败类型写进日志', loveMys.includes('请求失败'), '')
}

console.log('=== signForum 单独可用（探测脚本依赖）===')
{
  routes = { signIn: { retcode: 0, message: '签到成功' } }
  const r = await signForum({ ck: ACCOUNT_CK, gid: '5' })
  check('返回 signed 与 retcode', r.status === 'signed' && r.retcode === 0, JSON.stringify(r))
}

finish()