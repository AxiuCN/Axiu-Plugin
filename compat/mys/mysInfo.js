/**
 * compat：genshin `model/mys/mysInfo.js`
 *
 * 只实现契约里的 P0 形状：`getUid` / `getSelfUid` / `init` / `get` / `checkUidBing`。
 * 与 genshin 的差别（已记录在 docs/compat.md）：
 * - **不回复任何提示**（Axiu 的取 UID 是静默的，回执由调用方决定）
 * - **没有公共 CK 池**：只用 UID 本人账号的 CK；取不到就返回 false
 * - **不触发过码**：`get()` 直接走 `MysApi.getData`，不经过 `checkCode`（P2）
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
    const user = await NoteUser.create(e)
    const game = MysInfo.gameOf(e)
    if (!user.hasCk) return false

    const uid = e?.mysSelfUid ? String(e.uid || '') : ''
    if (uid && user.getUidData(uid, game)?.type === 'ck') return uid
    return user.getUid(game) || false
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

    if (api && typeof api === 'object') {
      return await Promise.all(Object.keys(api).map(key => mysApi.getData(key, api[key])))
    }
    return await mysApi.getData(api, data)
  }

  /**
   * 按 UID 找本人绑定的 CK 账号
   * @returns {Promise<MysUser|false>} 只有带 ck 才返回
   */
  static async checkUidBing (uid, game = 'gs') {
    return await findCkUser(uid, game)
  }

  /* ==================== P1：初始化入口（无公共 CK 池，均为空操作） ==================== */

  /** 清理过期的当日缓存（genshin 会顺带重建查询池，这里只做缓存清理） */
  static async initCache () {
    const { default: DailyCache } = await import('./DailyCache.js')
    await DailyCache.clearOutdatedData().catch(() => {})
  }

  /** 公共 CK 池：Axiu 不维护公共 CK，空操作 */
  static async initPubCk () {
    return 0
  }

  /** 用户 CK 池：Axiu 按 UID 实时查库，空操作 */
  static async initUserCk () {
    return 0
  }
}
