/**
 * Bot 用户类（主键 QQ）— 对齐 genshin model/mys/NoteUser.js 的公开形状
 *
 * 一个 QQ 可绑定多个米游社账号（MysUser），并可注册未绑定 CK 的 UID。
 * 与上游的差别：`addMysUser()` 带归属校验（一个 CK 只能对应一个 QQ），
 * 已归属他人时只告警跳过，不覆盖、不静默转移。
 */
import lodash from 'lodash'
import { Op } from 'sequelize'
import BaseModel, { invalidateGenshin } from './BaseModel.js'
import MysUser from './MysUser.js'
import MysUtil from './MysUtil.js'
import { MysUserDB, UserDB, sequelize } from '../db/index.js'
import { extraGames } from '../db/UserDB.js'

const conflict = '账号归属不明确或记录不完整，请核对绑定后重试'
// MysUsers 使用整数主键，Users.ltuids 则是文本，不能让不同写法指向同一份凭据。
export const isCanonicalLtuid = id => /^[1-9]\d{3,9}$/.test(id)
const ownerKey = id => String(id).trim().replace(/^0+(?=\d)/, '')

export default class NoteUser extends BaseModel {
  constructor (qq, { cache = true } = {}) {
    super()
    if (!cache) {
      this.qq = qq
      return
    }
    // 检查实例缓存
    const cacheObj = this._getThis('user', qq)
    if (cacheObj) return cacheObj
    this.qq = qq
    return this._cacheThis()
  }

  // ==================== 旧接口（调用即告警） ====================

  get uid () {
    console.warn('NoteUser.uid 默认返回原神UID，可更改为 user.getUid(game)')
    return this.getUid()
  }

  get ckUids () {
    console.warn('NoteUser.ckUids 默认返回原神UID，可更改为 user.getCkUidList(game)')
    return lodash.map(this.getCkUidList('gs'), ds => ds.uid)
  }

  get cks () {
    console.warn('NoteUser.cks 即将废弃')
    const cks = {}
    if (!this.hasCk) return cks
    for (const ltuid in this.mysUsers) {
      const mys = this.mysUsers[ltuid]
      if (mys && mys.ltuid && mys.uid) {
        cks[ltuid] = cks[ltuid] || {
          ckData: mys.getCkInfo(),
          ck: mys.ck,
          uids: mys.getUids()
        }
      }
    }
    return cks
  }

  /** 当前用户是否具备 CK */
  get hasCk () {
    return !lodash.isEmpty(this.mysUsers)
  }

  // ==================== 构造与持久化 ====================

  static async resolveQq (e) {
    const mainId = await redis.get(`Yz:NoteUser:mainId:${e.user_id}`)
    if (mainId) {
      e.mainUserId = mainId
      e.originalUserId = e.originalUserId || e.user_id
    }
    return mainId || e.originalUserId || e.user_id
  }

  /**
   * 创建 NoteUser 实例
   * @param {string|number|object} qq QQ 号或事件对象（传入事件时识别 e.user_id 并回写 e.user）
   * @param {boolean|object} db 复用已读出的数据库行
   * @returns {Promise<NoteUser>}
   */
  static async create (qq, db = false) {
    // 兼容处理传入 e
    if (qq && qq.user_id) {
      const e = qq
      const user = await NoteUser.create(await NoteUser.resolveQq(e))
      e.user = user
      return user
    }

    const user = new NoteUser(qq)
    await user.initDB(db)
    return user
  }

  /**
   * 遍历全部用户
   * @param {(user: NoteUser) => Promise<void>|void} fn
   * @returns {Promise<void>}
   */
  static async forEach (fn) {
    const dbs = await UserDB.findAll()
    for (const db of dbs) {
      await fn(await NoteUser.create(db.id, db))
    }
  }

  /**
   * 读库并初始化实例（无缓存时）
   * @param {boolean|object} db 复用已读出的数据库行
   * @returns {Promise<void>}
   */
  async initDB (db = false, transaction) {
    if (this.db && !db) return
    if (db && db !== true) {
      this.db = db
    } else {
      this.db = await UserDB.find(this.qq, 'qq', transaction)
    }
    await this.initMysUser()
    // saveDB 只会写回有 CK 的账号。绑定、解绑前必须确认旧关联仍有效，不能顺手清掉悬空记录。
    if (transaction && this.db.ltuids) {
      const ids = this.db.ltuids.split(',')
      if (!ids.every(isCanonicalLtuid)) throw new Error(conflict)
      const rows = await MysUserDB.findAll({ attributes: ['ltuid', 'ck'], where: { ltuid: ids }, transaction })
      if (rows.length !== ids.length || rows.some(row => !row.ck || row.ck !== this.mysUsers[row.ltuid]?.ck)) {
        throw new Error(conflict)
      }
    }
    this._games = await this.db.loadGames(transaction)
    this._map = false
    // 原版可能同时解绑了 CK。恢复偏好后，只保留仍有角色或手动登记的主 UID。
    for (const game of extraGames) {
      if (this._games[game]?.uid) this.reselectUid(game)
    }
    if (this.db.isNewRecord && !transaction) await this.save()
  }

  /** 按 ltuids 装载 MysUser 实例 */
  async initMysUser () {
    const ltuids = this.db?.ltuids || ''
    this.mysUsers = {}
    for (const ltuid of ltuids.split(',')) {
      const mys = await MysUser.create(ltuid)
      if (mys) this.mysUsers[ltuid] = mys
    }
  }

  async save (transaction) {
    await this.db.saveDB(this, transaction)
    if (!transaction) invalidateGenshin('user', this.qq)
  }

  // ==================== UID 查询 ====================

  /**
   * 取 UID 映射
   * @param {string} game 游戏标识
   * @param {'ck'|'all'} type ck=仅 CK 绑定；all=并入手动注册
   * @returns {{map: object, list: object[]}}
   */
  getUidMapList (game = 'gs', type = 'all') {
    if (this._map?.[game]?.[type]) return this._map[game][type]
    game = this.gameKey(game)
    const uidMap = {}
    const uidList = []
    lodash.forEach(this.mysUsers, mys => {
      if (!mys) return
      lodash.forEach(mys.uids[game] || [], uid => {
        uid = uid + ''
        if (uid && !uidMap[uid]) {
          uidMap[uid] = mys.getUidData(uid, game)
          uidList.push(uidMap[uid])
        }
      })
    })
    if (type === 'all') {
      const gameDs = this.getGameDs(game)
      lodash.forEach(gameDs.data, ds => {
        if (ds.uid && !uidMap[ds.uid]) {
          uidMap[ds.uid] = ds
          uidList.push(ds)
        }
      })
    }

    this._map = this._map || {}
    this._map[game] = this._map[game] || {}
    this._map[game][type] = { map: uidMap, list: uidList }
    return this._map[game][type]
  }

  /**
   * 取单个 UID 的绑定信息
   * @param {string} uid 游戏 UID，为空时取当前主 UID
   * @param {string} game 游戏标识
   * @returns {object|undefined} `{uid, type:'ck', ltuid, game}` 或 `{uid, type:'reg'}`
   */
  getUidData (uid = '', game = 'gs') {
    if (!uid) uid = this.getUid(game)
    return this.getUidMapList(game, 'all').map[uid]
  }

  hasUid (uid = '', game = '') {
    if (!uid) return this.getUidMapList(game, 'all').list?.length > 0
    return !!this.getUidData(uid, game)
  }

  /** 当前生效的 CK-UID（主 UID 优先，其次首个 CK 绑定 UID） */
  getCkUid (game = 'gs') {
    const uid = this.getUid(game)
    const { map, list } = this.getUidMapList(game, 'ck')
    return (map[uid] ? uid : list[0]?.uid) || ''
  }

  getCkUidList (game = 'gs') {
    return this.getUidMapList(game, 'ck').list
  }

  /** 当前主 UID（无绑定时返回空串） */
  getUid (game = 'gs') {
    game = this.gameKey(game)
    const ds = this.getGameDs(game)
    if (!ds.uid) this.setMainUid('', game)
    return ds.uid || ''
  }

  getUidList (game = 'gs') {
    return this.getUidMapList(game, 'all').list
  }

  /** 当前主 UID 对应的 MysUser（无 CK 时返回 false） */
  getMysUser (game = 'gs') {
    if (lodash.isEmpty(this.mysUsers)) return false
    const uid = this.getCkUid(game)
    if (!uid) return false
    const uidData = this.getUidData(uid, game)
    return this.mysUsers[uidData.ltuid]
  }

  // ==================== UID 注册与主 UID ====================

  /**
   * 注册 UID（不要求绑定 CK）
   * @param {string|number} uid 游戏 UID
   * @param {string} game 游戏标识
   * @param {boolean} save 是否立即写库
   */
  addRegUid (uid, game = 'gs', save = true) {
    game = this.gameKey(game)
    uid = uid + ''
    const gameDs = this.getGameDs(game)
    gameDs.data[uid] = { uid, type: 'reg' }
    this._map = false
    this.setMainUid(uid, game, false)
    if (save) return this.saveUids()
  }

  /**
   * 删除注册的 UID
   * @param {string|number} uid 游戏 UID
   * @param {string} game 游戏标识
   */
  delRegUid (uid, game = 'gs') {
    game = this.gameKey(game)
    const gameDs = this.getGameDs(game)
    delete gameDs.data[uid]
    this._map = false
    this.reselectUid(game)
    return this.saveUids()
  }

  /** 自动登记要求同步可见。写库失败时还原缓存和 Sequelize 行，避免下次保存带上失败的变更。 */
  async saveUids () {
    const db = this.db
    const previous = db.games
    try {
      await db.saveDB(this, undefined, { uidsOnly: true })
    } catch (err) {
      if (this.db === db) {
        this._games = previous
        this._map = false
        db.games = previous
      }
      throw err
    }
    invalidateGenshin('user', this.qq)
  }

  /** 删除后保留仍有效的选择，否则按 CK、手动登记的顺序重选。 */
  reselectUid (game) {
    const ds = this.getGameDs(game)
    if (!ds.uid || !this.hasUid(ds.uid, game)) ds.uid = this.getUidList(game)[0]?.uid || ''
  }

  /**
   * 取游戏绑定结构，缺省时初始化空结构（不落库）
   * @param {string} game 游戏标识
   * @returns {{uid: string, data: object}}
   */
  getGameDs (game = 'gs') {
    game = this.gameKey(game)
    if (!this._games[game]) {
      this._games[game] = { uid: '', data: {} }
    }
    return this._games[game]
  }

  /**
   * 未绑定主 UID 时自动注册
   * @param {string} uid 游戏 UID
   * @param {string} game 游戏标识
   * @returns {string} uid
   */
  autoRegUid (uid = '', game = 'gs') {
    if (this.getUid(game)) return uid
    this.addRegUid(uid, game).catch(() => logger.warn('[Axiu-Plugin][NoteUser] 自动登记 UID 失败'))
    return uid
  }

  /**
   * 切换主 UID
   * @param {string|number} uid UID；小于 100 时按序号取 UID 列表
   * @param {string} game 游戏标识
   * @param {boolean} save 是否立即写库
   * @returns {boolean|void} 无可用 UID 时返回 false
   */
  setMainUid (uid = '', game = 'gs', save = true) {
    this._map = false
    game = this.gameKey(game)
    if (uid < 100 || !uid) {
      const uids = this.getUidList(game)
      uid = (uids?.[uid] || uids?.[0])?.uid || ''
    }
    if (!uid) return false
    if (this.hasUid(uid, game)) {
      this.getGameDs(game).uid = uid
    }
    if (save) this.saveUids().catch(() => logger.warn('[Axiu-Plugin][NoteUser] 切换主 UID 失败'))
  }

  // ==================== CK 绑定 ====================

  /**
   * 绑定米游社账号（含归属校验）
   * @param {object} mysUser MysUser 实例
   * @returns {Promise<void>}
   */
  async addMysUser (mysUser, transaction) {
    const ltuid = mysUser?.ltuid
    if (!ltuid) return this.save(transaction)

    // 归属校验：账号已属于其他 QQ 时跳过挂载并告警（不阻断查询，仅防一个 CK 挂多个人）
    const owners = await NoteUser.findOwnersByLtuid(ltuid, transaction)
    const others = owners.filter(qq => qq != String(this.qq))
    if (others.length > 0) {
      logger?.warn(
        `[Axiu-Plugin][NoteUser] 账号 ltuid:${ltuid} 已归属 QQ:${others.join(',')}，跳过挂载到 QQ:${this.qq}`
      )
      return
    }

    // 同一 QQ 更新也要检查历史双绑，避免替另一方改写共享的账号行。
    const updating = !!this.mysUsers[ltuid]
    this.mysUsers[ltuid] = mysUser
    this._map = false
    if (updating) return this.save(transaction)
    MysUtil.eachGame(game => {
      const uid = mysUser.getUid(game)
      if (uid && !this.getGameDs(game).uid) this.setMainUid(uid, game, false)
    })
    await this.save(transaction)
  }

  /**
   * 查找持有该账号的 QQ（归属校验用）
   * @param {string|number|string[]} ltuid 米游社通行证 ID，批量清理时一次核对所有归属
   * @param {object} [transaction] 绑定或解绑事务
   * @param {{strict?: boolean}} [options] 选票时查询异常必须中止
   * @returns {Promise<string[]>}
   */
  static async findOwnersByLtuid (ltuid, transaction, { strict = false } = {}) {
    const ids = new Set([ltuid].flat().map(ownerKey))
    const owners = []
    try {
      const dbs = await UserDB.findAll({ attributes: ['id', 'ltuids'], transaction })
      for (const db of dbs) {
        if ((db.ltuids || '').split(',').some(id => ids.has(ownerKey(id)))) owners.push(String(db.id))
      }
    } catch (err) {
      // 绑定事务和按归属选票都不能把查询失败当作「无归属」。
      if (transaction || strict) throw err
      // fail-open（2026-12 定口径）：查不到归属就按「无归属」放行，不因为数据库抖动卡死正常绑定。
      // 代价是「一 CK 一 QQ」可能漏拦，所以日志必须写明「已放行」，别让人以为拦截生效了。
      logger?.error(
        `[Axiu-Plugin][NoteUser] 归属查询失败 ltuid:${ltuid}，已按「无归属」放行（该账号可能被两个 QQ 绑定）: ${err.message}`
      )
    }
    return owners
  }

  /**
   * 删除绑定账号（旧接口）
   * @param {string|number} ltuid 米游社通行证ID
   * @returns {Promise<void>}
   */
  async delCk (ltuid = '') {
    console.warn('delCk即将废弃')
    return await this.delMysUser(ltuid)
  }

  /**
   * 删除绑定账号（同时删除该账号记录）
   * @param {object|string|number} mysUser MysUser 实例或 ltuid
   * @param {Function} [beforeCommit] 关联的 SK 文件操作，抛错时回滚数据库
   * @returns {Promise<void>}
   */
  async delMysUser (mysUser = '', beforeCommit) {
    const ltuid = mysUser.ltuid || mysUser
    if (!ltuid && !beforeCommit) return
    if (mysUser instanceof MysUser && !this.mysUsers[ltuid]?.matchesBinding(mysUser.bindingSnapshot())) throw new Error(conflict)
    return this.delMysUsers([ltuid], beforeCommit)
  }

  /** 同一 QQ 的多账号清理只保存一次主 UID 和扩展分区，失败不污染已缓存的用户。 */
  async delMysUsers (ltuids, beforeCommit) {
    const ids = [...new Set(ltuids.map(String))]
    const accounts = ids.map(id => this.mysUsers[id])
    const bindings = accounts.map(mys => mys?.bindingSnapshot())
    if (!ids.length || bindings.some((row, i) => !row || String(row.ltuid) !== ids[i])) throw new Error(conflict)
    const draft = new NoteUser(this.qq, { cache: false })
    await sequelize.transaction(async transaction => {
      await draft.initDB(false, transaction)
      const owners = await NoteUser.findOwnersByLtuid(ids, transaction)
      if (owners.length !== 1 || owners[0] !== String(this.qq)) throw new Error(conflict)
      for (const binding of bindings) {
        const id = binding.ltuid
        if (!draft.mysUsers[id]?.matchesBinding(binding)) throw new Error(conflict)
        delete draft.mysUsers[id]
      }
      draft._map = false
      MysUtil.eachGame(game => draft.reselectUid(game))
      for (const mys of accounts) await mys.backupQueries()
      const removed = await MysUserDB.destroy({ where: { [Op.or]: bindings }, transaction })
      if (removed !== ids.length) throw new Error(conflict)
      await draft.save(transaction)
      await beforeCommit?.()
    })

    Object.assign(this, draft)
    // 文件调用方会在异常时恢复 SK，提交后的缓存错误不能再触发回滚。
    try {
      await Promise.all(accounts.map(mys => mys.finishDelete()))
      invalidateGenshin('user', this.qq)
    } catch {
      logger?.warn('[Axiu-Plugin][NoteUser] 账号已解绑，缓存待重建')
    }
  }

  /**
   * 遍历当前用户绑定的账号（跳过已删除项）
   * @param {(mys: object, ltuid: string) => Promise<void>|void} fn
   * @returns {Promise<void>}
   */
  async eachMysUser (fn) {
    for (const ltuid in this.mysUsers) {
      const mys = this.mysUsers[ltuid]
      if (!mys) continue
      await fn(mys, ltuid)
    }
  }

  /**
   * 遍历全部用户的全部账号
   * @param {(mys: object) => Promise<void>|void} fn
   * @returns {Promise<void>}
   */
  async eachAllMysUser (fn) {
    return MysUser.forEach(fn)
  }
}
