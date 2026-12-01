import lodash from 'lodash'
import BaseModel, { ready } from './BaseModel.js'

const { Types } = BaseModel

/**
 * 用户-游戏-UID 表（一条用户在一个游戏下的一条 UID 记录）
 * 列与 genshin model/db/UserGameDB.js 保持一致，两个插件共用同一张表。
 */
const COLUMNS = {
  userId: {
    type: Types.STRING
  },
  game: Types.STRING,
  uid: Types.STRING,
  data: {
    type: Types.STRING,
    get () {
      let data = this.getDataValue('data')
      let ret = {}
      try {
        data = JSON.parse(data)
      } catch {
        data = []
      }
      lodash.forEach(data, ds => {
        if (ds.uid) ret[ds.uid] = ds
      })
      return ret
    },
    set (data) {
      this.setDataValue('data', JSON.stringify(lodash.values(data)))
    }
  }
}

class UserGameDB extends BaseModel {
  static async findAll (...args) {
    await ready()
    return super.findAll(...args)
  }
}

BaseModel.initDB(UserGameDB, COLUMNS)

export default UserGameDB
