import lodash from 'lodash'
import BaseModel, { ready, sequelize } from './BaseModel.js'
import MysUtil from '../mys/MysUtil.js'
import { gameKeys } from '../../components/games.js'
import stokenStore from '../stokenStore.js'

const { Types } = BaseModel

// 原版 genshin 保存 Users.games 时只写回三款游戏。UserGames 属于它的旧数据导入流程，
// 不能借来存新分区，否则旧版可能把不认识的游戏导入原神。
export const extraGames = gameKeys().filter(game => !['gs', 'sr', 'zzz'].includes(game))
const hasSelection = ds => !!ds?.uid || !lodash.isEmpty(ds?.data)

class AxiuGamePreferenceDB extends BaseModel {}
BaseModel.initDB(AxiuGamePreferenceDB, {
  userId: { type: Types.STRING, primaryKey: true },
  games: Types.JSON
})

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
  // afterSync 在 ready() 完成前执行，直接查询父类避免再次等待 ready()。
  static async bindingsForRecovery (id) {
    const [row] = await super.findAll({ attributes: ['ltuids'], where: { id }, raw: true })
    return row && String(row.ltuids || '').split(',')
  }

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

  /** 仅补回被原版整段省略的分区，显式清空的分区以共享行记录为准。 */
  async loadGames (transaction) {
    const games = this.games
    if (this.isNewRecord) return games
    const raw = this.getDataValue('games')
    let saved
    try {
      saved = JSON.parse(raw) || {}
    } catch {
      return games
    }
    const missing = extraGames.filter(game => !Object.hasOwn(saved, game))
    if (missing.length) {
      const prefs = await AxiuGamePreferenceDB.findByPk(this.id, { transaction })
      for (const game of missing) {
        if (prefs?.games?.[game]) games[game] = prefs.games[game]
      }
      if (prefs) this.games = games
    }
    return games
  }

  /**
   * 回写用户行：ltuids 取已绑定 CK 的账号，games 取注册/切换后的 UID 映射
   * @param {object} user NoteUser 实例
   * @param {object} [transaction] 绑定或解绑事务
   * @param {{uidsOnly?: boolean}} [options] 仅保存 UID 和分区偏好
   * @returns {Promise<void>}
   */
  async saveDB (user, transaction, { uidsOnly = false } = {}) {
    // 仅修改 UID 时不能按已加载的 CK 重建关联，历史账号行可能缺失。
    if (!uidsOnly) {
      const ltuids = []
      lodash.forEach(user.mysUsers, mys => {
        if (mys.ck && mys.ltuid) ltuids.push(mys.ltuid)
      })
      this.ltuids = ltuids.join(',')
    }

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
    const extra = {}
    for (const game of extraGames) {
      if (hasSelection(games[game])) extra[game] = games[game]
    }
    const previous = this.games
    const hadExtra = extraGames.some(game => hasSelection(previous[game]))
    this.games = games
    const fields = uidsOnly ? ['games'] : undefined
    if (!hadExtra && lodash.isEmpty(extra)) return this.save({ transaction, fields })

    const write = async tx => {
      await this.save({ transaction: tx, fields })
      if (lodash.isEmpty(extra)) {
        await AxiuGamePreferenceDB.destroy({ where: { userId: this.id }, transaction: tx })
      } else {
        await AxiuGamePreferenceDB.upsert({ userId: this.id, games: extra }, { transaction: tx })
      }
    }
    if (transaction) return write(transaction)
    return sequelize.transaction(write)
  }
}

BaseModel.initDB(UserDB, COLUMNS)
UserDB.afterSync(() => stokenStore.recoverRemovals(id => UserDB.bindingsForRecovery(id)))

export default UserDB
