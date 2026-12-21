/**
 * 游戏标识与通行证工具 — 与 genshin model/mys/MysUtil.js 同构，去掉对 miao-plugin 的依赖
 */
import { GAMES } from '../../components/games.js'

/** 账号/DB 侧只需要 key 与展示名（顺序与注册表一致） */
const games = GAMES.map(game => ({ key: game.key, name: game.name }))

const servs = ['mys', 'hoyolab']

const MysUtil = {
  /**
   * 取标准 ltuid
   * @param {string|object} data cookie 串 / 含 ck 的对象 / ltuid
   * @returns {string|false}
   */
  getLtuid (data) {
    if (!data) return false
    if (/^\d{4,10}$/.test(data)) return data
    const ret = /ltuid=(\d{4,10})/g.exec(data.ck || data)
    return ret?.[1] || false
  },

  /**
   * 游戏标识归一（未知一律回落 gs，保持旧调用方的容错口径）
   * @param {string|object} game 游戏标识或含 game 字段的事件对象
   * @returns {'gs'|'sr'|'zzz'|'bh3'|'bh2'|'wd'|'pet'}
   */
  getGameKey (game) {
    if (game?.game) game = game.game
    switch (game) {
      case 'sr':
      case 'star':
        return 'sr'
      case 'zzz':
        return 'zzz'
      case 'bh3':
      case 'bh2':
      case 'wd':
      case 'pet':
        return game
      default:
        return 'gs'
    }
  },

  /** 生成设备 GUID */
  getDeviceGuid () {
    const S4 = () => (((1 + Math.random()) * 0x10000) | 0).toString(16).substring(1)
    return `${S4()}${S4()}-${S4()}-${S4()}-${S4()}-${S4()}${S4()}${S4()}`
  },

  /**
   * 同步遍历游戏（取值、构造对象等不允许 await 的场景）
   * @param {(key: string, ds: object) => void} fn
   */
  eachGame (fn) {
    for (const ds of games) fn(ds.key, ds)
  },

  /**
   * 顺序遍历游戏（含网络/Redis 请求的场景）
   * @param {(key: string, ds: object) => Promise<void>|void} fn
   * @returns {Promise<void>}
   */
  async eachGameAsync (fn) {
    for (const ds of games) await fn(ds.key, ds)
  },

  /**
   * 顺序遍历区服
   * @param {(serv: string) => Promise<void>|void} fn
   * @returns {Promise<void>}
   */
  async eachServ (fn) {
    for (const serv of servs) await fn(serv)
  }
}

export default MysUtil
