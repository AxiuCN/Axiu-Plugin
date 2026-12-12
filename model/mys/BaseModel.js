/**
 * 用户模型基础类 — 实例缓存（10 分钟 TTL）
 * 与 genshin model/mys/BaseModel.js 同构：同 key 的实例在缓存期内复用，避免重复读库。
 */
import MysUtil from './MysUtil.js'
import { existsSync } from 'node:fs'

// 原版和 Axiu 共用数据库，转发版直接导出本插件的类，只有原版有独立缓存。
const legacy = new URL('../../../genshin/model/mys/BaseModel.js', import.meta.url)
const LegacyBase = existsSync(legacy) ? (await import(legacy.href)).default : null

export function invalidateGenshin (model, id) {
  if (LegacyBase) new LegacyBase()._getThis(model, id)?._delCache()
}

const cacheMap = {}
const reFn = {}

export default class BaseModel {
  constructor () {
    return this
  }

  /**
   * 取缓存实例
   * @param {string} model 模型前缀（user / mys）
   * @param {string|number} id 主键
   * @param {number} time 续期秒数
   * @returns {BaseModel|undefined}
   */
  _getThis (model, id = '', time = 10 * 60) {
    const uuid = `${model}:${id}`
    this._uuid = uuid
    // 原版也可能在两次消息之间改库，并存时直接读最新行。
    if (!LegacyBase && cacheMap[uuid]) return cacheMap[uuid]._expire(time)
  }

  /**
   * 写入缓存
   * @param {string} model 模型前缀
   * @param {string|number} id 主键
   * @param {number} time 过期秒数
   * @returns {BaseModel}
   */
  _cacheThis (model, id, time = 10 * 60) {
    if (LegacyBase) return this
    const uuid = this._uuid || `${model}:${id}`
    this._uuid = uuid
    if (uuid) {
      this._expire(time)
      cacheMap[uuid] = this
      return cacheMap[uuid]
    }
    return this
  }

  /**
   * 续期
   * @param {number} time 秒；<=0 时不续期
   * @returns {BaseModel|undefined}
   */
  _expire (time = 10 * 60) {
    const id = this._uuid
    if (reFn[id]) clearTimeout(reFn[id])
    if (time > 0) {
      if (id) {
        reFn[id] = setTimeout(() => {
          if (reFn[id]) clearTimeout(reFn[id])
          delete reFn[id]
          delete cacheMap[id]
        }, time * 1000)
      }
      return cacheMap[id]
    }
  }

  _delCache () {
    const id = this._uuid
    if (reFn[id]) clearTimeout(reFn[id])
    delete reFn[id]
    delete cacheMap[id]
  }

  /** 游戏标识归一 */
  gameKey (game = 'gs') {
    return MysUtil.getGameKey(game)
  }

  isGs (game = 'gs') {
    return this.gameKey(game) === 'gs'
  }

  isSr (game = 'gs') {
    return this.gameKey(game) === 'sr'
  }
}
