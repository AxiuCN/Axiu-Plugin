/**
 * 米游社账号类（主键 ltuid）— 对齐 genshin model/mys/MysUser.js 的公开形状
 *
 * 一个 ltuid 对应一个有效 CK；账号下可有多个游戏 UID。
 * 查询池（哪条 CK 查过哪个 UID）落在当日的 Redis 缓存里，跨插件共用同一套键。
 *
 * 未搬：`checkCkStatus` / `getStatData` / `getUserFullInfo` —— 依赖取值接口与统计口径，
 * 等 compat 层补齐 apiTool 后再按需接入。
 */
import lodash from 'lodash'
import fetch from 'node-fetch'
import DailyCache from './DailyCache.js'
import BaseModel, { invalidateGenshin } from './BaseModel.js'
import NoteUser, { isCanonicalLtuid } from './NoteUser.js'
import MysUtil from './MysUtil.js'
import { pickUid } from '../../components/mysFields.js'
import { GAME_BIZ, gameKeyOfBiz, isValidGameUid, usesRegionCache } from '../../components/games.js'
import { saveGameRegion } from './gameRegion.js'
import { MysUserDB, sequelize } from '../db/index.js'

const tables = {
  // ltuid-uid 查询表：Key-List（key:ltuid，item:uid）
  detail: 'query-detail',
  // ltuid-uid 关系表：一个 uid 只属于一个 ltuid
  uid: 'ltuid-uid',
  // ltuid-ck 关系表
  ck: 'ltuid-ck',
  // ltuid-qq 关系表：一个 ltuid 可被多个 qq 绑定
  qq: 'ltuid-qq',
  // 解绑后待恢复的 uid 查询记录
  del: 'del-detail'
}

export default class MysUser extends BaseModel {
  constructor (ltuid, { cache = true } = {}) {
    super()
    if (!ltuid) return false
    if (!cache) {
      this.ltuid = ltuid
      return
    }
    // 检查实例缓存
    const self = this._getThis('mys', ltuid)
    if (!self) {
      this.ltuid = ltuid
      return this._cacheThis()
    }
    return self
  }

  /** 默认 UID（原神首个） */
  get uid () {
    return this.uids?.gs?.[0] || ''
  }

  /**
   * 创建实例（可传 ltuid / cookie / 含 ck 的对象）
   * @param {string|number|object} ltuid 米游社通行证ID或 cookie
   * @param {boolean|object} db 复用已读出的数据库行
   * @returns {Promise<MysUser|false>}
   */
  static async create (ltuid, db = false) {
    ltuid = MysUtil.getLtuid(ltuid)
    if (!ltuid) return false
    const mys = new MysUser(ltuid)
    await mys.initDB(db)
    return mys
  }

  /**
   * 遍历全部账号
   * @param {(mys: MysUser) => Promise<void>|void} fn
   * @returns {Promise<void>}
   */
  static async forEach (fn) {
    const dbs = await MysUserDB.findAll()
    for (const db of dbs) {
      await fn(await MysUser.create(db.ltuid, db))
    }
  }

  /**
   * 按 UID 取可用的查询账号
   * @param {string} uid 游戏 UID
   * @param {string} game 游戏标识
   * @param {boolean} onlySelfCk 仅使用 UID 本人绑定的 CK
   * @returns {Promise<MysUser|false>}
   */
  static async getByQueryUid (uid, game = 'gs', onlySelfCk = false) {
    const servCache = DailyCache.create(uid, game)

    const create = async ltuid => {
      if (!ltuid) return false
      const ckUser = await MysUser.create(ltuid)
      if (!ckUser?.ck) {
        await servCache.zDel(tables.detail, ltuid, true).catch(() => {})
        return false
      }
      // 只取自身 CK 时，校验 UID 是否属于该账号
      if (onlySelfCk && !ckUser.ownUid(uid, game)) return false
      return ckUser
    }

    // 1. 该 UID 之前由哪条 CK 查询过
    let ret = await create(await servCache.zKey(tables.detail, uid))
    if (ret) return ret

    // 2. 只取自身 CK → 不走分配；池子为空时按账号表兜底
    if (onlySelfCk) return await MysUser.findCkByDb(uid, game, create)

    // 3. 按次数升序分配。跳过已解绑但还没从 Redis 清干净的账号。
    for (const key of await servCache.zAvailableKeys(tables.detail)) {
      ret = await create(key)
      if (ret) return ret
    }

    return false
  }

  /**
   * 当日查询池未命中时，按账号表找「UID 本人」的 CK
   *
   * 查询池是按日过期的 Redis 键（`Yz:cache:<game>:<serv>-MM-DD:query-detail`），
   * 只有扫码登录 / 刷新 CK 时才会由 `initCache()` 写入。跨日、重启、缓存被清之后
   * 池子是空的，只信池子会把「账号明明还在」误判成「没有 CK」（2026-12-09 实测：
   * 跨日后 #体力 / #探索 / #原石 全部回「未获取到数据」）。
   *
   * 这里按账号表兜底，命中后顺手回填池子，后续查询仍走快路径；不联网。
   * @param {string} uid 游戏 UID
   * @param {string} game 游戏标识
   * @param {(ltuid: string|number) => Promise<MysUser|false>} create 实例化并校验归属
   * @returns {Promise<MysUser|false>}
   */
  static async findCkByDb (uid, game = 'gs', create) {
    let dbs = []
    try {
      dbs = await MysUserDB.findAll()
    } catch (err) {
      logger?.warn(`[Axiu-Plugin][MysUser] 兜底查账号失败 uid=${uid}：${err?.message ?? err}`)
      return false
    }

    const own = dbs.find(db => db?.ck && (db.uids?.[game] || []).includes(String(uid)))
    if (!own) return false

    const ckUser = await create(own.ltuid)
    if (!ckUser) return false
    await ckUser.initCache().catch(() => {})
    return ckUser
  }

  /**
   * 遍历所有区服 × 游戏的当日缓存
   * @param {(servCache: DailyCache, serv: string, game: string) => Promise<void>|void} fn
   * @returns {Promise<void>}
   */
  static async eachServ (fn) {
    await MysUtil.eachServ(async serv => {
      await MysUtil.eachGameAsync(async game => {
        await fn(DailyCache.create(serv, game), serv, game)
      })
    })
  }

  /** 清空当日查询池记录 */
  static async clearCache () {
    await MysUser.eachServ(async servCache => {
      await servCache.empty(tables.detail)
    })
    const cache = DailyCache.create()
    await cache.empty(tables.uid)
    await cache.empty(tables.ck)
    await cache.empty(tables.qq)
  }

  /**
   * 删除失效账号（计数被标记为 99 的 CK）
   * @returns {Promise<number>} 删除的账号数
   */
  static async delDisable () {
    let count = 0
    await MysUser.eachServ(async servCache => {
      const cks = await servCache.zGetDisableKey(tables.detail)
      for (const ck of cks) {
        const ckUser = await MysUser.create(ck)
        if (ckUser?.ck) {
          await ckUser.delWithUser()
          count++
        } else {
          await servCache.zDel(tables.detail, ck, true)
        }
      }
    })
    return count
  }

  /**
   * CK 绑定信息（旧接口，保留给外部插件）
   * @param {string} game 游戏标识
   * @returns {{ck: string, uid: string, qq: string, ltuid: string}}
   */
  getCkInfo (game = 'gs') {
    return {
      ck: this.ck,
      uid: this.getUid(game),
      qq: '',
      ltuid: this.ltuid
    }
  }

  getUidData (uid, game = 'gs') {
    game = this.gameKey(game)
    if (!this.hasUid(uid, game)) return false
    return {
      uid,
      type: 'ck',
      ltuid: this.ltuid,
      game
    }
  }

  hasUid (uid, game = 'gs') {
    game = this.gameKey(game)
    return this.uids[game].includes(uid + '')
  }

  getUid (game = 'gs') {
    return this.getUids(game)[0]
  }

  getUids (game = 'gs') {
    return this.uids[this.gameKey(game)] || []
  }

  /** 各游戏 UID 的展示文本 */
  getUidInfo () {
    const ret = []
    MysUtil.eachGame((game, gameDs) => {
      const uids = this.getUids(game)
      if (uids && uids.length > 0) ret.push(`【${gameDs.name}】:${uids.join(', ')}`)
    })
    return ret.join('\n')
  }

  // ==================== 网络 ====================

  /**
   * 刷新账号的 UID 列表（一个 CK 可能绑定多个角色）
   * @returns {Promise<{status: number, msg: string}>}
   */
  async reqMysUid ({ save = true } = {}) {
    const err = (msg = 'error', status = 1) => ({ status, msg })

    let res = null
    let msg = 'error'
    for (const serv of ['mys', 'hoyolab']) {
      const roleRes = await this.getGameRole(serv)
      if (roleRes?.retcode === 0) {
        res = roleRes
        if (serv === 'hoyolab') this.type = 'hoyolab'
        break
      }
      if (!roleRes) msg = '角色列表请求失败（网络异常）'
      else if (roleRes.retcode * 1 === -100) msg = '该ck已失效，请重新登录获取'
      else msg = roleRes.message || 'error'
    }

    if (!res) return err(msg)
    // biz 白名单来自游戏注册表：老游戏认国服/国际服，新游戏只收国服
    const playerList = (res?.data?.list || []).filter(v => GAME_BIZ[v.game_biz])
    if (playerList.length <= 0) return err('该账号尚未绑定支持的游戏角色')

    const missing = []
    for (const val of playerList) {
      const game = this.getGameKey(val.game_biz)
      // 接口的 uid 字段换过名、也会给空串：统一走 pickUid（按游戏的 UID 规则），取不到就记下来，别静默丢账号
      const uid = pickUid(val, game)
      if (!uid) {
        missing.push(val.game_biz || 'unknown')
        continue
      }
      this.addUid(uid, game)
      // 新游戏签到要用 role.region，拿到角色列表时顺手缓存
      if (val.region && usesRegionCache(game)) await saveGameRegion(game, uid, val.region)
    }
    if (missing.length) {
      logger?.warn(`[Axiu-Plugin][账号] 角色列表缺 uid，已跳过 game_biz=${missing.join(',')}`)
    }
    // 旧账号可能已经有 UID，判断本次凭据时只能看这次实际取到的角色。
    if (missing.length === playerList.length) return err('本次未取得有效角色 UID，请稍后重试')
    if (save) await this.save()
    return { status: 0, msg: '' }
  }

  /**
   * game_biz → 游戏标识
   * @param {string} gameBiz
   * @returns {string}
   */
  getGameKey (gameBiz) {
    return gameKeyOfBiz(gameBiz) || 'gs'
  }

  /**
   * 查询账号绑定的游戏角色
   * @param {'mys'|'hoyolab'} serv 区服
   * @returns {Promise<object|false>}
   */
  async getGameRole (serv = 'mys') {
    const url = {
      mys: 'https://api-takumi.mihoyo.com/binding/api/getUserGameRolesByCookie',
      hoyolab: 'https://sg-public-api.hoyolab.com/binding/api/getUserGameRolesByCookie'
    }
    // 宿主 fetch 为 undici：timeout 选项会被忽略，统一用 AbortSignal
    let res = await fetch(url[serv], {
      method: 'get',
      headers: { Cookie: this.ck },
      signal: AbortSignal.timeout(10000)
    })
    if (!res.ok) return false
    res = await res.json()
    return res
  }

  // ==================== 持久化 ====================

  /**
   * 取账号的当日缓存
   * @param {string} game 游戏标识
   * @returns {DailyCache}
   */
  getCache (game = 'gs') {
    if (!this._cache) this._cache = {}
    if (game !== 'config') game = this.gameKey(game)
    if (!this._cache[game]) this._cache[game] = DailyCache.create(this.type, game)
    return this._cache[game]
  }

  /**
   * 读库并初始化实例（无缓存时）
   * @param {boolean|object} db 复用已读出的数据库行
   * @returns {Promise<void>}
   */
  async initDB (db = false) {
    if (this.db && !db) return
    db = db && db !== true ? db : await MysUserDB.find(this.ltuid, true)
    this.db = db
    this.setCkData(db)
  }

  /**
   * 设置账号数据（只落账号级字段，不涉及 QQ 归属）
   * @param {object} data 含 ck / type / device / uids 的对象
   */
  setCkData (data = {}) {
    this.ck = data.ck || this.ck || ''
    this.type = data.type || this.type || 'mys'
    this.device = data.device || this.device || MysUtil.getDeviceGuid()
    this.uids = this.uids || {}
    MysUtil.eachGame(game => {
      this.uids[game] = data?.uids?.[game] || this.uids[game] || []
    })
  }

  async save () {
    await this.db.saveDB(this)
    invalidateGenshin('mys', this.ltuid)
  }

  /**
   * 为账号添加 UID（不涉及 QQ 归属）
   * @param {string|number|string[]|number[]} uid UID 或 UID 数组
   * @param {string} game 游戏标识
   * @returns {boolean}
   */
  addUid (uid, game = 'gs') {
    if (lodash.isArray(uid)) {
      for (const u of uid) this.addUid(u, game)
      return true
    }
    uid = '' + uid
    const gameKey = this.gameKey(game)
    // 按游戏校验 UID 形态：崩二 6~8 位、未定 8~9 位，不能统一按 8~10 位卡
    if (isValidGameUid(uid, gameKey)) {
      const uids = this.uids[gameKey]
      if (!uids.includes(uid)) uids.push(uid)
    }
    return true
  }

  hasGame (game = 'gs') {
    return this.uids[this.gameKey(game)]?.length > 0
  }

  /** 把账号加入当日查询池 */
  async initCache () {
    if (!this.ltuid || !this.ck) return
    await MysUtil.eachGameAsync(async game => {
      const uids = this.uids[game]
      await this.addQueryUid(uids, game)
      const cache = this.getCache(game)
      const searched = await cache.get(`${tables.del}-${this.ltuid}`, true)
      // 只补回「当前查询记录里没有」的历史 UID
      if (searched && searched.length > 0) {
        for (const searchedUid of searched) {
          if (!(await this.getQueryLtuid(searchedUid, game))) {
            await this.addQueryUid(searchedUid, game)
          }
        }
      }
    })
    return true
  }

  /**
   * 标记账号失效（移出查询池，保留记录）
   * @param {string} game 游戏标识
   */
  async disable (game = 'gs') {
    const cache = this.getCache(game)
    await cache.zDel(tables.detail, this.ltuid)
    logger?.mark(`[Axiu-Plugin][MysUser] 标记无效ck game:${game} ltuid:${this.ltuid}`)
  }

  /** 备份按账号隔离，旧的游戏级备份无法确认归属，不能拿给下一位绑定者。 */
  async backupQueries () {
    await MysUtil.eachGameAsync(async game => {
      const uids = await this.getQueryUids(game)
      await this.getCache(game).set(`${tables.del}-${this.ltuid}`, uids)
    })
  }

  clearCredentials () {
    this.db = null
    this.ck = ''
    this.uids = {}
    this.setCkData()
  }

  /** 数据库已提交，清理失败的 Redis 映射会在查询时按空 CK 剔除。 */
  async finishDelete () {
    this._delCache()
    this.clearCredentials()
    invalidateGenshin('mys', this.ltuid)
    await MysUtil.eachGameAsync(async game => {
      await this.getCache(game).zDel(tables.detail, this.ltuid, true)
        .catch(() => logger?.warn(`[Axiu-Plugin][MysUser] 账号已删除，${game} 查询池待清理`))
    })
  }

  /** 解绑后重建账号行会生成新 device，即使沿用同一份 CK。旧行可能尚未存过 device。 */
  bindingSnapshot () {
    if (!this.db || this.db.isNewRecord || !this.ck || this.ck !== this.db.ck) return null
    return { ltuid: this.ltuid, ck: this.ck, device: this.db.device ?? null }
  }

  matchesBinding (expected) {
    const current = this.bindingSnapshot()
    return !!current && !!expected && String(current.ltuid) === String(expected.ltuid) &&
      current.ck === expected.ck && current.device === expected.device
  }

  /** 旧接口也按数据库归属解绑，只有无归属账号才单独删除。 */
  async del () {
    const stale = '账号归属或凭据已变更，请核对绑定后重试'
    const where = this.bindingSnapshot()
    if (!where || !isCanonicalLtuid(this.ltuid)) throw new Error(stale)
    const owner = await sequelize.transaction(async transaction => {
      if (!await MysUserDB.findOne({ where, transaction })) throw new Error(stale)
      const owners = await NoteUser.findOwnersByLtuid(this.ltuid, transaction)
      if (owners.length > 1) throw new Error('账号归属不唯一，请核对绑定后重试')
      if (owners.length) return owners[0]
      await this.backupQueries()
      if (await MysUserDB.destroy({ where, transaction }) !== 1) throw new Error(stale)
    })
    if (owner) {
      const user = await NoteUser.create(owner, true)
      if (!user.mysUsers[this.ltuid]?.matchesBinding(where)) throw new Error(stale)
      await user.delMysUser(this.ltuid)
      if (this.ck) this.clearCredentials()
      return
    }
    await this.finishDelete()
  }

  async delWithUser () {
    return this.del()
  }

  /**
   * 记录「该账号查询过该 UID」
   * @param {string|string[]} uid UID 或 UID 数组
   * @param {string} game 游戏标识
   */
  async addQueryUid (uid, game = 'gs') {
    if (lodash.isArray(uid)) {
      for (const u of uid) await this.addQueryUid(u, game)
      return
    }
    if (uid) await this.getCache(game).zAdd(tables.detail, this.ltuid, uid)
  }

  async getQueryUids (game = 'gs') {
    return await this.getCache(game).zList(tables.detail, this.ltuid)
  }

  async getQueryLtuid (uid, game = 'gs') {
    return await this.getCache(game).zKey(tables.detail, uid)
  }

  /**
   * UID 是否属于当前账号
   * @param {string} uid 游戏 UID
   * @param {string} game 游戏标识
   * @returns {boolean}
   */
  ownUid (uid, game = 'gs') {
    if (!uid) return false
    return this.uids[this.gameKey(game)].includes(uid + '')
  }
}
