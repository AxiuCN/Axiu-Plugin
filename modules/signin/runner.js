/**
 * 签到编排 —— 以「用户有没有对应游戏的 CK」为唯一判定门
 *
 * 节奏与重试对齐 MihoyoBBSTools：
 * - 每个 UID 之间、每个游戏之间留 2-8 秒（signin.pace，默认开）
 * - luna/info 非 0、社区任务列表 -100 → 用 stoken 换一次 cookie_token 后重试一次
 * - 社区版块签到 -100 是 stoken 失效：不清用户凭据，只报出来
 * - CK 失效时只换 cookie_token 这一个字段（patchCookieToken），其余字段原样保留
 *
 * **账号级短路**：同一 ltuid 换票失败一次后，本轮后续 UID / 社区都不再尝试（不重复空请求），
 * 统一记为 `needsRescan`（报告里只提示「登录已失效」，不回显 retcode）。
 *
 * 结果形状：
 * - `games[game] = { total, signed, already, failed: [{ uid, message, retcode, needsRescan }] }`
 * - `bbs = { status: 'ok'|'already'|'failed'|'skipped', message, retcode?, needsRescan? }`
 * - `cloud = { status: 'ok'|'already'|'failed'|'skipped', message, retcode? }`（未授权 = skipped）
 */
import NoteUser from '../../model/mys/NoteUser.js'
import { getServer, getSrServer } from '../../model/mys/passportUtils.js'
import { ensureGameRegion } from '../../model/mys/gameRegion.js'
import { GAMES as GAME_LIST } from '../../components/games.js'
import { GAME_INFO } from '../../model/signin/client.js'
import { signOne } from '../../model/signin/gameSign.js'
import { runBbs } from '../../model/signin/bbsSign.js'
import { refreshCkByLtuid, findStokenByLtuid } from '../../model/mys/ckRefresh.js'
import { solveGeetest } from '../../model/signin/captcha.js'
import { getCloudCookie, getCloudToken, saveCloudToken, removeCloudToken } from '../../model/cloudStore.js'
import { signCloudGame, resolveCloudGame } from '../../model/signin/cloudGame.js'
import stokenStore from '../../model/stokenStore.js'
import { inScope } from './scope.js'
import { LOG_PREFIX } from '../../components/constants.js'

const GAMES = GAME_LIST.map(game => game.key)
/** region 可以按 UID 前缀推断的旧游戏（注册表 regionFromUid）；新游戏 region 取角色列表缓存 */
const PREFIX_REGION_GAMES = new Set(GAME_LIST.filter(game => game.regionFromUid).map(game => game.key))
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

  /** 本轮已确认 sk/CK 换票失败的账号（短路用） */
  const broken = new Set()

  const regionsByAccount = new Map()
  const gamesConfig = config.games || {}
  for (const game of GAMES) {
    if (gamesConfig[game] === false) continue
    const mys = owner.getMysUser(game)
    if (!mys?.ck) continue

    const uids = mys.uids?.[game] || []
    const bucket = { total: uids.length, signed: 0, already: 0, failed: [], skipped: 0 }
    for (const uid of uids) {
      if (broken.has(String(mys.ltuid))) {
        // 账号级短路：本轮已经换票失败，后续 UID 不再发请求
        bucket.failed.push({ uid, message: '登录已失效', retcode: -100, needsRescan: true })
        continue
      }
      await pause()
      // 区服标识按游戏取：原神是 cn_gf01 这类，星铁与绝区零是 prod_*（zzz 的 luna 只认 prod_*）；
      // 新游戏的 region 值因游戏而异（android01 / cn_gf01 / prod_gf_cn …），只能用角色列表里的 role.region
      let region = ''
      if (game === 'gs') region = getServer(uid)
      else if (PREFIX_REGION_GAMES.has(game)) region = getSrServer(uid)
      else {
        if (!regionsByAccount.has(mys.ltuid)) regionsByAccount.set(mys.ltuid, new Map())
        region = await ensureGameRegion({ game, uid, ck: mys.ck, regions: regionsByAccount.get(mys.ltuid) })
      }
      if (!region) {
        bucket.failed.push({ uid, message: '未取得区服信息', retcode: null })
        continue
      }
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
        } else {
          broken.add(String(mys.ltuid))
        }
        // 换票成功但重试仍失效：同样判该账号失效
        if (ret.status === 'ckExpired') {
          broken.add(String(mys.ltuid))
          bucket.failed.push({ uid, message: '登录已失效', retcode: ret.retcode ?? -100, needsRescan: true })
          continue
        }
      }

      if (ret.status === 'signed') bucket.signed++
      else if (ret.status === 'already') bucket.already++
      else if (ret.status === 'captcha') bucket.failed.push({ uid, message: '触发验证码，未完成', retcode: ret.retcode ?? 1034 })
      else bucket.failed.push({ uid, message: ret.message || '签到失败', retcode: ret.retcode ?? null })
    }
    result.games[game] = bucket
  }

  // 社区签到：默认开；四个帖子任务默认关
  const bbsConfig = config.bbs || {}
  if (bbsConfig.enable !== false) {
    const source = GAMES.map(g => owner.getMysUser(g)).find(m => m?.ck)
    if (source?.ck && broken.has(String(source.ltuid))) {
      // 账号级短路：游戏侧已确认失效，社区也不再发请求
      result.bbs = { status: 'failed', message: '登录已失效', retcode: -100, needsRescan: true, detail: [] }
    } else if (source?.ck) {
      await pause()
      // App 头认 stoken，网页头（任务列表）认账号 cookie
      const stoken = (await findStokenByLtuid(source.ltuid))?.stoken || null
      // 社区没有游戏 UID：用该账号任一游戏 UID 兜底（设备指纹与日志都要一个身份）
      const bbsUid = GAMES.map(g => owner.getUid(g)).find(Boolean) || ''
      const runOnce = (ck) => runBbs({
        ck,
        stoken,
        pace,
        deviceId: source.device || '',
        solve: ({ gt, challenge }) => solveGeetest({ gt, challenge, ck, uid: bbsUid, game: 'gs', retries }),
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

      const raw = await runOnce(source.ck)
      // 任务列表 -100 才是 cookie_token 过期：换票重试一次；版块签到 -100 属 stoken 失效，不重试
      let ret = raw
      if (raw.status === 'ckExpired' && raw.phase === 'task') {
        const fresh = await refreshCkByLtuid(source.ltuid, { ck: source.ck })
        if (fresh) {
          source.ck = fresh
          ret = await runOnce(fresh)
        } else {
          broken.add(String(source.ltuid))
        }
      }
      // 验证码失败：换新挑战再来（runOnce 会重新 createVerification）
      const captchaRounds = Math.max(1, Number(retries) || 1)
      for (let attempt = 1; ret.status === 'captcha' && attempt < captchaRounds; attempt++) {
        await pause()
        ret = await runOnce(source.ck)
      }
      const rescan = ret.status === 'ckExpired'
      if (rescan) broken.add(String(source.ltuid))
      result.bbs = {
        // partial（部分版块失败）按失败计入，否则「部分成功」永远统计不出来
        status: ret.status === 'signed' ? 'ok' : (ret.status === 'already' ? 'already' : 'failed'),
        message: ret.message,
        retcode: ret.retcode ?? null,
        detail: ret.detail || [],
        points: ret.points || null,
        needsRescan: rescan
      }
    }
  }

  // 云游戏（云原神 / 云绝区零）
  //
  // 参与条件两条：① 该游戏的 `signin.cloud.<game>` 开着 ② 该账号有**对应游戏的 CK**。
  // 凭据来源见 docs/模块-签到.md 8.4：缓存 → v2 stoken 自扫码 → 旧扫码会话兜底。
  // 云星铁不做：每版本一次性补满 10 小时（600 分钟），日常读钱包看不到增量。
  const CLOUD_GAMES = [['genshin', 'gs'], ['zzz', 'zzz']]
  const wanted = CLOUD_GAMES.filter(([key, ckGame]) => config.cloud?.[key] === true && owner.getMysUser(ckGame)?.ck)
  if (wanted.length) {
    const mys = GAMES.map(game => owner.getMysUser(game)).find(item => item?.ltuid)
    const stuid = mys?.ltuid ? String(mys.ltuid) : ''
    // 自动凭据只要 v2 stoken + mid：两者齐了才走自扫码，否则回落到手工扫码会话
    const stokens = stuid ? await stokenStore.getUserStoken(result.qq) : {}
    // 只按 stuid 匹配：uid 是游戏 UID，与 ltuid 撞号时会误用别人的 stoken
    const entry = Object.values(stokens || {}).find(item => String(item?.stuid || '') === stuid)
    const auto = entry?.stoken && String(entry.stoken).startsWith('v2_') && entry.mid
      ? { stuid, stoken: String(entry.stoken), mid: String(entry.mid) }
      : null
    const session = stuid ? getCloudCookie(result.qq, stuid) : ''
    const cloud = {}
    for (let i = 0; i < wanted.length; i++) {
      const [key] = wanted[i]
      const gameName = resolveCloudGame(key).name
      if (i > 0) await pause()
      if (!stuid || (!auto && !session)) {
        cloud[key] = { status: 'skipped', reason: 'no-token', message: '未授权云游戏' }
        continue
      }
      const ret = await signCloudGame({
        gameKey: key,
        ck: session,
        auto,
        cachedToken: getCloudToken(result.qq, stuid, key),
        pace
      })
      // 换出来的信封存下来：下一次签到直接复用，不重复打 5 个请求
      if (ret.token) saveCloudToken(result.qq, stuid, key, ret.token)
      logger?.info('[Axiu-Plugin][签到] ' + gameName + ' 凭据=' + (ret.credential || '-') + ' status=' + ret.status +
        ' stuid=' + stuid + ' free_time=' + (ret.freeMinutes ?? '-'))
      if (ret.status === 'ckExpired') {
        removeCloudToken(result.qq, stuid, key)
        cloud[key] = { status: 'failed', message: gameName + '授权已过期', retcode: ret.retcode ?? null }
      } else {
        cloud[key] = {
          status: ret.status === 'signed' ? 'ok' : (ret.status === 'none' ? 'already' : 'failed'),
          message: ret.message,
          retcode: ret.retcode ?? null,
          freeMinutes: ret.freeMinutes ?? null,
          gainMinutes: ret.gainMinutes ?? null
        }
      }
    }
    result.cloud = Object.keys(cloud).length ? cloud : null
  }

  return result
}

/**
 * 签全部有 CK 的用户
 *
 * 先按用户表筛出「有 CK 的人」再开签：① 开始通知要报人数，② 避免把无 CK 用户也算进流程。
 * 筛人阶段只读一遍用户（后续复用同一 NoteUser 实例，不重复建）。
 *
 * `scope`（群成员 ∪ 好友）在建模实例之前判：范围外的人不建实例、不发请求、不进分母。
 * 传 null 表示范围不可信，一律放行。
 *
 * **读库失败要抛出去**：空用户表是正常结果（真的没人有 CK），读库失败不是。
 * 两者混在一起会让批量层以为「今天没人要签」并写下完成标记，当天再也补不跑
 * （启动补跑只认这个标记）。
 *
 * @param {{config?: object, delayMs?: number, onUser?: Function, onStart?: Function,
 *          skipQq?: Set<string>, onUserStart?: Function, scope?: object}} p
 *   onStart     - 拿到参与人数后、开始签之前调用（发「开始今日签到（N 个账号）」）
 *   skipQq      - 已完成的人（断点续跑时跳过）
 *   onUserStart - 每个人开始前调用（记断点游标）
 *   scope       - 签到范围（scope.js 的返回值），null 表示不过滤
 * @throws {Error} 用户表读不出来（数据库异常，不是「空表」）
 * @returns {Promise<object[]>}
 */
export async function signAllUsers ({ config = {}, delayMs = 1500, onUser = null, onStart = null, skipQq = null, onUserStart = null, scope = null } = {}) {
  const list = []
  let rows = []
  try {
    const { UserDB } = await import('../../model/db/index.js')
    rows = await UserDB.findAll({ where: { type: 'qq' } })
  } catch (err) {
    // 不在这里吞掉：调用方要能区分「读失败」与「读到 0 人」，否则当天完成标记会误写
    throw new Error('读取用户表失败: ' + (err?.message ?? err))
  }

  const queue = []
  let outOfScope = 0
  for (const row of rows) {
    const qq = String(row.id)
    if (skipQq?.has(qq)) continue
    // 范围判定放在建实例之前：不在群也不是好友的人连用户行都不用读
    if (!inScope(scope, qq)) {
      outOfScope++
      continue
    }
    const user = await NoteUser.create(qq)
    if (!hasAnyCk(user)) continue
    queue.push({ qq, user })
  }
  if (outOfScope) logger?.mark(`${LOG_PREFIX}[签到][范围] 不在范围内跳过 ${outOfScope} 人`)
  if (onStart) await onStart(queue.length)

  for (const { qq, user } of queue) {
    if (onUserStart) await onUserStart(qq)
    const result = await signUser({ qq, user, config })
    if (result.skipped) continue
    list.push(result)
    if (onUser) await onUser(result)
    if (delayMs > 0) await sleep(delayMs)
  }
  return list
}

export { GAME_INFO }