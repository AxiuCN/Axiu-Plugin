/**
 * 社区签到（model/signin/bbsSign.js）
 *
 * 覆盖默认开关（版块签到开、帖子任务关）、gids 循环、retcode 语义、
 * 以及「帖子任务关了就不该拉帖子列表」——这条守住的是风控面。
 */
import { checker, importMod, installFrameworkStubs } from './_helper.mjs'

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
  return { ok: true, status: 200, text: async () => JSON.stringify(payload) }
}

const { runBbs, BBS_FORUMS } = await importMod('model/signin/bbsSign.js')
const { getPluginConfig } = await importMod('components/config.js')

const okMission = { retcode: 0, data: { can_get_points: 15, already_received_points: 0, total_points: 100, states: [] } }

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
  const r = await runBbs({ ck: 'ck', options: { gids: ['5', '2'] } })
  check('两个版块各签一次', signHits === 2, String(signHits))
  check('状态 signed', r.status === 'signed', JSON.stringify(r))
  check('明细含两个版块名', r.detail.length === 2 && r.detail[0].includes('大别野'), r.detail.join(' | '))
  check('没有拉帖子列表（帖子任务未开）', !calls.some(c => c.url.includes('getForumPostList')))
}

console.log('=== 版块表 ===')
{
  check('版块 5 是大别野', BBS_FORUMS[5]?.name === '大别野')
  check('版块 2 的 forumId 是 26', BBS_FORUMS[2]?.forumId === '26')
  check('未知版块被跳过而不是报错', (await runBbs({ ck: 'ck', options: { gids: ['999'] } })).detail.length === 0)
}

console.log('=== retcode 语义 ===')
{
  routes = { getUserMissionsState: okMission, signIn: { retcode: 0, message: '已签到' } }
  const r = await runBbs({ ck: 'ck', options: { gids: ['5'] } })
  check('文案含已签 → already', r.status === 'already', JSON.stringify(r))

  routes = { getUserMissionsState: okMission, signIn: { retcode: 1034, message: '验证码' } }
  check('1034 → captcha', (await runBbs({ ck: 'ck', options: { gids: ['5'] } })).status === 'captcha')

  routes = { getUserMissionsState: okMission, signIn: { retcode: -100, message: '登录失效' } }
  check('-100 → ckExpired', (await runBbs({ ck: 'ck', options: { gids: ['5'] } })).status === 'ckExpired')

  routes = { getUserMissionsState: { retcode: -100, message: '登录失效' } }
  check('任务列表 -100 → ckExpired', (await runBbs({ ck: 'ck', options: { gids: ['5'] } })).status === 'ckExpired')

  routes = { getUserMissionsState: { retcode: 500, message: 'boom' }, signIn: { retcode: 0 } }
  check('任务列表非 0 → failed', (await runBbs({ ck: 'ck', options: { gids: ['5'] } })).status === 'failed')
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
  const r = await runBbs({ ck: 'ck', options: { gids: ['2'], read: true, like: true, share: true, readNum: 1, likeNum: 1 } })
  check('看帖被调用', calls.some(c => c.url.includes('getPostFull')))
  check('点赞被调用', calls.some(c => c.url.includes('upvotePost')))
  check('分享被调用', calls.some(c => c.url.includes('getShareConf')))
  check('状态 signed 且明细含帖子任务', r.status === 'signed' && r.detail.some(d => d.includes('帖子任务')), r.detail.join(' | '))
}

console.log('=== 验证码：解一次后带 x-rpc-challenge 重试 ===')
{
  calls.length = 0
  let signHits = 0
  routes = {
    getUserMissionsState: okMission,
    signIn: (url, options) => {
      signHits++
      // 第一次 1034，第二次（带 challenge）成功
      if (!options?.headers?.['x-rpc-challenge']) return { retcode: 1034, message: '验证码' }
      return { retcode: 0, message: '签到成功' }
    }
  }
  const r = await runBbs({ ck: 'ck', options: { gids: ['5'] }, solveCaptcha: async () => 'CH-1' })
  check('触发 1034 后被重试', signHits === 2, String(signHits))
  check('重试带 x-rpc-challenge', calls.some(c => String(c.options?.headers?.['x-rpc-challenge']) === 'CH-1'), '')
  check('重试后判成功', r.status === 'signed', JSON.stringify(r))
}

console.log('=== 验证码：解不出来仍判 captcha ===')
{
  routes = { getUserMissionsState: okMission, signIn: { retcode: 1034, message: '验证码' } }
  check('没有 solver 时标记 captcha', (await runBbs({ ck: 'ck', options: { gids: ['5'] } })).status === 'captcha')
  check('solver 返回空也算 captcha', (await runBbs({ ck: 'ck', options: { gids: ['5'] }, solveCaptcha: async () => '' })).status === 'captcha')
}

console.log('=== 过码适配层（solveChallenge） ===')
{
  const { solveChallenge } = await importMod('model/signin/captcha.js')
  let attempts = 0
  const ok = await solveChallenge({ ck: 'ck', retries: 2 }, {
    geetest: async () => { attempts++; return { data: { challenge: 'CH-OK' } } }
  })
  check('拿到 challenge 即返回', ok === 'CH-OK' && attempts === 1, `${ok}/${attempts}`)

  let tries = 0
  const bad = await solveChallenge({ ck: 'ck', retries: 3 }, {
    geetest: async () => { tries++; return { data: null } }
  })
  check('失败时按 retries 重试', bad === '' && tries === 3, `${tries}`)
  check('没有 ck 直接返回空', (await solveChallenge({ ck: '' })) === '')

  const threw = await solveChallenge({ ck: 'ck', retries: 2 }, {
    geetest: async () => { throw new Error('boom') }
  })
  check('过码抛错不冒泡', threw === '')
}

console.log('=== 请求头口径（对齐 MihoyoBBSTools） ===')
{
  calls.length = 0
  routes = { getUserMissionsState: okMission, signIn: { retcode: 0, message: 'ok' } }
  await runBbs({ ck: 'ltuid=123456;account_id=123456;cookie_token=t', options: { gids: ['5'] } })
  const missions = calls.find(c => c.url.includes('getUserMissionsState'))
  const signIn = calls.find(c => c.url.includes('signIn'))
  check('任务列表不带 DS（带了会被判登录失效）', !missions?.options?.headers?.DS, JSON.stringify(missions?.options?.headers || {}))
  check('任务列表带 Cookie', String(missions?.options?.headers?.Cookie).includes('ltuid=123456'))
  check('签到头带 verify_key', signIn?.options?.headers?.['x-rpc-verify_key'] === 'bll8iq97cem8', '')
  check('签到头带设备号', /^[0-9a-f]{32}$/.test(String(signIn?.options?.headers?.['x-rpc-device_id'] || '')), String(signIn?.options?.headers?.['x-rpc-device_id']))
  check('签到头 client_type=2', signIn?.options?.headers?.['x-rpc-client_type'] === '2')
  check('签到头带 DS', !!signIn?.options?.headers?.DS)
}

finish()
