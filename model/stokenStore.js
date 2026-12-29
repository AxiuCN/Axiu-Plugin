/** stoken/cookie YAML 持久化 — 从 xiaoyao-cvs-plugin model/gsCfg.js 精简移植 */

import YAML from 'yaml'
import fs from 'node:fs'
import lodash from 'lodash'
import { GAME_MAP } from '../components/games.js'

const plugin = 'Axiu-Plugin'
const _path = process.cwd()
const pendingDeletes = new Set()

/** stoken 目录：测试用 AXIU_STOKEN_DIR 重定向（自动补目录分隔符），生产不设该变量 */
const stokenDir = () => {
  const dir = process.env.AXIU_STOKEN_DIR || `./plugins/${plugin}/data/stoken/`
  return /[\\/]$/.test(dir) ? dir : dir + '/'
}

/** 外部插件的 stoken 目录（只读回退，按优先级排列）
 *  xiaoyao 存 `plugins/xiaoyao-cvs-plugin/data/yaml/`；
 *  xhh 系默认在 `plugins/xhh/data/Stoken/`（xhh-TL 亦读同目录，见其 DEFAULT_STOKEN_DIRS）。
 */
const EXTERNAL_STOKEN_DIRS = [
  { id: 'xiaoyao', dir: './plugins/xiaoyao-cvs-plugin/data/yaml/' },
  { id: 'xhh', dir: './plugins/xhh/data/Stoken/' },
  { id: 'xhh-tl', dir: './plugins/xhh-TL/data/Stoken/' }
]

/** 外部目录列表（AXIU_STOKEN_FALLBACK 供回归套件注入临时目录，生产不设） */
const externalStokenDirs = () => {
  const raw = process.env.AXIU_STOKEN_FALLBACK
  if (!raw) return EXTERNAL_STOKEN_DIRS
  return raw.split(/[,;]/).map(s => s.trim()).filter(Boolean).map(dir => ({
    id: 'external',
    dir: /[\\/]$/.test(dir) ? dir : dir + '/'
  }))
}

/** 读一份 stoken YAML 并归一成 `{ [uid]: {...} }`
 *  兼容旧格式（顶层直接是单账号记录）。
 *  @param {string} file
 *  @returns {object|null}
 */
function readStokenFile (file, { forUpdate = false } = {}) {
  try {
    const raw = fs.readFileSync(file, 'utf8')
    if (!raw.trim()) return null
    const ck = YAML.parse(raw)
    if (!ck || typeof ck !== 'object' || Array.isArray(ck)) throw new Error('SK 记录格式错误')
    // 旧格式：顶层就是单账号（含 uid + stoken）
    if (ck.uid && ck.stoken) return { [ck.uid]: ck }
    if (ck.uid && forUpdate) throw new Error('旧 SK 记录不完整')
    return Object.keys(ck).length > 0 ? ck : null
  } catch (err) {
    if (forUpdate && err.code !== 'ENOENT') throw new Error('SK 记录读取失败，已保留原文件')
    return null
  }
}

/**
 * sk 条目归属哪个游戏
 *
 * 优先用条目里的 `game`（`seachUid` 写入）；没有时回退旧判据：`prod_*` 前缀算星铁、其余算原神。
 * 只靠前缀不行——绝区零的 region 也是 `prod_*`，会被误判成星铁。
 * @param {string} [region] 区服标识（旧数据回退用）
 * @param {string} [game] 条目里显式记录的游戏
 * @returns {string}
 */
export function gameOfRegion (region = '', game = '') {
  if (GAME_MAP[game]) return game
  return /^prod_/.test(String(region)) ? 'sr' : 'gs'
}

const hasStoken = entry => typeof entry?.stoken === 'string' && entry.stoken.trim().length > 0

export const canExchangeStoken = v => hasStoken(v) && /^v2_\S/.test(v.stoken) &&
  typeof v.mid === 'string' && !!v.mid.trim()

// 只返回部分角色时，旧角色的票仍在。优先匹配本次登录的 ltoken，不拼接不同记录。
export function preferredStoken (entries, ck = '') {
  const ltoken = /(?:^|;)\s*ltoken(?:_v2)?=([^;]+)/.exec(ck)?.[1]?.trim()
  return (ltoken && entries.find(v => canExchangeStoken(v) && v.ltoken === ltoken)) ||
    entries.find(canExchangeStoken) || entries.find(hasStoken) || entries[0]
}

// UID 只在游戏内唯一。已知米游社账号时，任何候选凭证都必须属于该账号。
export function selectStoken (data, { game, uid, stuid } = {}) {
  const account = String(stuid || '')
  const entries = Object.entries(data || {}).filter(([, v]) =>
    v && (!account || String(v.stuid || '') === account))
  if (uid) {
    // 先定角色再选票。明确游戏的角色即使缺票，也不能借其他账号的同号旧票。
    const matches = entries.filter(([key, v]) =>
      String(v.uid || key) === String(uid) && (!game || gameOfRegion(v.region, v.game) === game)
    ).map(([, v]) => v)
    const explicit = matches.filter(v => game && v.game === game)
    const roles = explicit.length ? explicit : matches
    if (!account && roles.length > 1) {
      const owner = String(roles[0].stuid || '')
      if (!owner || roles.some(v => String(v.stuid || '') !== owner)) return undefined
    }
    const exact = preferredStoken(roles.filter(hasStoken))
    if (exact) return exact
  }
  return account ? preferredStoken(entries.map(([, v]) => v).filter(hasStoken)) : undefined
}

class StokenStore {
  /** 通用 YAML 读取 */
  getfileYaml (path, name) {
    this.cpCfg('config', 'config')
    return YAML.parse(
      fs.readFileSync(path + name + '.yaml', 'utf8')
    )
  }

  /** 首次启动复制默认配置 */
  cpCfg (app, name) {
    if (!fs.existsSync(`./plugins/${plugin}/config`)) {
      fs.mkdirSync(`./plugins/${plugin}/config`)
    }
    const set = `./plugins/${plugin}/config/${name}.yaml`
    if (!fs.existsSync(set)) {
      fs.copyFileSync(`./plugins/${plugin}/defSet/${app}/${name}.yaml`, set)
    }
  }

  /** 读取单个用户的 stoken（自有优先，未命中回退其他插件）
   *  @param {string} userId QQ 或平台 ID
   *  @returns {Promise<object>} 形如 `{ [uid]: { stuid, stoken, ltoken, mid, uid } }`，未命中返回 `{}`
   */
  async getUserStoken (userId) {
    const hit = await this.getUserStokenWithSource(userId)
    return hit?.data || {}
  }

  /** 只读自有目录（不跨插件回退）
   *  离群体检要判「能删的 SK」：外部目录属别人的插件，只读不删，也不算进来。
   *  @param {string} userId
   *  @returns {object} 形如 `{ [uid]: {...} }`，没有则 `{}`
   */
  getOwnStoken (userId, options) {
    return readStokenFile(`${stokenDir()}${userId}.yaml`, options) || {}
  }

  // 只检查该 QQ 的外部副本，不能因自有文件存在而跳过下一来源。
  assertNoExternalCopy (userId, stuid) {
    if (process.env.AXIU_STOKEN_DIR && !process.env.AXIU_STOKEN_FALLBACK) return
    for (const { id, dir } of externalStokenDirs()) {
      let data
      try {
        data = readStokenFile(`${dir}${userId}.yaml`, { forUpdate: true })
      } catch {
        throw new Error(`无法检查 ${id} 的 SK，已停止删除，请先核对来源文件`)
      }
      if (selectStoken(data, { stuid })) {
        throw new Error(`该账号在 ${id} 中还有 SK，请先在来源插件中按账号清理。本次未删除 SK 或 CK`)
      }
    }
  }

  /** 读取单个用户的 stoken 并给出命中来源
   *
   *  Axiu 自己的目录**永远优先**：同一个人只可能在自有目录里有完整数据（含 mid / ltoken），
   *  外部目录没有可比性，所以不做「谁新用谁」的合并，命中即返回。
   *  外部来源只读不写——往别人的插件目录落凭据属于越权。
   *
   *  @param {string} userId
   *  @returns {Promise<{data: object, source: string}|null>}
   */
  async getUserStokenWithSource (userId) {
    const own = readStokenFile(`${stokenDir()}${userId}.yaml`)
    if (own) return { data: own, source: 'axiu' }

    // 测试重定向（AXIU_STOKEN_DIR）下不跨插件回退，避免套件读到机器上的真实数据；
    // 需要验证回退链路时用 AXIU_STOKEN_FALLBACK 显式指定目录
    if (process.env.AXIU_STOKEN_DIR && !process.env.AXIU_STOKEN_FALLBACK) return null

    for (const item of externalStokenDirs()) {
      const data = readStokenFile(`${item.dir}${userId}.yaml`)
      if (!data) continue
      logger?.info(`[Axiu-Plugin] stoken 来源: ${item.id}（QQ=${userId}）`)
      return { data, source: item.id }
    }
    return null
  }

  /** 读取外部目录里的全部 stoken（xiaoyao / xhh 等，只读）
   *
   *  CK 刷新按 stuid 找 stoken 时不能只看自有目录：用 xiaoyao 扫码登录的用户，
   *  sk 存在对方目录里，只看自有目录会「找不到 stoken」而不刷新。
   *  @param {{withOwner?: boolean}} [options] 需要按文件归属选票时返回 { userId, data }
   *  @returns {Promise<object[]>} 默认每项形如 `{ [uid]: {...} }`
   */
  async getExternalStokens ({ withOwner = false } = {}) {
    // 测试重定向（AXIU_STOKEN_DIR）下不跨插件读，避免套件读到机器上的真实数据
    if (process.env.AXIU_STOKEN_DIR && !process.env.AXIU_STOKEN_FALLBACK) return []

    const out = []
    for (const item of externalStokenDirs()) {
      const dir = item.dir
      let files = []
      try {
        if (!fs.existsSync(dir)) continue
        files = fs.readdirSync(dir).filter(name => name.endsWith('.yaml'))
      } catch {
        continue
      }
      for (const name of files) {
        const data = readStokenFile(`${dir}${name}`)
        if (data) out.push(withOwner ? { userId: name.slice(0, -5), data } : data)
      }
    }
    return out
  }

  /** 读取全部用户绑定的 stoken
   *
   *  单个文件读坏/写坏只丢这一条：以前这里直接 `YAML.parse` 且没有逐文件兜底，
   *  一个坏文件会让整轮查找抛错，连带 `findStokenByLtuid` 放弃外部目录，
   *  表现成「所有人 CK 到期都不再自动续」。
   *  @param {{withOwner?: boolean}} [options] 需要按文件归属选票时返回 { userId, data }
   *  @returns {Promise<object[]>}
   */
  async getBingStoken ({ withOwner = false } = {}) {
    const ck = []
    const dir = stokenDir()
    if (!fs.existsSync(dir)) return ck
    const files = fs.readdirSync(dir).filter(file => file.endsWith('.yaml'))
    for (const name of files) {
      const data = readStokenFile(`${dir}${name}`)
      if (data) ck.push(withOwner ? { userId: name.slice(0, -5), data } : data)
    }
    return ck
  }

  /** 读取单个用户的 cookie（主账号） */
  getBingCookie (userId) {
    const file = `./data/MysCookie/${userId}.yaml`
    try {
      let ck = fs.readFileSync(file, 'utf-8')
      ck = YAML.parse(ck)
      for (const item in ck) {
        if (!ck[item].isMain) continue
        const login_ticket = ck[item]?.login_ticket
        ck = ck[item].ck
        return { ck, item, login_ticket }
      }
    } catch (error) {
      return {}
    }
  }

  /** 保存/合并 stoken 数据
   *  同步 read-modify-write：事件循环内不交错，避免回调式 fs.exists 下
   *  首绑多角色（原神+星铁并发保存）时前一次写入被空文件初始化截断的丢数据竞态
   *  权限：目录 0700 / 文件 0600，仅 Bot 运行用户可读（stoken 为高权限凭据）
   */
  saveBingStoken (userId, data, { login = false } = {}) {
    const file = `${stokenDir()}${userId}.yaml`
    if (pendingDeletes.has(file)) throw new Error('SK 删除尚未完成，请稍后重试')
    if (lodash.isEmpty(data)) {
      fs.existsSync(file) && fs.unlinkSync(file)
      return
    }
    // 确保目录存在（0700）
    const dir = stokenDir()
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 })

    const merged = { ...readStokenFile(file, { forUpdate: true }) }
    for (const [key, entry] of Object.entries(data)) {
      const current = merged[key]
      if (Object.hasOwn(merged, key) && (!entry?.stuid ||
        String(current?.stuid || '') !== String(entry.stuid) ||
        String(current?.uid || key) !== String(entry.uid || key) ||
        gameOfRegion(current?.region, current?.game) !== gameOfRegion(entry.region, entry.game))) {
        throw new Error('SK 记录归属冲突，已保留原文件')
      }
      // 旧版本可能同时写过纯键与复合键。只在新票确认同一账号、同一角色时去重。
      if (entry?.game && entry.uid && entry.stuid) {
        for (const [oldKey, old] of Object.entries(merged)) {
          if (oldKey !== key && String(old?.uid || oldKey) === String(entry.uid) &&
            String(old?.stuid) === String(entry.stuid) && gameOfRegion(old.region, old.game) === entry.game) {
            delete merged[oldKey]
          }
        }
      }
      merged[key] = entry
    }
    // 查角色可能只返回部分游戏。登录票属于账号，旧角色仍应使用本次完整的票。
    if (login) {
      const ticket = Object.values(data)[0]
      if (canExchangeStoken(ticket) && ticket.stuid && ticket.ltoken) {
        const { stoken, mid, ltoken } = ticket
        for (const row of Object.values(merged)) {
          if (String(row?.stuid) === String(ticket.stuid)) Object.assign(row, { stoken, mid, ltoken })
        }
      }
    }
    this.writeStokenFile(file, merged)
  }

  writeStokenFile (file, merged) {
    this.writeRaw(file, YAML.stringify(merged))
  }

  writeRaw (file, raw) {
    const temp = `${file}.${process.pid}.tmp`
    try {
      fs.writeFileSync(temp, raw, { encoding: 'utf8', mode: 0o600 })
      fs.renameSync(temp, file)
    } finally {
      fs.rmSync(temp, { force: true })
    }
  }

  /** 所有账号在同一事务解绑，任取其一即可判断提交结果。硬链接保留原文件及权限。 */
  async removeWithAccounts (userId, ltuid, remove, unlinkAccounts) {
    const file = `${stokenDir()}${userId}.yaml`
    if (!/^[1-9]\d*$/.test(ltuid) || pendingDeletes.has(file)) throw new Error('无法确认账号状态，已停止删除')
    const undo = `${file}.${ltuid}.pending`
    const before = fs.readFileSync(file)
    let linked = false
    try {
      await unlinkAccounts(() => {
        if (pendingDeletes.has(file) || !fs.readFileSync(file).equals(before)) throw new Error('SK 已变更，请重新查看账号列表')
        try {
          fs.linkSync(file, undo)
          linked = true
        } catch {
          throw new Error('无法保留 SK 回滚文件，已停止删除并保留 CK，请检查目录权限和硬链接支持')
        }
        try { remove() } finally { pendingDeletes.add(file) }
      })
    } catch (error) {
      if (linked) this.finishRemoval(file, undo, true)
      throw error
    }
    if (linked) this.finishRemoval(file, undo, false)
  }

  finishRemoval (file, undo, restore) {
    try {
      // 删除尚未开始时两个名字仍指向同一文件，rename 不会移除另一个名字。
      if (restore && (!fs.existsSync(file) || !fs.readFileSync(file).equals(fs.readFileSync(undo)))) {
        fs.renameSync(undo, file)
      } else fs.rmSync(undo)
      pendingDeletes.delete(file)
    } catch {
      pendingDeletes.add(file)
      throw new Error('SK 变更待恢复，请联系管理员核对账号并重启，暂勿重复操作')
    }
  }

  /** 数据库初始化后核对中断的删除。已提交时只能清除备份，不能恢复旧凭据。 */
  async recoverRemovals (loadBindings) {
    if (process.env.AXIU_DB_STORAGE && !process.env.AXIU_STOKEN_DIR) return
    const dir = stokenDir()
    if (!fs.existsSync(dir)) return
    for (const name of fs.readdirSync(dir)) {
      const match = /^(.+)\.yaml\.([1-9]\d*)\.pending$/.exec(name)
      if (!match) continue
      const [, qq, ltuid] = match
      const file = `${dir}${qq}.yaml`
      pendingDeletes.add(file)
      try {
        const bindings = await loadBindings(qq)
        if (!bindings) throw new Error('用户记录缺失')
        this.finishRemoval(file, dir + name, bindings.includes(ltuid))
      } catch {
        logger.error('[Axiu-Plugin] SK 删除恢复未完成，请核对 stoken 目录的 pending 文件和数据库归属')
      }
    }
  }

  /**
   * 删除单个账号的 stoken 条目（按 stuid + UID 定位，同账号的多个角色条目一并删除）
   *
   * 跨游戏 UID 撞号时文件里会同时存在纯 UID 键与 `<game>:<uid>` 复合键，
   * 只凭 uid 可能命中另一个账号的条目，因此调用方应传 stuid（旧调用不传时按 uid 兜底）。
   * @param {string} userId - QQ 号
   * @param {string|number} uid - 游戏 UID
   * @param {string|number} [stuid] - 米游社账号 stuid（ltuid）
   * @returns {boolean} 是否删除了条目
   */
  deleteStokenEntry (userId, uid, stuid = '') {
    const file = `${stokenDir()}${userId}.yaml`
    if (pendingDeletes.has(file)) return false
    try {
      if (!fs.existsSync(file)) return false
      const ck = readStokenFile(file, { forUpdate: true })
      if (!ck) return false
      let target
      if (stuid !== '') {
        if (!stuid) return false
        target = selectStoken(ck, { stuid, uid })
      } else {
        // 旧调用缺少账号标记时，纯键也没有优先权。
        target = selectStoken(ck, { uid })
      }
      if (!hasStoken(target)) return false
      const targetStuid = String(target.stuid || '')
      // 仅当双方都是无账号标记的旧条目时才按票值归组。
      for (const key of Object.keys(ck)) {
        if (String(ck[key]?.stuid || '') !== targetStuid) continue
        if (targetStuid || ck[key]?.stoken === target.stoken) delete ck[key]
      }
      if (Object.keys(ck).length === 0) {
        fs.unlinkSync(file)
      } else {
        this.writeStokenFile(file, ck)
      }
      return true
    } catch {
      return false
    }
  }
}

export default new StokenStore()
