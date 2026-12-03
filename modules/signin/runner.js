/**
 * 签到编排 —— 以「用户有没有对应游戏的 CK」为唯一判定门
 *
 * 不再有 profile / 注册步骤：有 CK 就签该游戏下的全部 UID，没有就跳过（不计失败）。
 * CK 失效时用 stoken 换票重试一次；仍失败只记失败，**不删 CK、不删 stoken**。
 */
import NoteUser from '../../model/mys/NoteUser.js'
import { getServer } from '../../model/mys/passportUtils.js'
import { GAME_INFO } from '../../model/signin/client.js'
import { signOne } from '../../model/signin/gameSign.js'
import { runBbs } from '../../model/signin/bbsSign.js'
import { signCloudGenshin } from '../../model/signin/cloudGenshin.js'
import { refreshCkByLtuid, findStokenByLtuid } from '../../model/mys/ckRefresh.js'
import { solveChallenge } from '../../model/signin/captcha.js'
import { LOG_PREFIX } from '../../components/constants.js'

const GAMES = ['gs', 'sr', 'zzz']
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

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

  const gamesConfig = config.games || {}
  for (const game of GAMES) {
    if (gamesConfig[game] === false) continue
    const mys = owner.getMysUser(game)
    if (!mys?.ck) continue

    const uids = mys.uids?.[game] || []
    const bucket = { total: uids.length, signed: 0, already: 0, failed: [], skipped: 0 }
    for (const uid of uids) {
      const region = getServer(uid)
      let ret = await signOne({ uid, game, region, ck: mys.ck })

      // CK 失效：用 stoken 换票重试一次（换不到就记失败）
      if (ret.status === 'ckExpired') {
        const fresh = await refreshCkByLtuid(mys.ltuid, { persist: false })
        if (fresh) {
          mys.ck = fresh
          ret = await signOne({ uid, game, region, ck: fresh })
        }
      }

      // 触发验证码：解一次后带 x-rpc-challenge 重试
      if (ret.status === 'captcha') {
        const challenge = await solveChallenge({
          ck: mys.ck,
          game,
          uid,
          retcode: 1034,
          retries: Number(config.captchaRetries ?? 3)
        })
        if (challenge) ret = await signOne({ uid, game, region, ck: mys.ck, challenge })
      }

      if (ret.status === 'signed') bucket.signed++
      else if (ret.status === 'already') bucket.already++
      else if (ret.status === 'captcha') bucket.failed.push({ uid, message: '触发验证码，未完成' })
      else bucket.failed.push({ uid, message: ret.message || '签到失败' })
      await sleep(300)
    }
    result.games[game] = bucket
  }

  // 社区签到：默认开；四个帖子任务默认关
  const bbsConfig = config.bbs || {}
  if (bbsConfig.enable !== false) {
    const source = ['gs', 'sr', 'zzz'].map(g => owner.getMysUser(g)).find(m => m?.ck)
    if (source?.ck) {
      const retries = Number(config.captchaRetries ?? 3)
      // App 端点（版块签到 / 点赞）认 stoken，网页端点（任务列表 / 帖子）认账号 cookie
      const stoken = (await findStokenByLtuid(source.ltuid))?.stoken || null
      const runOnce = (ck) => runBbs({
        ck,
        stoken,
        solveCaptcha: (c) => solveChallenge({ ck: c, game: 'gs', uid: '', retcode: 1034, retries }),
        deviceId: source.device || '',
        options: {
          gids: String(bbsConfig.gids || '5,2').split(/[,，\s]+/).filter(Boolean),
          read: bbsConfig.read === true,
          like: bbsConfig.like === true,
          cancelLike: bbsConfig.cancelLike === true,
          share: bbsConfig.share === true,
          readNum: Number(bbsConfig.readNum ?? 3),
          likeNum: Number(bbsConfig.likeNum ?? 5)
        }
      })

      result.bbs = await runOnce(source.ck)
      // 两套凭据都被拒，才算 CK 真过期：换一份新 cookie 重试一次（不回写账号，避免冲刷原有字段）
      if (result.bbs.status === 'ckExpired') {
        const fresh = await refreshCkByLtuid(source.ltuid, { persist: false })
        if (fresh) {
          source.ck = fresh
          result.bbs = await runOnce(fresh)
        }
      }
    }
  }

  // 云游戏（本次只有云原神）
  if (config.cloud?.genshin === true) {
    const mys = owner.getMysUser('gs')
    if (mys?.ck) {
      const stoken = (await findStokenByLtuid(mys.ltuid))?.stoken || null
      let ret = await signCloudGenshin({ ck: mys.ck, stoken })
      // 通行证凭据失效：用 stoken 换票重试一次（与游戏签到同一口径）
      if (ret.status === 'ckExpired') {
        const fresh = await refreshCkByLtuid(mys.ltuid, { persist: false })
        if (fresh) {
          mys.ck = fresh
          ret = await signCloudGenshin({ ck: fresh, stoken })
        }
      }
      result.cloud = ret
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
    logger?.error(`${LOG_PREFIX}[签到] 读取用户表失败: ${err.message}`)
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
