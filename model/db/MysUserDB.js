import BaseModel, { ready } from './BaseModel.js'

const { Types } = BaseModel

/**
 * 米游社账号表（ltuid → CK 与各游戏 UID）
 * 列与 genshin model/db/MysUserDB.js 保持一致，两个插件共用同一张表。
 */
const COLUMNS = {
  // 米游社通行证ID
  ltuid: {
    type: Types.INTEGER,
    primaryKey: true
  },
  // 账号类型：mys / hoyolab
  type: {
    type: Types.STRING,
    defaultValue: 'mys',
    notNull: true
  },
  // CK
  ck: Types.STRING,
  device: Types.STRING,
  uids: {
    type: Types.STRING,
    get () {
      let data = this.getDataValue('uids')
      try {
        return JSON.parse(data) || {}
      } catch {
        return {}
      }
    },
    set (uids) {
      this.setDataValue('uids', JSON.stringify(uids))
    }
  }
}

class MysUserDB extends BaseModel {
  static async findAll (...args) {
    await ready()
    return super.findAll(...args)
  }

  /**
   * 读取账号行，create 为真时构建空行（不落库）
   * @param {string|number} ltuid 米游社通行证ID
   * @param {boolean} create 是否允许构建空行
   * @returns {Promise<MysUserDB|false>}
   */
  static async find (ltuid = '', create = false) {
    await ready()
    let mys = await MysUserDB.findByPk(ltuid)
    if (!mys && create) {
      mys = await MysUserDB.build({ ltuid })
    }
    return mys || false
  }

  /**
   * 回写账号行：CK 与 UID 列表都来自 MysUser 实例
   * @param {object} mys MysUser 实例
   * @returns {Promise<void>}
   */
  async saveDB (mys, transaction) {
    if (!mys.ck || !mys.device || !mys.db) return false
    this.ck = mys.ck
    this.type = mys.type
    this.device = mys.device
    this.uids = mys.uids
    await this.save({ transaction })
  }
}

BaseModel.initDB(MysUserDB, COLUMNS)

export default MysUserDB
