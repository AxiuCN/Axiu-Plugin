/**
 * compat：genshin `model/mys/mysInfo.js`
 *
 * 实现契约里的 P0 形状：`getUid` / `getSelfUid` / `init` / `get` / `checkUidBing`，
 * 以及 `checkCode`（**不能省**：miao 的 `models/MysApi.getData` 会把结果交给
 * `runtime.getMysInfo()` 返回的实例做 `checkCode`，B 层转发后就是本类；
 * 没有它 miao 遇验证码会静默跳过）。
 *
 * 与 genshin 的差别（已记录在 docs/compat.md）：
 * - **取 UID 静默**（回执由调用方决定）
 * - **没有公共 CK 池**：只用 UID 本人账号的 CK；取不到就返回 false
 * - **CK 失效不删 CK**：Axiu 的 `MysApi.getData` 内部已有 ckRefresh 自动换票重试，
 *   这里只提示；genshin 会 `delCk()`，照搬会把可自愈的账号删掉
 */
import NoteUser from './NoteUser.js'
import MysUser from './MysUser.js'
import MysApi from './mysApi.js'
import { getUid as resolveUid, checkUidBing as findCkUser } from '../../model/mys/userAuth.js'

/** 需要「本人 CK」的接口（与 genshin 的 auth 表一致） */
const AUTH_APIS = [
  'dailyNote', 'bbs_sign_info', 'bbs_sign_home', 'bbs_sign', 'ys_ledger', 'compute',
  'avatarSkill', 'detail', 'blueprint', 'UserGame', 'deckList', 'avatar_cardList',
  'action_cardList', 'avatarInfo', 'role_combat', 'hard_challenge',
  'hard_challenge_popularity', 'characterDetail'
]

export default class MysInfo {
  /** 提示文案（第三方可能直接引用） */
  static tips = '请发送 #扫码登录'

  constructor (e) {
    this.e = e
    this.userId = String(e?.user_id ?? '')
    /** 当前查询 UID */
    this.uid = ''
    /** 当前 CK 信息（形状对齐 genshin） */
    this.ckInfo = { ck: '', uid: '', qq: '', ltuid: '', type: '' }
    /** CK 对应的 MysUser */
    this.ckUser = null
    this.auth = AUTH_APIS
  }

  /** 游戏标识 */
  static gameOf (e) {
    return e?.game || (e?.isSr ? 'sr' : 'gs')
  }

  /** 该接口是否要求本人 CK */
  checkAuth (api) {
    return this.auth.includes(api)
  }

  /**
   * 当前用户/消息的 UID（静默，取不到返回 false）
   * @param {object} e 事件
   * @param {boolean} [matchMsgUid] 是否允许从消息正文取 UID
   * @returns {Promise<string|false>}
   */
  static async getUid (e, matchMsgUid = true) {
    return await resolveUid(e, matchMsgUid)
  }

  /**
   * 本人 CK 绑定的 UID
   * @returns {Promise<string|false>}
   */
  static async getSelfUid (e) {
    const { msg = '', at = '' } = e || {}
    // 没有消息文本的是后台调用（定时 / 内部预取）：不猜 UID，与 genshin 原版一致
    if (!msg) return false

    const user = await NoteUser.create(e)
    // @ 别人时用**目标账号**的 CK：米游社 detail 系列只认 UID 本人的 CK，
    // 用发送者的账号会把别人的角色数据写进目标 player（#mys更新面板 @某人 实测）
    const selfUser = at ? await NoteUser.create(String(at)) : user
    const game = MysInfo.gameOf(e)
    if (!selfUser.hasCk) return false

    const uid = e?.mysSelfUid ? String(e.uid || '') : ''
    if (uid && selfUser.getUidData(uid, game)?.type === 'ck') return uid
    return selfUser.getUid(game) || false
  }

  /**
   * 初始化：拿 UID + CK
   * @returns {Promise<MysInfo|false>}
   */
  static async init (e, api) {
    const mysInfo = new MysInfo(e)
    const onlySelfCk = mysInfo.checkAuth(api)
    mysInfo.uid = onlySelfCk ? await MysInfo.getSelfUid(e) : await MysInfo.getUid(e)
    if (!mysInfo.uid) {
      e.noTips = true
      return false
    }

    const game = MysInfo.gameOf(e)
    const ckUser = await MysUser.getByQueryUid(mysInfo.uid, game, onlySelfCk)
    if (!ckUser?.ck) return false

    mysInfo.ckUser = ckUser
    mysInfo.ckInfo = { ...ckUser.getCkInfo(game), qq: String(e.user_id ?? ''), type: 'ck' }
    e.uid = mysInfo.uid
    mysInfo.e.uid = mysInfo.uid
    return mysInfo
  }

  /**
   * 请求米游社接口
   * @param {object} e 事件
   * @param {string|object} api 接口名；传对象表示批量请求
   * @param {object} [data] 请求参数
   * @param {object} [option] 传给 MysApi 的选项（如 log / device / ctx）
   * @returns {Promise<object|object[]|false>}
   */
  static async get (e, api, data = {}, option = {}) {
    const mysInfo = await MysInfo.init(e, api)
    if (!mysInfo?.ckInfo?.ck) return false

    const game = MysInfo.gameOf(e)
    const mysApi = new MysApi(mysInfo.uid, mysInfo.ckInfo.ck, { game, log: false, ...option })

    // 与 genshin 一致：结果统一过一遍 checkCode（验证码、错误提示、来源记录）
    if (api && typeof api === 'object') {
      const keys = Object.keys(api)
      const results = await Promise.all(keys.map(key => mysApi.getData(key, api[key])))
      const checked = []
      for (let i = 0; i < keys.length; i++) {
        checked.push(await mysInfo.checkCode(results[i], keys[i], mysApi, api[keys[i]]))
      }
      return checked
    }
    const res = await mysApi.getData(api, data)
    return await mysInfo.checkCode(res, api, mysApi, data)
  }

  /**
   * 按 UID 找本人绑定的 CK 账号
   * @returns {Promise<MysUser|false>} 只有带 ck 才返回
   */
  static async checkUidBing (uid, game = 'gs') {
    return await findCkUser(uid, game)
  }

  /**
   * 接口返回码处理：错误提示 + 验证码过码 + 查询来源记录
   *
   * 形状与 genshin `MysInfo.checkCode` 一致（miao 直接调用它）：
   * `checkCode(res, type, mysApi, data, isTask)`
   * @param {object|false} res 接口返回
   * @param {string} type 接口名
   * @param {object} [mysApi] 发起请求的 MysApi 实例（过码时传给 handler）
   * @param {object} [data] 请求参数
   * @param {boolean} [isTask] 后台任务：不回复用户
   * @returns {Promise<object|false>}
   */
  async checkCode (res, type, mysApi = {}, data = {}, isTask = false) {
    if (!res) return false
    res.retcode = Number(res.retcode)

    // 米游社签到：-5003 视为成功（与 genshin 一致）
    if (type === 'bbs_sign' && res.retcode === -5003) res.retcode = 0

    const reply = msg => {
      if (!isTask) this.e?.reply?.(msg)
    }
    const uidText = `UID:${this.uid}`

    switch (res.retcode) {
      case 0:
        break
      case -1:
      case -100:
      case 1001:
      case 10001:
      case 10103:
        if (/(登录|login)/i.test(res.message || '')) {
          logger?.info(`[Axiu-Plugin][compat] CK 失效 uid=${this.uid} qq=${this.userId}`)
          reply(`${uidText}，米游社 Cookie 已失效，请「#扫码登录」`)
        } else {
          reply(`${uidText}，米游社接口报错：${res.message || '未知错误'}`)
        }
        break
      case 1008:
        reply(`${uidText}，请先去米游社绑定角色`)
        break
      case 10101:
        reply(`${uidText}，查询已达今日上限，请明天再试`)
        break
      case 10102:
        reply(res.message === 'Data is not public for the user'
          ? `${uidText}，米游社数据未公开`
          : `${uidText}，请先去米游社绑定角色`)
        break
      case -1002:
        // 伙伴不存在：详情接口按成功继续（与 genshin 一致）
        if (res.api === 'detail') res.retcode = 0
        break
      case 5003:
      case 10041:
        reply(`${uidText}，米游社账号异常，暂时无法查询`)
        break
      case 1034:
      case 10035: {
        const handler = this.e?.runtime?.handler
        if (handler?.has?.('mys.req.err')) {
          logger?.info(`[Axiu-Plugin][compat] 遇到验证码，交给 mys.req.err uid=${this.uid}`)
          res = (await handler.call('mys.req.err', this.e, {
            mysApi, type, res, data, mysInfo: this
          })) || res
        }
        if (!res || [1034, 10035].includes(Number(res?.retcode))) {
          logger?.warn(`[Axiu-Plugin][compat] 验证码未通过 uid=${this.uid} type=${type}`)
          reply(`${uidText}，米游社查询遇到验证码，请稍后再试`)
        }
        break
      }
      case 10307:
        reply(`${uidText}，米游社数据维护中，暂时无法查询`)
        break
      default:
        reply(`${uidText}，米游社接口报错：${res.message || 'error'}`)
        break
    }

    if (Number(res?.retcode) !== 0) {
      logger?.warn(`[Axiu-Plugin][compat] 接口报错 ${type} uid=${this.uid} retcode=${res?.retcode}`)
    }

    // 详情接口：data.list → data.avatars
    if (type === 'character' && res?.data?.list) res.data.avatars = res.data.list

    // 记录查询来源（与 genshin 一致；公共 CK 场景 ckUser 可能为 null）
    if (!isTask && this.ckUser?.addQueryUid) {
      try {
        await this.ckUser.addQueryUid(this.uid)
      } catch (err) {
        logger?.warn(`[Axiu-Plugin][compat] 记录查询来源失败：${err?.message ?? err}`)
      }
    }
    return res
  }

  /* ==================== P1/P2：初始化入口与公共 CK ==================== */

  /**
   * 清理过期的当日缓存
   * 注意：genshin 的 initCache 还会重建公共/用户 CK 池；compat 不维护内存池（按 UID 实时查库），
   * 且框架启动时会调用这里，所以只做轻量缓存清理，避免启动期发起大量网络请求
   */
  static async initCache () {
    const { default: DailyCache } = await import('./DailyCache.js')
    await DailyCache.clearOutdatedData().catch(() => {})
  }

  /**
   * 公共 CK：按 `mys.pubCk` 配置逐个建账号并刷新查询缓存（最多 20 个，与 genshin 一致）
   * 没配置公共 CK 时直接返回 0
   * @returns {Promise<number>} 成功加载的账号数
   */
  static async initPubCk () {
    const { default: gsCfg } = await import('../gsCfg.js')
    const pubCks = gsCfg.getConfig('mys', 'pubCk') || []
    const list = Array.isArray(pubCks) ? pubCks : Object.keys(pubCks)
    let count = 0
    for (const ltuid of list) {
      const mys = await MysUser.create(ltuid)
      if (!mys) continue
      const ok = await mys.initCache().catch(() => false)
      if (ok) count++
      if (count >= 20) break
    }
    logger?.info(`[Axiu-Plugin][compat] 加载公共 CK：${count} 个`)
    return count
  }

  /**
   * 用户 CK：逐账号刷新查询缓存（Axiu 不维护内存查询池，这里只热缓存）
   * @returns {Promise<number>} 成功刷新的账号数
   */
  static async initUserCk () {
    let count = 0
    await MysUser.forEach(async mys => {
      const ok = await mys.initCache().catch(() => false)
      if (ok) count++
    })
    logger?.info(`[Axiu-Plugin][compat] 加载用户 CK：${count} 个`)
    return count
  }

  /**
   * UID → CK 信息（与 genshin 同形：`{ [uid]: { ck, uid, qq, ltuid } }`）
   * @returns {Promise<object>}
   */
  static async getBingCkUid () {
    const { default: gsCfg } = await import('../gsCfg.js')
    const res = await gsCfg.getBingCk('gs')
    return { ...(res?.ck || {}) }
  }
}
