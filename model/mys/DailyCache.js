/**
 * 按日过期的 Redis 缓存 — 与 genshin model/mys/DailyCache.js 同构（键格式不变，跨插件可共享）
 *
 * 提供两种结构：Key-Value（hash）与 Key-List（zset + 计数表，用于 CK 查询池）。
 */
import moment from 'moment'
import BaseModel from './BaseModel.js'
import MysUtil from './MysUtil.js'

const servs = ['mys', 'hoyolab']
// 超时时间不必精确，直接定 24 小时
const EX = 3600 * 24
const redisKeyRoot = 'Yz:cache:'

export default class DailyCache extends BaseModel {
  constructor (uid, game = 'config') {
    super()
    const storeKey = DailyCache.getStoreKey(uid, game)
    // 检查实例缓存
    const self = this._getThis('store', storeKey)
    if (self) return self
    this.keyPre = `${redisKeyRoot}${storeKey}`
    return this._cacheThis()
  }

  /**
   * 返回当日存储对象
   * @param {string|number} uid UID 或区服标识（mys / hoyolab）
   * @param {string} game 游戏标识
   * @returns {DailyCache}
   */
  static create (uid, game = 'config') {
    return new DailyCache(uid, game)
  }

  /**
   * Redis 表前缀：`gs:mys-MM-DD` / `sys:config-MM-DD`
   * @param {string|number} uid UID 或区服
   * @param {string} game 游戏标识
   * @returns {string}
   */
  static getStoreKey (uid, game = 'config') {
    let key
    if (!uid || game === 'config') {
      key = 'sys:config'
    } else {
      game = MysUtil.getGameKey(game)
      const serv = /^(1[0-9]|[6-9])[0-9]{8}|^hoyo|^os/i.test(uid) ? servs[1] : servs[0]
      key = `${game}:${serv}`
    }
    return `${key}-${moment().format('MM-DD')}`
  }

  /**
   * 遍历所有区服缓存
   * @param {(cache: DailyCache) => Promise<void>|void} fn
   * @returns {Promise<void>}
   */
  static async eachCache (fn) {
    for (const serv of servs) {
      const cache = DailyCache.create(serv)
      if (cache) await fn(cache)
    }
  }

  /** 删除非当日的缓存键 */
  static async clearOutdatedData () {
    const keys = await redis.keys(`${redisKeyRoot}*`)
    const date = moment().format('MM-DD')
    const testReg = new RegExp(`^${redisKeyRoot}(mys|hoyolab|config)-\\d{2}-\\d{2}`)
    const todayReg = new RegExp(`^${redisKeyRoot}(mys|hoyolab|config)-${date}`)
    for (const key of keys) {
      if (testReg.test(key) && !todayReg.test(key)) await redis.del(key)
    }
  }

  static decodeValue (value, decode = false) {
    if (value && decode) {
      try {
        return JSON.parse(value)
      } catch {
        return false
      }
    }
    return value
  }

  static encodeValue (value) {
    if (typeof value === 'object') return JSON.stringify(value) || ''
    if (typeof value === 'undefined') return ''
    return '' + value
  }

  /** 表键：`<前缀>:<表名>` 或 `<前缀>:<表名>-<子表>` */
  getTableKey (key, sub = '') {
    return sub ? `${this.keyPre}:${key}-${sub}` : `${this.keyPre}:${key}`
  }

  async exTable (table, hasCount = false) {
    await redis.expire(this.getTableKey(table), EX)
    if (hasCount) await redis.expire(this.getTableKey(table, 'count'), EX)
  }

  async empty (table) {
    await redis.del(this.getTableKey(table))
    await redis.del(this.getTableKey(table, 'count'))
  }

  // ==================== Key-Value（hash） ====================

  async kGet (table, key, decode = false) {
    const value = await redis.hGet(this.getTableKey(table), '' + key)
    return DailyCache.decodeValue(value, decode)
  }

  async kSet (table, key, value) {
    await redis.hSet(this.getTableKey(table), '' + key, DailyCache.encodeValue(value))
    await this.exTable(this.getTableKey(table))
  }

  async kDel (table, key) {
    return await redis.hDel(this.getTableKey(table), '' + key)
  }

  async get (table, decode = false) {
    const value = await redis.get(this.getTableKey(table))
    return DailyCache.decodeValue(value, decode)
  }

  async set (table, value) {
    return await redis.set(this.getTableKey(table), DailyCache.encodeValue(value), { EX })
  }

  // ==================== Key-List（zset + count） ====================

  /**
   * 为 key 对应的 list 添加 item（item 在 list 内不重复，会移到新 key 下）
   * @param {string} table 表名
   * @param {string|number} key 归属 key（如 ltuid）
   * @param {string|number} item 列表项（如 uid）
   * @returns {Promise<void>}
   */
  async zAdd (table, key, item) {
    await redis.zAdd(this.getTableKey(table), { score: key, value: item + '' })
    const count = (await this.zCount(table, key)) || 0
    await redis.zAdd(this.getTableKey(table, 'count'), { score: count, value: key + '' })
    await this.exTable(this.getTableKey(table), true)
  }

  async zList (table, key) {
    return await redis.zRangeByScore(this.getTableKey(table), key, key)
  }

  async zKey (table, item) {
    return await redis.zScore(this.getTableKey(table), item + '')
  }

  async zCount (table, key) {
    return await redis.zCount(this.getTableKey(table), key, key)
  }

  /** 取 list 长度最小的 key（长度有效范围 0-60） */
  async zMinKey (table) {
    return (await this.zAvailableKeys(table))[0]
  }

  async zAvailableKeys (table) {
    return redis.zRangeByScore(this.getTableKey(table, 'count'), 0, 60)
  }

  /**
   * 禁用 key：保留已有 item 记录，但不再参与分配
   * @param {string} table 表名
   * @param {string|number} key 归属 key
   * @param {boolean} delCount 是否同时删除计数记录
   * @returns {Promise<void>}
   */
  async zDisableKey (table, key, delCount = false) {
    const countKey = this.getTableKey(table, 'count')
    if (delCount) {
      await redis.zRem(countKey, key)
    } else {
      await redis.zAdd(countKey, { score: 99, value: key })
    }
  }

  async zGetDisableKey (table) {
    return await redis.zRangeByScore(this.getTableKey(table, 'count'), 99, 99)
  }

  /**
   * 删除 key 及其全部查询关联
   * @param {string} table 表名
   * @param {string|number} key 归属 key
   * @param {boolean} delCount 是否同时删除计数记录
   * @returns {Promise<boolean>} 删除前是否存在计数记录
   */
  async zDel (table, key, delCount = false) {
    key = key + ''
    const check = await redis.zScore(this.getTableKey(table, 'count'), key)
    await redis.zRemRangeByScore(this.getTableKey(table), key, key)
    await this.zDisableKey(table, key, delCount)
    return check != null
  }

  /** 取各 key 的计数统计 */
  async zStat (table) {
    return await redis.zRangeByScoreWithScores(this.getTableKey(table, 'count'), 0, 100)
  }
}
