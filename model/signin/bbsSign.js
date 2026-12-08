/**
 * 社区签到（米游社讨论区）
 *
 * 对齐 MihoyoBBSTools mihoyobbs.py：
 * - 两套头：task_header（账号 cookie、网页 UA、不带 DS）只用于任务列表
 *   其余（帖子列表 / 看帖 / 分享 / 版块签到 / 点赞）全部走 App 头 —— stoken cookie + DS + client_type 2
 *   + verify_key + device_id（同 self.headers）
 * - signIn 遇 1034：bbs 域 createVerification -> 解 gt/challenge -> verifyVerification -> data.challenge
 *   再带 x-rpc-challenge 重放，最多两次尝试（同 signing() 的 for retry_count in range(2)）
 * - 版块之间、帖子任务之间 wait() 3-8 秒（同 wait()）
 */
import { BBS_API, USER_AGENT, APP_VERSION, dsApp, dsPost, requestJson, uuidV3, ltuidFromCookie } from './client.js'
import { buildStokenCookie } from '../../components/mysCookie.js'

/** 版块表：id=签到接口的 gids，forumId=帖子列表的 forum_id */
export const BBS_FORUMS = {
  1: { id: '1', forumId: '1', name: '崩坏3' },
  2: { id: '2', forumId: '26', name: '原神' },
  3: { id: '3', forumId: '30', name: '崩坏2' },
  4: { id: '4', forumId: '37', name: '未定事件簿' },
  5: { id: '5', forumId: '34', name: '大别野' },
  6: { id: '6', forumId: '52', name: '崩坏：星穹铁道' },
  8: { id: '8', forumId: '57', name: '绝区零' },
  9: { id: '9', forumId: '948', name: '崩坏：因缘精灵' },
  10: { id: '10', forumId: '950', name: '星布谷地' }
}

/** 任务 id -> 业务名 */
const MISSIONS = {
  58: { key: 'sign', done: 'is_get_award' },
  59: { key: 'read', done: 'is_get_award', num: 'read_num' },
  60: { key: 'like', done: 'is_get_award', num: 'like_num' },
  61: { key: 'share', done: 'is_get_award' }
}

/** 社区 App 的 verify_key（与 App 的 app_id 同值） */
const VERIFY_KEY = 'bll8iq97cem8'

const randomInt = (min, max) => min + Math.floor(Math.random() * (max - min + 1))
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

/** 按账号派生稳定设备号（UUID v3，同 MihoyoBBSTools get_device_id 的 uuid3 口径） */
function deviceIdFor (ck) {
  return uuidV3('axiu-signin-' + (ltuidFromCookie(ck) || 'anonymous'))
}

/**
 * App 头（帖子列表 / 看帖 / 分享 / 签到 / 点赞）
 * @param {string} ck stoken cookie（没有 stoken 时退回账号 cookie）
 * @param {string} [deviceId]
 * @returns {object}
 */
function appHeaders (ck, deviceId = '') {
  return {
    DS: dsApp(),
    Cookie: ck,
    'x-rpc-client_type': '2',
    'x-rpc-app_version': APP_VERSION,
    'x-rpc-sys_version': '12',
    'x-rpc-channel': 'miyousheluodi',
    'x-rpc-device_id': deviceId || deviceIdFor(ck),
    'x-rpc-device_name': 'Xiaomi MI 6',
    'x-rpc-device_model': 'Mi 6',
    'x-rpc-h265_supported': '1',
    'x-rpc-verify_key': VERIFY_KEY,
    'x-rpc-csm_source': 'discussion',
    'Content-Type': 'application/json; charset=UTF-8',
    Referer: 'https://app.mihoyo.com',
    'User-Agent': 'okhttp/4.9.3'
  }
}

/**
 * 网页头（任务列表专用）
 *
 * 对齐 task_header：只有这一处用账号 cookie，且**不带 DS / client_type**（多带会被判登录失效）。
 * @param {string} ck 账号 cookie
 * @returns {object}
 */
function taskHeaders (ck) {
  return {
    Accept: 'application/json, text/plain, */*',
    Cookie: ck,
    Origin: 'https://webstatic.mihoyo.com',
    Referer: 'https://webstatic.mihoyo.com',
    'Accept-Encoding': 'gzip, deflate',
    'Accept-Language': 'zh-CN,en-US;q=0.8',
    'X-Requested-With': 'com.mihoyo.hyperion',
    'User-Agent': USER_AGENT
  }
}

/**
 * 读取今日任务状态
 * @param {string} ck 账号 cookie
 * @returns {Promise<{ok: boolean, retcode: number, canGet: number, already: number, total: number,
 *   done: object, need: object}>}
 */
export async function getTaskState (ck) {
  const url = BBS_API + '/apihub/wapi/getUserMissionsState?point_sn=myb'
  const res = await requestJson(url, { headers: taskHeaders(ck) })
  const json = res.json || {}
  const retcode = Number(json.retcode ?? -1)
  const data = json.data || {}
  const done = { sign: false, read: false, like: false, share: false }
  const need = { read: 3, like: 5 }

  if (retcode === 0) {
    if (Number(data.can_get_points) === 0) {
      done.sign = true
      done.read = true
      done.like = true
      done.share = true
    } else {
      for (const [id, meta] of Object.entries(MISSIONS)) {
        const state = (data.states || []).find(x => Number(x.mission_id) === Number(id))
        if (!state) continue
        if (state[meta.done]) done[meta.key] = true
        else if (meta.num) need[meta.key] = Math.max(0, need[meta.key] - Number(state.happened_times || 0))
      }
    }
  }
  return {
    ok: retcode === 0,
    retcode,
    canGet: Number(data.can_get_points || 0),
    already: Number(data.already_received_points || 0),
    total: Number(data.total_points || 0),
    done,
    need
  }
}

/**
 * 取一次 bbs 域的过码 challenge
 *
 * 同 get_pass_challenge()：createVerification（is_high=true）-> 解 gt/challenge -> verifyVerification
 * 成功时返回 data.challenge，失败返回空串。
 *
 * @param {{ck: string, deviceId?: string, solve?: Function}} p
 *   ck - App 头所用的 stoken cookie；solve - async ({gt, challenge}) => validate
 * @returns {Promise<string>}
 */
export async function getPassChallenge ({ ck, deviceId = '', solve = null }) {
  if (!solve) return ''
  const created = await requestJson(BBS_API + '/misc/api/createVerification?is_high=true', {
    headers: appHeaders(ck, deviceId)
  })
  const data = created.json?.data || {}
  if (Number(created.json?.retcode ?? -1) !== 0 || !data.gt || !data.challenge) return ''

  const validate = await solve({ gt: data.gt, challenge: data.challenge })
  if (!validate) return ''

  const body = JSON.stringify({
    geetest_challenge: data.challenge,
    geetest_validate: validate,
    geetest_seccode: validate + '|jordan'
  })
  const res = await requestJson(BBS_API + '/misc/api/verifyVerification', {
    method: 'POST',
    headers: { ...appHeaders(ck, deviceId), DS: dsApp() },
    body
  })
  return Number(res.json?.retcode ?? -1) === 0 ? String(res.json?.data?.challenge || '') : ''
}

/**
 * 版块签到（单次请求）
 * @param {{ck: string, gid: string, challenge?: string, deviceId?: string}} p
 * @returns {Promise<{status: 'signed'|'already'|'captcha'|'ckExpired'|'failed', retcode: number, message: string}>}
 */
export async function signForum ({ ck, gid, challenge = '', deviceId = '' }) {
  const body = JSON.stringify({ gids: gid })
  const headers = { ...appHeaders(ck, deviceId), DS: dsPost(body) }
  if (challenge) headers['x-rpc-challenge'] = challenge
  const res = await requestJson(BBS_API + '/apihub/app/api/signIn', { method: 'POST', headers, body })
  const json = res.json || {}
  const code = Number(json.retcode ?? -1)
  const message = String(json.message || '')

  // 已签到也是 retcode 0，只能按文案区分（真实接口两种情况都返回 0）
  if (code === 0 && /已签|已经签到|签到了/.test(message)) return { status: 'already', retcode: code, message }
  if (code === 0) return { status: 'signed', retcode: code, message: message || '签到成功' }
  if (code === 1034 || code === 10035) return { status: 'captcha', retcode: code, message: message || '触发验证码' }
  if (code === -100) return { status: 'ckExpired', retcode: code, message: message || 'CK 失效' }
  if (/已签|已经签到|签到了/.test(message)) return { status: 'already', retcode: code, message }
  return { status: 'failed', retcode: code, message: message || ('(' + code + ')') }
}

/**
 * 版块签到（含一次过码重放）
 * @param {{ck: string, gid: string, deviceId?: string, solve?: Function}} p
 * @returns {Promise<{status: string, retcode: number, message: string}>}
 */
export async function signForumWithCaptcha ({ ck, gid, deviceId = '', solve = null }) {
  let challenge = ''
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await signForum({ ck, gid, deviceId, challenge })
    if (res.status !== 'captcha') return res
    const fresh = await getPassChallenge({ ck, deviceId, solve })
    if (!fresh) return res
    challenge = fresh
  }
  return { status: 'captcha', retcode: 1034, message: '触发验证码，未完成' }
}

/**
 * 帖子列表（看帖/点赞/分享取目标用）
 * @param {{ck: string, forumId?: string, size?: number, deviceId?: string}} p
 * @returns {Promise<Array<{postId: string, subject: string}>>}
 */
export async function getPostList ({ ck, forumId = '34', size = 20, deviceId = '' }) {
  const url = BBS_API + '/post/api/getForumPostList?forum_id=' + forumId + '&is_good=false&is_hot=false&page_size=' + size + '&sort_type=1'
  const res = await requestJson(url, { headers: appHeaders(ck, deviceId) })
  return (res.json?.data?.list || []).map(item => ({
    postId: String(item?.post?.post_id || ''),
    subject: String(item?.post?.subject || '')
  })).filter(p => p.postId)
}

/**
 * 看帖
 * @param {{ck: string, postId: string, deviceId?: string}} p
 * @returns {Promise<boolean>}
 */
export async function readPost ({ ck, postId, deviceId = '' }) {
  const res = await requestJson(BBS_API + '/post/api/getPostFull?post_id=' + postId, {
    headers: appHeaders(ck, deviceId)
  })
  return res.json?.message === 'OK'
}

/**
 * 点赞 / 取消点赞
 * @param {{ck: string, postId: string, cancel?: boolean, deviceId?: string, challenge?: string}} p
 * @returns {Promise<boolean>}
 */
export async function votePost ({ ck, postId, cancel = false, deviceId = '', challenge = '' }) {
  const body = JSON.stringify({ post_id: postId, is_cancel: cancel })
  const headers = { ...appHeaders(ck, deviceId), DS: dsPost(body) }
  if (challenge) headers['x-rpc-challenge'] = challenge
  const res = await requestJson(BBS_API + '/apihub/sapi/upvotePost', { method: 'POST', headers, body })
  return res.json?.message === 'OK'
}

/**
 * 分享
 * @param {{ck: string, postId: string, deviceId?: string}} p
 * @returns {Promise<boolean>}
 */
export async function sharePost ({ ck, postId, deviceId = '' }) {
  const res = await requestJson(BBS_API + '/apihub/api/getShareConf?entity_id=' + postId + '&entity_type=1', {
    headers: appHeaders(ck, deviceId)
  })
  return res.json?.message === 'OK'
}

/** 点赞（1034 时取一次 challenge 重试，同 like_posts 的 captcha_try） */
async function likeWithCaptcha ({ ck, postId, deviceId, solve }) {
  if (await votePost({ ck, postId, deviceId })) return true
  const challenge = await getPassChallenge({ ck, deviceId, solve })
  if (!challenge) return false
  return votePost({ ck, postId, deviceId, challenge })
}

/**
 * 执行社区签到（版块签到 + 可选任务）
 *
 * @param {{ck: string, stoken?: object|null, options?: {gids?: string[], read?: boolean, like?: boolean,
 *   cancelLike?: boolean, share?: boolean, readNum?: number, likeNum?: number}, solve?: Function,
 *   deviceId?: string, pace?: boolean}} p
 *   ck - 账号 cookie（任务列表用）；stoken - stoken 条目，App 头用 stuid;stoken;mid
 *   solve - async ({gt, challenge}) => validate
 * @returns {Promise<{status: 'signed'|'already'|'partial'|'failed'|'ckExpired'|'captcha',
 *   message: string, detail: string[], points?: {canGet: number, already: number, total: number},
 *   phase?: 'task'|'sign'}>}
 */
export async function runBbs ({ ck, stoken = null, options = {}, solve = null, deviceId = '', pace = true }) {
  const {
    gids = ['5', '2'],
    read = false,
    like = false,
    cancelLike = false,
    share = false,
    readNum = 3,
    likeNum = 5
  } = options

  const device = deviceId || deviceIdFor(ck)
  const stokenCk = stoken?.stoken
    ? buildStokenCookie({ stuid: stoken.stuid || ltuidFromCookie(ck), stoken: stoken.stoken, mid: stoken.mid || '' })
    : ''
  // App 头用 stoken；没有 stoken 的账号只能拿账号 cookie 试
  const appCk = stokenCk || ck

  const state = await getTaskState(ck)
  if (!state.ok && state.retcode === -100) {
    return { status: 'ckExpired', phase: 'task', message: '任务列表：登录失效(-100)', retcode: -100, detail: [] }
  }
  if (!state.ok) return { status: 'failed', message: '任务列表：查询失败(' + state.retcode + ')', retcode: state.retcode, detail: [] }

  const detail = []
  let signed = 0
  let already = 0
  let failed = 0

  if (state.done.sign) {
    detail.push('版块签到：今天已完成')
  } else {
    for (const gid of gids) {
      const forum = BBS_FORUMS[gid]
      if (!forum) continue
      const ret = await signForumWithCaptcha({ ck: appCk, gid: forum.id, deviceId: device, solve })

      if (ret.status === 'signed') {
        signed++
        detail.push(forum.name + '：' + ret.message)
        if (pace) await sleep(randomInt(3000, 8000))
      } else if (ret.status === 'already') {
        already++
        detail.push(forum.name + '：今天已签')
      } else if (ret.status === 'ckExpired') {
        // 同 signing()：-100 视为凭据失效（这里不删用户 stoken，只报出来）
        return { status: 'ckExpired', phase: 'sign', message: forum.name + '：' + ret.message, retcode: ret.retcode ?? null, detail }
      } else if (ret.status === 'captcha') {
        return { status: 'captcha', message: forum.name + '：' + ret.message, retcode: ret.retcode ?? 1034, detail }
      } else {
        failed++
        detail.push(forum.name + '：' + ret.message)
      }
    }
  }

  const needRead = read && !state.done.read && readNum > 0
  const needLike = like && !state.done.like && likeNum > 0
  const needShare = share && !state.done.share
  if (needRead || needLike || needShare) {
    const firstForum = BBS_FORUMS[gids[0]] || BBS_FORUMS[5]
    const posts = await getPostList({ ck: appCk, forumId: firstForum.forumId, deviceId: device })
    let readLeft = needRead ? readNum : 0
    let likeLeft = needLike ? likeNum : 0
    let shareDone = !needShare
    for (const post of posts) {
      if (readLeft > 0) {
        await readPost({ ck: appCk, postId: post.postId, deviceId: device })
        readLeft--
        if (pace) await sleep(randomInt(3000, 8000))
      }
      if (likeLeft > 0) {
        const ok = await likeWithCaptcha({ ck: appCk, postId: post.postId, deviceId: device, solve })
        if (ok && cancelLike) await votePost({ ck: appCk, postId: post.postId, cancel: true, deviceId: device })
        likeLeft--
        if (pace) await sleep(randomInt(3000, 8000))
      }
      if (!shareDone) {
        // share_post：失败最多 3 次
        for (let i = 0; i < 3 && !shareDone; i++) {
          shareDone = await sharePost({ ck: appCk, postId: post.postId, deviceId: device })
          if (!shareDone && pace) await sleep(randomInt(3000, 8000))
        }
        if (pace) await sleep(randomInt(3000, 8000))
      }
      if (readLeft <= 0 && likeLeft <= 0 && shareDone) break
    }
    detail.push('帖子任务：已执行')
  }

  const status = failed > 0 && signed === 0 ? 'failed' : (signed === 0 ? 'already' : (failed > 0 ? 'partial' : 'signed'))
  const message = '成功 ' + signed + '、已签 ' + already + '、失败 ' + failed
  // 米游币口径一并带出（报告里要显示「可领 N 米游币」）
  const points = { canGet: state.canGet, already: state.already, total: state.total }
  return { status, message, retcode: 0, detail, points }
}