/** stoken/cookie YAML 持久化 — 从 xiaoyao-cvs-plugin model/gsCfg.js 精简移植 */

import YAML from 'yaml'
import fs from 'node:fs'
import lodash from 'lodash'

const plugin = 'Axiu-Plugin'
const _path = process.cwd()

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
function readStokenFile (file) {
  try {
    const ck = YAML.parse(fs.readFileSync(file, 'utf8'))
    if (!ck || typeof ck !== 'object' || Array.isArray(ck)) return null
    // 旧格式：顶层就是单账号（含 uid + stoken）
    if (ck.uid && ck.stoken) return { [ck.uid]: ck }
    return Object.keys(ck).length > 0 ? ck : null
  } catch {
    return null
  }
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
   *  @returns {Promise<object[]>} 每项形如 `{ [uid]: {...} }`
   */
  async getExternalStokens () {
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
        if (data) out.push(data)
      }
    }
    return out
  }

  /** 读取全部用户绑定的 stoken
   *
   *  单个文件读坏/写坏只丢这一条：以前这里直接 `YAML.parse` 且没有逐文件兜底，
   *  一个坏文件会让整轮查找抛错，连带 `findStokenByLtuid` 放弃外部目录，
   *  表现成「所有人 CK 到期都不再自动续」。
   *  @returns {Promise<object[]>}
   */
  async getBingStoken () {
    const ck = []
    const dir = stokenDir()
    if (!fs.existsSync(dir)) return ck
    const files = fs.readdirSync(dir).filter(file => file.endsWith('.yaml'))
    for (const name of files) {
      const data = readStokenFile(`${dir}${name}`)
      if (data) ck.push(data)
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

  /** 扫码和数据库写入共用一次提交。覆盖前保留原文，数据库提交失败时精确还原。 */
  saveLogin (userId, entries) {
    const dir = stokenDir()
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    const file = `${dir}${userId}.yaml`
    const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
    const data = before ? YAML.parse(before) || {} : {}
    const merged = data.uid ? { [data.uid]: data } : data
    const write = text => {
      const temp = file + '.tmp'
      try {
        fs.writeFileSync(temp, text, { mode: 0o600 })
        fs.renameSync(temp, file)
      } finally {
        fs.rmSync(temp, { force: true })
      }
    }
    write(YAML.stringify({ ...merged, ...entries }))
    return () => before === null ? fs.unlinkSync(file) : write(before)
  }

  /** 保存/合并 stoken 数据
   *  同步 read-modify-write：事件循环内不交错，避免回调式 fs.exists 下
   *  首绑多角色（原神+星铁并发保存）时前一次写入被空文件初始化截断的丢数据竞态
   *  权限：目录 0700 / 文件 0600，仅 Bot 运行用户可读（stoken 为高权限凭据）
   */
  saveBingStoken (userId, data) {
    const file = `${stokenDir()}${userId}.yaml`
    if (lodash.isEmpty(data)) {
      fs.existsSync(file) && fs.unlinkSync(file)
      return
    }
    // 确保目录存在（0700）
    const dir = stokenDir()
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 })

    let ck = {}
    if (fs.existsSync(file)) {
      try {
        ck = YAML.parse(fs.readFileSync(file, 'utf8')) || {}
      } catch { ck = {} }
    }
    if (ck?.uid || Object.keys(ck).length === 0) {
      // 空文件/旧结构：整体写入新数据
      fs.writeFileSync(file, YAML.stringify(data), { encoding: 'utf8', mode: 0o600 })
    } else {
      // 对象合并后整体序列化（原实现 yaml + ck 字符串拼接会生成非法多文档 YAML，YAML.parse 只取首文档导致前序键丢失）
      Object.assign(ck, data)
      fs.writeFileSync(file, YAML.stringify(ck), { encoding: 'utf8', mode: 0o600 })
    }
  }

  /**
   * 删除单个 stoken 条目（按游戏 UID 定位，同 stoken 的多个 uid 一并删除）
   * @param {string} userId - QQ 号
   * @param {string|number} uid - 游戏 UID
   * @returns {boolean} 是否删除了条目
   */
  deleteStokenEntry (userId, uid) {
    const file = `${stokenDir()}${userId}.yaml`
    try {
      if (!fs.existsSync(file)) return false
      const ck = YAML.parse(fs.readFileSync(file, 'utf8')) || {}
      const target = ck[uid]
      if (!target?.stoken) return false
      // 同 stoken 的条目视为同一账号，一并删除
      for (const key of Object.keys(ck)) {
        if (ck[key]?.stoken === target.stoken) delete ck[key]
      }
      if (Object.keys(ck).length === 0) {
        fs.unlinkSync(file)
      } else {
        // 保持 0600 权限写出
        fs.writeFileSync(file, YAML.stringify(ck), { encoding: 'utf8', mode: 0o600 })
      }
      return true
    } catch {
      return false
    }
  }
}

export default new StokenStore()
