/**
 * compat：genshin `model/gsCfg.js`（`export default new GsCfg()`）
 *
 * 只保留第三方真正会用到的部分：
 * - `getConfig(app, name)`：Axiu 自带的 compat 默认值（`compat/defSet/<app>/<name>.yaml`）+ 用户覆盖
 *   （过渡期仍读 `plugins/genshin/config/<app>.<name>.yaml`，B 层不再提供该目录时自动忽略）
 * - `getBingCk(game)`：遍历框架库，返回 `{ ck, ckQQ, noteCk }`（与 genshin 同形）
 * - 角色名/别名：走 miao 的 Character / Weapon（与 genshin 同一份数据源）
 *
 * **import 期不做任何 IO**：运行时配置只在方法内读取（B 层的 model 会在框架启动时被 import）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import YAML from 'yaml'
import lodash from 'lodash'
import NoteUser from './mys/NoteUser.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const defSetRoot = path.join(__dirname, 'defSet')

/** 用户覆盖目录（过渡期：沿用 genshin 的运行时配置；B 层没有该目录时读不到即忽略） */
function userConfigPath (app, name) {
  return path.join(process.cwd(), 'plugins/genshin/config', `${app}.${name}.yaml`)
}

/** 读 YAML；失败返回 false */
function readYaml (file) {
  try {
    return YAML.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return false
  }
}

/**
 * miao 的角色/武器表：**必须在 import 期就绪**，因为 `getRole` / `roleIdToName` 是同步方法
 * （第三方按 genshin 的同步语义调用，返回 Promise 会被判为真值）。缺 miao 时降级为空表。
 */
let Character = null
let Weapon = null
/** miao 的实体别名表（只用来做纯表查询，见 _getRole） */
let Meta = null
try {
  const models = await import('../../miao-plugin/models/index.js')
  Character = models.Character || null
  Weapon = models.Weapon || null
} catch (err) {
  logger?.warn(`[Axiu-Plugin][compat] 加载 miao 角色表失败，角色名解析降级：${err?.message ?? err}`)
}
try {
  const components = await import('../../miao-plugin/components/index.js')
  Meta = components.Meta || null
} catch { /* 缺 miao 时 _getRole 退化为「查不到」 */ }

/**
 * Atlas 的别名 API（可选扩展源）：Atlas 聚合 miao / ZZZ / 自身预设 / 用户自定义四层别名，
 * 覆盖 miao 自己的表没有收录的写法。契约 v2（`ALIAS_API_VERSION`）提供方向明确的 `resolveCanonical`。
 * 未装 Atlas 时为 null，行为回到「只查 miao 的表」。
 */
let AtlasAlias = null
try {
  if (fs.existsSync(new URL('../../Atlas-Plugin/', import.meta.url))) {
    AtlasAlias = await import('../../Atlas-Plugin/modules/aliasApi.js')
  }
} catch (err) {
  // 不静默：Atlas 装了但加载不动（版本不兼容、package.json 坏、目录被改）时，别让人以为「扩展没生效」是正常的
  logger?.warn(`[Axiu-Plugin][compat] Atlas 别名 API 不可用，角色别名退回 miao 自己的表（${err.code || err.name}）`)
}

/** 解析中的重入标记：miao 的别名回调会回头调 getRole，不挡就是无限递归 */
let resolving = false

class GsCfg {
  constructor () {
    /** 配置缓存：`app.name` → 合并后的对象 */
    this._cache = {}
    this.isSr = false
  }

  /**
   * 读配置：compat 默认值 + 用户覆盖
   * @param {string} app 功能
   * @param {string} name 配置名
   * @returns {object}
   */
  getConfig (app, name) {
    const key = `${app}.${name}`
    if (this._cache[key]) return this._cache[key]

    const def = readYaml(path.join(defSetRoot, app, `${name}.yaml`)) || {}
    const user = readYaml(userConfigPath(app, name)) || {}
    this._cache[key] = { ...def, ...user }
    return this._cache[key]
  }

  /** 只读默认值（genshin 语义：不与用户配置合并） */
  getdefSet (app, name) {
    return this.getYaml(app, name, 'defSet')
  }

  /**
   * 读 YAML（不合并）
   * @param {string} app 功能
   * @param {string} name 配置名
   * @param {'defSet'|'config'} [type] 读默认值还是用户配置
   * @returns {object}
   */
  getYaml (app, name, type = 'defSet') {
    const file = type === 'defSet'
      ? path.join(defSetRoot, app, `${name}.yaml`)
      : userConfigPath(app, name)
    return readYaml(file) || {}
  }

  /** 配置文件路径（第三方自检用） */
  getFilePath (app, name, type = 'defSet') {
    return type === 'defSet'
      ? path.join(defSetRoot, app, `${name}.yaml`)
      : userConfigPath(app, name)
  }

  /**
   * 抽卡配置（按群合并，genshin 语义）
   * @param {string} [groupId]
   * @returns {object}
   */
  getGachaSet (groupId = '') {
    const config = this.getConfig('gacha', 'set')
    const def = config.default || {}
    return config[groupId] ? { ...def, ...config[groupId] } : def
  }

  /** genshin 会把 defSet 复制成 config 文件；compat 不做文件复制（配置按需读取） */
  cpCfg () {}

  /* ==================== 已废弃方法（与 genshin 一致：返回空值 + 告警） ==================== */

  getBingCkSingle () {
    console.warn('gsCfg.getBingCkSingle() 已废弃')
    return {}
  }

  saveBingCk () {
    console.warn('gsCfg.saveBingCk() 已废弃')
  }

  getAllAbbr () {
    console.warn('gsCfg.getAllAbbr() 已废弃')
    return {}
  }

  getWeaponDataByWeaponHash () {
    console.warn('gsCfg.getWeaponDataByWeaponHash() 已废弃')
    return {}
  }

  getElementByRoleName () {
    console.warn('gsCfg.getElementByRoleName() 已废弃')
    return ''
  }

  getSkillDataByskillId () {
    console.warn('gsCfg.getSkillDataByskillId() 已废弃')
    return {}
  }

  fightPropIdToName () {
    console.warn('gsCfg.fightPropIdToName() 已废弃')
    return ''
  }

  getRoleTalentByTalentId () {
    console.warn('gsCfg.getRoleTalentByTalentId 已废弃')
    return {}
  }

  getAbbr () {
    console.warn('gsCfg.getAbbr() 已经废弃')
  }

  /**
   * 读取所有用户绑定的 CK
   * @param {'gs'|'sr'} game 游戏
   * @returns {Promise<{ck: object, ckQQ: object, noteCk: object}>}
   */
  async getBingCk (game = 'gs') {
    const ck = {}
    const ckQQ = {}
    const noteCk = {}

    await NoteUser.forEach(async function (user) {
      const qq = `${user.qq}`
      const tmp = {}
      lodash.forEach(user.mysUsers, mys => {
        for (const uid of mys.getUids(game) || []) {
          const ckData = { ...mys.getCkInfo(game), qq }
          if (!ck[uid]) {
            ck[uid] = ckData
            ckQQ[qq] = ckData
          }
          tmp[uid] = ckData
        }
      })
      noteCk[qq] = tmp
    })
    return { ck, ckQQ, noteCk }
  }

  /** 从消息里取 UID */
  getMsgUid (msg) {
    const hit = /(18|[1-9])[0-9]{8}/.exec(String(msg ?? ''))
    return hit ? hit[0] : false
  }

  /**
   * 消息 → 角色
   * @returns {{roleId, uid, alias, game, name}|false}
   */
  getRole (msg, filterMsg = '', isSr = false) {
    if (!Character) return false
    // 重入保护：miao 的别名回调（AvatarCard 注册的 aliasFn）会回头调本方法，
    // 再往下就是 Character.get → Meta.getId → aliasFn → 本方法 的无限递归（栈溢出）。
    if (resolving) return false
    let alias = String(msg ?? '').replace(/#|老婆|老公|(18|[1-9])[0-9]{8}/g, '').trim()
    if (filterMsg) alias = alias.replace(new RegExp(filterMsg, 'g'), '').trim()

    resolving = true
    try {
      const char = Character.get(alias, isSr ? 'sr' : 'gs')
      if (!char) return false
      return {
        roleId: char.id,
        uid: this.getMsgUid(msg) || '',
        alias,
        game: char.game,
        name: char.name
      }
    } finally {
      resolving = false
    }
  }

  /**
   * miao 别名回调的入口：把「miao 不认识的写法」翻成 miao 认识的规范角色名。
   *
   * 顺序：**Atlas 优先**（它聚合了四层别名），Atlas 没有或没收录时退回 miao 自己的表。
   * 两条路径都只做**纯表查询**，绝不调用 `Meta.getId` / `Character.get`——
   * 那会回到注册本回调的 `MetaData.getId`，形成无限递归（2026-12-08 现场：栈溢出）。
   *
   * 查不到时返回 **空对象**（不是 false）：miao 的回调直接读 `roleRet.name`，不给对象就抛 TypeError。
   * @param {string} txt 原始输入
   * @returns {{roleId: string, name: string, game: string}|{}}
   */
  _getRole (txt) {
    const key = String(txt ?? '').trim()
    if (!key) return {}
    return this._charFromAtlas(key) || this._charFromMiao(key) || {}
  }

  /**
   * Atlas 侧解析（契约 v2）：只取 `character` 类型、`gi` 游戏，拿方向明确的规范名。
   * 规范化名还要再过一遍 miao 的表——miao 只认自己表里的名字。
   * @param {string} txt 原始输入
   * @returns {{roleId: string, name: string, game: string}|null}
   */
  _charFromAtlas (txt) {
    if (!AtlasAlias?.resolveCanonical) return null
    let hit
    try {
      hit = AtlasAlias.resolveCanonical(txt, 'gi', { type: 'character' })
    } catch {
      return null
    }
    return hit?.canonical ? this._charFromMiao(hit.canonical) : null
  }

  /**
   * miao 侧的纯表查询：`data`（id→数据）与 `alias` / `alias2`（名字→id）两张表。
   * @param {string} txt 原始输入
   * @returns {{roleId: string, name: string, game: string}|null}
   */
  _charFromMiao (txt) {
    if (!Meta) return null
    const key = String(txt ?? '').trim().toLowerCase()
    if (!key) return null
    const meta = Meta.create('gs', 'char')
    const id = meta.data[key] ? key : (meta.alias[key] || meta.alias2?.[key] || '')
    const name = id ? meta.data[id]?.name : ''
    return name ? { roleId: String(id), name, game: 'gs' } : null
  }

  /** 角色 ID → 名称 */
  roleIdToName (id) {
    return Character?.get(id)?.name || ''
  }

  /** 角色别名 → ID */
  roleNameToID (keyword, isSr = false) {
    return Character?.get(keyword, isSr ? 'sr' : 'gs')?.id || false
  }

  /** 角色/武器简写 */
  shortName (name, isWeapon = false) {
    const obj = isWeapon ? Weapon?.get(name) : Character?.get(name)
    return obj?.abbr || obj?.name || ''
  }
}

export default new GsCfg()
