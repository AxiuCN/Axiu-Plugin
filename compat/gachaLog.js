/**
 * compat：genshin `model/gachaLog.js`
 *
 * 存储层直接复用 Axiu 的 `model/mys/gachaStore.js`（同路径：data/gachaJson、data/srJson；
 * 同结构：制表符缩进 JSON、新在前）。与 genshin 的差别：
 * - `checkUrl()` 返回 **boolean**（自有 store 返回 `{ok, reason}`，第三方按 genshin 的布尔语义使用）
 * - 渲染/统计（analyse / luckModel / getIcon / randData）属 P2，不提供
 */
import GachaStore from '../model/mys/gachaStore.js'
import { mergeRecords } from '../components/gachaUtils.js'
import { resolveGachaUid } from '../model/mys/gachaTransfer.js'
import { analysePool } from '../model/mys/gachaAll.js'

/** miao 的角色/武器表（图标与简写；import 期加载，缺 miao 时降级为空） */
let Character = null
let Weapon = null
try {
  const models = await import('../../miao-plugin/models/index.js')
  Character = models.Character || null
  Weapon = models.Weapon || null
} catch (err) {
  logger?.warn(`[Axiu-Plugin][compat] 加载 miao 角色表失败，抽卡图标降级：${err?.message ?? err}`)
}

/** 全量更新标记的 Redis 键（与 genshin 一致） */
const fullLogKey = userId => `Yz:settings:fetchFullLog:${userId}`

export default class GachaLog extends GachaStore {
  /**
   * 校验抽卡链接并缓存 authkey
   * @param {object} param dealUrl() 的结果
   * @returns {Promise<boolean>} 与 genshin 一致：成功 true / 失败 false（原因由 store 记日志）
   */
  async checkUrl (param) {
    const res = await super.checkUrl(param)
    return Boolean(res?.ok)
  }

  /**
   * 按 id 去重合并（远端覆盖本地，新在前）
   * @param {object[]} local 本地记录
   * @param {object[]} remote 新记录
   * @returns {object[]}
   */
  mergeGachaData (local = [], remote = []) {
    return mergeRecords(local, remote)
  }

  /* ==================== P2：统计与更新（第三方按 genshin 语义调用） ==================== */

  /**
   * 角色/武器图标（miao 资源相对路径；取不到返回空串）
   * @param {string} name 名称
   * @param {'角色'|'武器'|'光锥'} [type] 类型
   * @param {'gs'|'sr'} [game] 游戏
   * @returns {string}
   */
  static getIcon (name, type = '角色', game = 'gs') {
    try {
      if (type === '角色') return Character?.get(name, game)?.imgs?.face || ''
      return Weapon?.get(name, game)?.imgs?.icon || ''
    } catch {
      return ''
    }
  }

  /**
   * 按消息判定卡池（与 genshin 的 getPool 同义）
   * @returns {{type: number, typeName: string}}
   */
  getPool () {
    const msg = String(this.e?.msg || '')
      .replace(/[#*%]/g, '')
      .replace(/抽卡|抽奖|记录|祈愿|分析|池|原神|星铁|崩坏星穹铁道|铁道/g, '')
      .trim()
    const alias = { up: '角色', 武器联动: '光锥联动' }
    const key = alias[msg] || msg
    const hit = this.pools.find(pool => pool.typeName === key) || this.pools[0]
    // 注意：自有 store 的 typeName 是 getter（按 type 计算），不能赋值
    this.type = hit.type
    return { type: hit.type, typeName: hit.typeName }
  }

  /**
   * 统计当前卡池（字段名对齐 genshin 的 analyse）
   * @returns {object}
   */
  analyse () {
    const records = Array.isArray(this.all) && this.all.length ? this.all : this.readJson().list
    const game = this.isSr ? 'sr' : 'gs'
    const stats = analysePool(records, { game, type: Number(this.type) })
    const fiveLog = stats.fiveLog.map(item => ({
      ...item,
      icon: GachaLog.getIcon(item.name, item.item_type, game),
      abbrName: (item.item_type === '武器' || item.item_type === '光锥')
        ? (Weapon?.get(item.name, game)?.abbr || item.name)
        : (Character?.get(item.name, game)?.abbr || item.name)
    }))
    return { ...stats, game, type: Number(this.type), fiveLog }
  }

  /**
   * 取当前卡池的统计结果（不含渲染字段；genshin 的 screenData / luck* 不提供）
   * @returns {Promise<object|false>}
   */
  async getLogData () {
    await this.getUid()
    if (!this.uid) return false

    const { type, typeName } = this.getPool()
    this.type = type

    // 有缓存 authkey 时先增量更新（失败不阻断统计，与 genshin 的 best-effort 一致）
    if (!this.isLogUrl) {
      try { await this.updateLog() } catch { /* 忽略更新失败 */ }
    }

    const data = this.analyse()
    data.type = type
    data.typeName = typeName
    data.allNum = Number(data.allNum) || 0
    data.firstTime = data.firstTime || '暂无'
    data.lastTime = data.lastTime || '暂无'
    return data
  }

  /**
   * 增量更新全部卡池（用缓存的 authkey；没有 authkey 返回 false）
   * @returns {Promise<number|false>} 新增条数合计
   */
  async updateLog () {
    await this.getUid()
    if (!this.uid) return false
    const authkey = await redis.get(`${this.urlKey}${this.uid}`)
    if (!authkey) return false

    let total = 0
    for (const pool of this.pools) {
      const res = await this.updatePool(pool.type)
      if (res?.hasErr) return false
      total += res?.num || 0
    }
    return total
  }

  /**
   * 开启/关闭「下一次全量更新」（与 genshin 同键；全量模式在 compat 中不改变拉取策略）
   * @param {boolean} flag
   */
  async setFetchFullLog (flag) {
    const key = fullLogKey(this.userId)
    if (flag) {
      await redis.setEx(key, 600, '1')
      await this.e?.reply?.('已开启全量更新抽卡记录（10 分钟内生效）')
    } else {
      await redis.del(key)
      await this.e?.reply?.('已关闭全量更新抽卡记录')
    }
  }

  /** 是否处于全量更新窗口 */
  async isFetchFullLog () {
    return Boolean(await redis.get(fullLogKey(this.userId)))
  }

  /**
   * 解析要操作的 UID（genshin 语义：已绑定 UID 有记录则用它，否则取最近写入的）
   * 不回任何提示，取不到返回 false
   * @returns {Promise<string|false>}
   */
  async getUid () {
    if (this.uid) return this.uid
    let boundUid = ''
    try {
      boundUid = (await redis.get(this.uidKey)) || ''
    } catch { /* 读不到绑定就按最近记录取 */ }
    this.uid = resolveGachaUid({
      game: this.isSr ? 'sr' : 'gs',
      qq: this.userId,
      boundUid
    }) || ''
    return this.uid || false
  }
}
