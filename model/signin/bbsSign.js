/**
 * 社区签到（米游社讨论区）
 *
 * 版块签到默认开启；看帖 / 点赞 / 取消点赞 / 分享默认关闭。
 * 任务是否已完成先查 `getUserMissionsState`，避免重复请求触发风控。
 * 接口与盐值口径对齐 MihoyoBBSTools `mihoyobbs.py`（DS v1 用于任务列表，DS2 用于签到与点赞）。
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
  8: { id: '8', forumId: '57', name: '绝区零' }
}

/** 任务 id → 业务名 */
const MISSIONS = {
  58: { key: 'sign', done: 'is_get_award' },
  59: { key: 'read', done: 'is_get_award', num: 'read_num' },
  60: { key: 'like', done: 'is_get_award', num: 'like_num' },
  61: { key: 'share', done: 'is_get_award' }
}

/**
 * 按账号派生稳定设备号
 *
 * 必须是 UUID 形态且同一账号每次一致：服务端按设备维度做风控，
 * 每次换新设备会被当成陌生设备（MihoyoBBSTools 的 `get_device_id()` 也是 uuid3）。
 */
function deviceIdFor (ck) {
  return uuidV3(`axiu-signin-${ltuidFromCookie(ck) || 'anonymous'}`)
}

/** 社区 App 的 verify_key（与 App 的 app_id 同值） */
const VERIFY_KEY = 'bll8iq97cem8'

/**
 * 社区 App 头（签到 / 点赞 / 帖子列表 / 分享都用这一套）
 *
 * 对齐 MihoyoBBSTools `mihoyobbs.py` 的 `self.headers`：DS 用 App 盐、client_type=2、
 * 必须带 x-rpc-device_id 与 x-rpc-verify_key——缺设备号的请求会被判「登录失效」。
 *
 * @param {string} ck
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
 * 社区网页头（任务列表用）
 * @param {string} ck
 * @returns {object}
 */
function webHeaders (ck, deviceId = '') {
  // 任务列表走网页头：**不能带 DS / client_type**（MihoyoBBSTools 的 task_header 就没有），
  // 多带反而被拒成「登录失效」
  return {
    Accept: 'application/json, text/plain, */*',
    Cookie: ck,
    Origin: 'https://webstatic.mihoyo.com',
    Referer: 'https://webstatic.mihoyo.com',
    'Accept-Encoding': 'gzip, deflate',
    'Accept-Language': 'zh-CN,en-US;q=0.8',
    'X-Requested-With': 'com.mihoyo.hyperion',
    'User-Agent': USER_AGENT,
    ...(deviceId ? { 'x-rpc-device_id': deviceId } : {})
  }
}

/**
 * 读取今日任务状态
 * @param {string} ck
 * @returns {Promise<{ok: boolean, retcode: number, canGet: number, already: number, total: number, done: object, need: object}>}
 */
export async function getTaskState (ck, deviceId = '') {
  const url = `${BBS_API}/apihub/wapi/getUserMissionsState?point_sn=myb`
  const res = await requestJson(url, { headers: webHeaders(ck, deviceId) })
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
 * 版块签到
 * @param {{ck: string, gid: string}} p
 * @returns {Promise<{status: 'signed'|'already'|'captcha'|'ckExpired'|'failed', retcode: number, message: string}>}
 */
export async function signForum ({ ck, gid, challenge = '', deviceId = '' }) {
  const body = JSON.stringify({ gids: gid })
  const headers = { ...appHeaders(ck, deviceId), DS: dsPost(body) }
  if (challenge) headers['x-rpc-challenge'] = challenge
  const res = await requestJson(`${BBS_API}/apihub/app/api/signIn`, {
    method: 'POST',
    headers,
    body
  })
  const json = res.json || {}
  const code = Number(json.retcode ?? -1)
  const message = String(json.message || '')

  // 已签到也是 retcode 0，只能按文案区分（真实接口两种情况都返回 0）
  if (code === 0 && /已签|已经签到|签到了/.test(message)) return { status: 'already', retcode: code, message }
  if (code === 0) return { status: 'signed', retcode: code, message: message || '签到成功' }
  if (code === 1034 || code === 10035) return { status: 'captcha', retcode: code, message: message || '触发验证码' }
  if (code === -100) return { status: 'ckExpired', retcode: code, message: message || 'CK 失效' }
  if (/已签|已经签到|签到了/.test(message)) return { status: 'already', retcode: code, message }
  return { status: 'failed', retcode: code, message: message || `(${code})` }
}

/**
 * 帖子列表（看帖/点赞/分享取目标用）
 * @param {{ck: string, forumId?: string, size?: number}} p
 * @returns {Promise<Array<{postId: string, subject: string}>>}
 */
export async function getPostList ({ ck, forumId = '34', size = 20 }) {
  const url = `${BBS_API}/post/api/getForumPostList?forum_id=${forumId}&is_good=false&is_hot=false&page_size=${size}&sort_type=1`
  const res = await requestJson(url, { headers: webHeaders(ck) })
  return (res.json?.data?.list || []).map(item => ({
    postId: String(item?.post?.post_id || ''),
    subject: String(item?.post?.subject || '')
  })).filter(p => p.postId)
}

/**
 * 看帖
 * @param {{ck: string, postId: string}} p
 * @returns {Promise<boolean>}
 */
export async function readPost ({ ck, postId }) {
  const res = await requestJson(`${BBS_API}/post/api/getPostFull?post_id=${postId}`, { headers: webHeaders(ck) })
  return res.json?.message === 'OK'
}

/**
 * 点赞 / 取消点赞
 * @param {{ck: string, postId: string, cancel?: boolean}} p
 * @returns {Promise<boolean>}
 */
export async function votePost ({ ck, postId, cancel = false }) {
  const body = JSON.stringify({ post_id: postId, is_cancel: cancel })
  const res = await requestJson(`${BBS_API}/apihub/sapi/upvotePost`, {
    method: 'POST',
    headers: { ...appHeaders(ck), DS: dsPost(body) },
    body
  })
  return res.json?.message === 'OK'
}

/**
 * 分享
 * @param {{ck: string, postId: string}} p
 * @returns {Promise<boolean>}
 */
export async function sharePost ({ ck, postId }) {
  const res = await requestJson(`${BBS_API}/apihub/api/getShareConf?entity_id=${postId}&entity_type=1`, {
    headers: webHeaders(ck)
  })
  return res.json?.message === 'OK'
}

/**
 * 执行社区签到（版块签到 + 可选任务）
 *
 * 凭据分两套：网页端点（任务列表 / 帖子列表 / 看帖）认账号 cookie 里的 `cookie_token`；
 * App 端点（`/apihub/app/*`：版块签到、点赞）认 stoken。只带账号 cookie 打 App 端点会回
 * `-100 登录失效`——与 MihoyoBBSTools 把 `task_header`（账号 cookie）和 `headers`（stoken cookie）
 * 分开用是同一个道理。
 *
 * @param {{ck: string, stoken?: object|null, options?: {gids?: string[], read?: boolean, like?: boolean,
 *   cancelLike?: boolean, share?: boolean, readNum?: number, likeNum?: number}, solveCaptcha?: Function,
 *   deviceId?: string}} p
 *   stoken - stoken 条目（`{stuid, stoken, mid}`）；有则 App 端点优先用它，被拒时退回账号 cookie
 * @returns {Promise<{status: 'signed'|'already'|'partial'|'failed'|'ckExpired'|'captcha', message: string, detail: string[]}>}
 */
export async function runBbs ({ ck, stoken = null, options = {}, solveCaptcha = null, deviceId = '' }) {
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
  // App 端点默认用 stoken；没有 stoken 的账号只能拿账号 cookie 试
  let appCk = stokenCk || ck
  let altTried = false

  const state = await getTaskState(ck)
  if (!state.ok && state.retcode === -100) return { status: 'ckExpired', message: `任务列表：登录失效(${state.retcode})`, detail: [] }
  if (!state.ok) return { status: 'failed', message: `任务列表：查询失败(${state.retcode})`, detail: [] }

  /** 签一个版块：当前凭据被拒时换另一套复试一次，成功的凭据留给后续版块复用 */
  const signOnce = async (gid) => {
    altTried = false
    const first = await signForum({ ck: appCk, gid, deviceId: device })
    if (first.status !== 'ckExpired') return first
    const alt = appCk === ck ? stokenCk : ck
    if (!alt || alt === appCk) return first
    altTried = true
    const second = await signForum({ ck: alt, gid, deviceId: device })
    if (second.status !== 'ckExpired') appCk = alt
    return second
  }

  const detail = []
  let signed = 0
  let already = 0
  let failed = 0

  for (const gid of gids) {
    const forum = BBS_FORUMS[gid]
    if (!forum) continue
    let ret = await signOnce(forum.id)

    // 触发验证码：解一次后带 x-rpc-challenge 重试（与 loveMys.getvali 的重放口径一致）
    if (ret.status === 'captcha' && solveCaptcha) {
      const challenge = await solveCaptcha(ck)
      if (challenge) ret = await signForum({ ck: appCk, gid: forum.id, challenge, deviceId: device })
    }

    if (ret.status === 'signed') { signed++; detail.push(`${forum.name}：${ret.message}`) }
    else if (ret.status === 'already') { already++; detail.push(`${forum.name}：今天已签`) }
    else if (ret.status === 'ckExpired') {
      const extra = altTried ? '（stoken 与 ck 两套凭据均被拒）' : ''
      return { status: 'ckExpired', message: `${forum.name}：${ret.message}${extra}`, detail }
    }
    else if (ret.status === 'captcha') return { status: 'captcha', message: ret.message, detail }
    else { failed++; detail.push(`${forum.name}：${ret.message}`) }
  }

  const needRead = read && !state.done.read && readNum > 0
  const needLike = like && !state.done.like && likeNum > 0
  const needShare = share && !state.done.share
  if (needRead || needLike || needShare) {
    const posts = await getPostList({ ck })
    let readLeft = needRead ? readNum : 0
    let likeLeft = needLike ? likeNum : 0
    let shareDone = !needShare
    for (const post of posts) {
      if (readLeft > 0) { await readPost({ ck, postId: post.postId }); readLeft-- }
      if (likeLeft > 0) {
        // 点赞同属 App 端点：凭据被拒时同样换另一套试一次
        let ok = await votePost({ ck: appCk, postId: post.postId })
        if (!ok && appCk !== ck) {
          ok = await votePost({ ck, postId: post.postId })
          if (ok) appCk = ck
        }
        if (ok && cancelLike) await votePost({ ck: appCk, postId: post.postId, cancel: true })
        likeLeft--
      }
      if (!shareDone) shareDone = await sharePost({ ck, postId: post.postId })
      if (readLeft <= 0 && likeLeft <= 0 && shareDone) break
    }
    detail.push('帖子任务：已执行')
  }

  const status = failed > 0 && signed === 0 ? 'failed' : (signed === 0 ? 'already' : (failed > 0 ? 'partial' : 'signed'))
  const message = `成功 ${signed}、已签 ${already}、失败 ${failed}`
  return { status, message, detail }
}
