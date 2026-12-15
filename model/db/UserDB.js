import lodash from 'lodash'
import BaseModel, { ready } from './BaseModel.js'
import MysUtil from '../mys/MysUtil.js'

const { Types } = BaseModel

/**
 * 用户表（qq → 绑定的 ltuid 与各游戏 UID）
 * 列与 genshin model/db/UserDB.js 保持一致，两个插件共用同一张表。
 */
const COLUMNS = {
  // 用户ID：qq，或 `type+id`
  id: {
    type: Types.STRING,
    autoIncrement: false,
    primaryKey: true
  },
  type: {
    type: Types.STRING,
    defaultValue: 'qq',
    notNull: true
  },
  // 昵称
  name: Types.STRING,
  // 头像
  face: Types.STRING,
  ltuids: Types.STRING,
  games: {
    type: Types.STRING,
    get () {
      let data = this.getDataValue('games')
      let ret = {}
      try {
        data = JSON.parse(data) || {}
      } catch {
        data = {}
      }
      MysUtil.eachGame(game => {
        const ds = data[game] || {}
        ret[game] = {
          uid: ds.uid || '',
          data: ds.data || {}
        }
      })
      return ret
    },
    set (data) {
      this.setDataValue('games', JSON.stringify(data))
    }
  },
  data: Types.STRING
}

class UserDB extends BaseModel {
  static async findAll (...args) {
    await ready()
    return super.findAll(...args)
  }

  /**
   * 读取用户，不存在则构建空行（不落库）
   * @param {string|number} id 用户ID
   * @param {string} type 用户类型
   * @returns {Promise<UserDB>}
   */
  static async find (id, type = 'qq', transaction) {
    await ready()
    id = type === 'qq' ? '' + id : type + id
    let user = await UserDB.findByPk(id, { transaction })
    if (!user) {
      user = await UserDB.build({ id, type })
    }
    return user
  }

  /**
   * 回写用户行：ltuids 取已绑定 CK 的账号，games 取注册/切换后的 UID 映射
   * @param {object} user NoteUser 实例
   * @returns {Promise<void>}
   */
  async saveDB (user, transaction) {
    let ltuids = []
    lodash.forEach(user.mysUsers, mys => {
      if (mys.ck && mys.ltuid) ltuids.push(mys.ltuid)
    })
    this.ltuids = ltuids.join(',')

    const games = {}
    lodash.forEach(user._games, (gameDs, game) => {
      games[game] = {
        uid: gameDs.uid,
        data: {}
      }
      lodash.forEach(gameDs.data, (ds, uid) => {
        games[game].data[uid] = {
          uid: ds.uid,
          type: ds.type
        }
      })
    })
    this.games = games
    await this.save({ transaction })
  }
}

BaseModel.initDB(UserDB, COLUMNS)

export default UserDB
