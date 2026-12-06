/**
 * 签到编排 —— 以「用户有没有对应游戏的 CK」为唯一判定门
 *
 * 节奏与重试对齐 MihoyoBBSTools：
 * - 每个 UID 之间、每个游戏之间留 2-8 秒（signin.pace，默认开）
 * - luna/info 非 0、社区任务列表 -100 → 用 stoken 换一次 cookie_token 后重试一次
 * - 社区版块签到 -100 是 stoken 失效：不清用户凭据，只报出来
 * - CK 失效时只换 cookie_token 这一个字段（patchCookieToken），其余字段原样保留
 */
import NoteUser from '../../model/mys/NoteUser.js'
import { getServer, getSrServer } from '../../model/mys/passportUtils.js'
import { GAME_INFO } from '../../model/signin/client.js'
import { signOne } from '../../model/signin/gameSign.js'
import { runBbs } from '../../model/signin/bbsSign.js'
import { signCloudGenshin } from '../../model/signin/cloudGenshin.js'
import { refreshCkByLtuid, findStokenByLtuid } from '../../model/mys/ckRefresh.js'
import { solveGeetest } from '../../model/signin/captcha.js'
import { getCloudCookie, getCloudCombo } from '../../model/cloudStore.js'
import { signCloudZzz } from '../../model/signin/cloudZzz.js'
import { LOG_PREFIX } from '../../components/constants.js'

const GAMES = ['gs', 'sr', 'zzz']
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))
const randomInt = (min, max) => min + Math.floor(Math.random() * (max - min + 1))

/**
 * 该用户是否有任何游戏 CK
 * @param {object} user NoteUser 实例
 * @returns {boolean}
 */
export function hasAnyCk (user) {
  return GAMES.some(game => !!user.getMysUser(game)?.ck)
}

/**
 * 签一个用户
 * @param {{qq: string, user?: object, config?: object}} p
 * @returns {Promise<{qq: string, skipped: boolean, games: object, bbs: object|null, cloud: object|null}>}
 */
export async function signUser ({ qq, user = null, config = {} }) {
  const result = { qq: String(qq), skipped: false, games: {}, bbs: null, cloud: null }
  const owner = user || await NoteUser.create(qq)
  if (!hasAnyCk(owner)) {
    result.skipped = true
    return result
  }

  const pace = config.pace !== false
  const retries = Number(config.captchaRetries ?? 3)
  /** 签到节奏：MihoyoBBSTools 在每个账号 / 版块 / 换票之间都等 2-8 秒 */
  const pause = async (min = 2000, max = 8000) => {
    if (pace) await sleep(randomInt(min, max))
  }

  const gamesConfig = config.games || {}
  for (const game of GAMES) {
    if (gamesConfig[game] === false) continue
    const mys = owner.getMysUser(game)
    if (!mys?.ck) continue

    const uids = mys.uids?.[game] || []
    const bucket = { total: uids.length, signed: 0, already: 0, failed: [], skipped: 0 }
    for (const uid of uids) {
      await pause()
      // 区服标识按游戏取：原神是 cn_gf01 这类，星铁与绝区零是 prod_*（zzz 的 luna 只认 prod_*）
      const region = game === 'gs' ? getServer(uid) : getSrServer(uid)
      /** 验证码求解：gt/challenge 由 luna/sign 响应给出，这里只解 */
      const solve = ({ gt, challenge }) => solveGeetest({ gt, challenge, ck: mys.ck, uid, game, retries })
      let ret = await signOne({ uid, game, region, ck: mys.ck, solve, retries, pace })

      // CK 失效：换 cookie_token 后重试一次（同 gamecheckin.py 的 update_cookie_token）
      if (ret.status === 'ckExpired') {
        const fresh = await refreshCkByLtuid(mys.ltuid, { ck: mys.ck })
        if (fresh) {
          mys.ck = fresh
          ret = await signOne({
            uid,
            game,
            region,
            ck: fresh,
            solve: ({ gt, challenge }) => solveGeetest({ gt, challenge, ck: fresh, uid, game, retries }),
            retries,
            pace
          })
        }
      }

      if (ret.status === 'signed') bucket.signed++
      else if (ret.status === 'already') bucket.already++
      else if (ret.status === 'captcha') bucket.failed.push({ uid, message: '触发验证码，未完成' })
      else bucket.failed.push({ uid, message: ret.message || '签到失败' })
    }
    result.games[game] = bucket
  }

  // 社区签到：默认开；四个帖子任务默认关
  const bbsConfig = config.bbs || {}
  if (bbsConfig.enable !== false) {
    const source = ['gs', 'sr', 'zzz'].map(g => owner.getMysUser(g)).find(m => m?.ck)
    if (source?.ck) {
      await pause()
      // App 头认 stoken，网页头（任务列表）认账号 cookie
      const stoken = (await findStokenByLtuid(source.ltuid))?.stoken || null
      const runOnce = (ck) => runBbs({
        ck,
        stoken,
        pace,
        deviceId: source.device || '',
        solve: ({ gt, challenge }) => solveGeetest({ gt, challenge, ck, game: 'gs', retries }),
        options: {
          gids: String(bbsConfig.gids || '5,2').split(/[,，s]+/).filter(Boolean),
          read: bbsConfig.read === true,
          like: bbsConfig.like === true,
          cancelLike: bbsConfig.cancelLike === true,
          share: bbsConfig.share === true,
          readNum: Number(bbsConfig.readNum ?? 3),
          likeNum: Number(bbsConfig.likeNum ?? 5)
        }
      })

      result.bbs = await runOnce(source.ck)
      // 任务列表 -100 才是 cookie_token 过期：换票重试一次；版块签到 -100 属 stoken 失效，不重试
      if (result.bbs.status === 'ckExpired' && result.bbs.phase === 'task') {
        const fresh = await refreshCkByLtuid(source.ltuid, { ck: source.ck })
        if (fresh) {
          source.ck = fresh
          result.bbs = await runOnce(fresh)
        }
      }
    }
  }

  // 云游戏（本次只有云原神）：用 #云原神扫码登陆 存下的会话，stoken 换不出 combo_token
  if (config.cloud?.genshin === true) {
    const mys = owner.getMysUser('gs')
    if (mys?.ck) {
      const cloudCk = getCloudCookie(result.qq, mys.ltuid)
      if (!cloudCk) {
        result.cloud = { status: 'failed', message: '云原神未授权，请发 #云原神扫码登陆' }
      } else {
        const ret = await signCloudGenshin({ ck: cloudCk, pace })
        result.cloud = ret.status === 'ckExpired'
          ? { status: 'failed', message: '云原神授权已过期，请重发 #云原神扫码登陆' }
          : ret
      }
    }
  }

  // 云绝区零：没有 Web 端，凭据只能是手填的 combo_token（#云绝区零token）
  if (config.cloud?.zzz === true) {
    const mys = GAMES.map(game => owner.getMysUser(game)).find(item => item?.ltuid)
    const combo = mys?.ltuid ? getCloudCombo(result.qq, mys.ltuid, 'zzz') : ''
    if (!combo) {
      result.cloudZzz = { status: 'failed', message: '云绝区零未配置 token，请发 #云绝区零token <x-rpc-combo_token>' }
    } else {
      const ret = await signCloudZzz({ comboToken: combo, pace })
      result.cloudZzz = ret.status === 'ckExpired'
        ? { status: 'failed', message: '云绝区零 token 已失效，请重发 #云绝区零token <token>' }
        : ret
    }
  }

  return result
}

/**
 * 签全部有 CK 的用户
 * @param {{config?: object, delayMs?: number, onUser?: Function}} p
 * @returns {Promise<object[]>}
 */
export async function signAllUsers ({ config = {}, delayMs = 1500, onUser = null } = {}) {
  const list = []
  let rows = []
  try {
    const { default: UserDB } = await import('../../model/db/index.js')
    rows = await UserDB.findAll({ where: { type: 'qq' } })
  } catch (err) {
    logger?.error('[Axiu-Plugin][签到] 读取用户表失败: ' + err.message)
    return list
  }

  for (const row of rows) {
    const qq = String(row.id)
    const result = await signUser({ qq, config })
    if (result.skipped) continue
    list.push(result)
    if (onUser) await onUser(result)
    if (delayMs > 0) await sleep(delayMs)
  }
  return list
}

export { GAME_INFO }