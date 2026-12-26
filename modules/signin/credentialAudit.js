/**
 * 离群凭证体检 —— 名下有 SK / CK，但 QQ 既不在任何机器人群、也不是 Bot 好友
 *
 * 只在定时批量签到拿到签到范围后顺手扫一遍（纯读库 + 判文件存在，不发请求），
 * 结果交给批量层写进主人报告；清理永远由主人手动命令触发，不自动删。
 *
 * 清理范围只有凭据：自有目录的 SK 文件与名下 CK（MysUser 行 + Users.ltuids）；
 * Users 行与手动登记的 UID（`_games`）保留——delMysUser() 只动 ltuids，天然不碰它们。
 * 外部插件的 SK 目录（xiaoyao / xhh）只读，不删。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import stokenStore from '../../model/stokenStore.js'
import NoteUser from '../../model/mys/NoteUser.js'
import { LOG_PREFIX } from '../../components/constants.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

/** 数据目录（`AXIU_DATA_DIR` 供回归套件重定向，生产不设） */
export function dataDir () {
  return process.env.AXIU_DATA_DIR || path.join(__dirname, '..', '..', 'data')
}

/** 保留名单文件 */
export function keepFile () {
  return path.join(dataDir(), 'credential-keep.json')
}

/**
 * 只有文件不存在时才使用空名单。任何条目损坏都不能在下一次保存时静默丢掉。
 * @returns {Object<string, object>|null} 读取失败时返回 null，禁止体检和改写。
 */
export function readKeep () {
  try {
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(keepFile()))
    const map = JSON.parse(raw)
    if (!map || typeof map !== 'object' || Array.isArray(map)) return null
    for (const [qq, meta] of Object.entries(map)) {
      if (!/^\d{5,12}$/.test(qq) || !meta || typeof meta !== 'object' || Array.isArray(meta)) return null
    }
    return map
  } catch (err) {
    return err.code === 'ENOENT' ? {} : null
  }
}

/**
 * 原子写保留名单
 * @param {Object<string, object>} map
 */
function saveKeep (map) {
  const dir = dataDir()
  fs.mkdirSync(dir, { recursive: true })
  const temp = `${keepFile()}.${process.pid}.tmp`
  try {
    fs.writeFileSync(temp, JSON.stringify(map, null, 2), 'utf8')
    fs.renameSync(temp, keepFile())
  } finally {
    fs.rmSync(temp, { force: true })
  }
}

/**
 * 加入保留名单
 * @param {string|number} qq
 * @returns {Object<string, object>|null} 更新后的名单，原件读取失败时返回 null
 */
export function addKeep (qq) {
  const map = readKeep()
  if (!map) return null
  map[String(qq)] = { at: new Date().toISOString() }
  saveKeep(map)
  return map
}

/**
 * 移出保留名单
 * @param {string|number} qq
 * @returns {Object<string, object>|null} 更新后的名单，原件读取失败时返回 null
 */
export function removeKeep (qq) {
  const map = readKeep()
  if (!map) return null
  delete map[String(qq)]
  saveKeep(map)
  return map
}

/** 默认的全量用户遍历（与签到同一来源） */
async function defaultListUsers (fn) {
  await NoteUser.forEach(user => fn(user))
}

/**
 * 一个 QQ 名下的账号集合：自有 SK 的 stuid ∪ CK 的 ltuid（同一账号两边都有时算一个）
 * @param {object} user NoteUser 实例
 * @param {object} own 自有目录的 stoken 数据
 * @returns {{stuids: Set<string>, ltuids: string[], accounts: number}}
 */
function accountIds (user, own) {
  const stuids = new Set(Object.values(own || {}).map(item => String(item?.stuid || '')).filter(Boolean))
  const ltuids = Object.keys(user?.mysUsers || {}).filter(Boolean)
  const all = new Set([...stuids, ...ltuids.map(String)])
  return { stuids, ltuids, accounts: all.size }
}

/**
 * 扫离群凭证
 *
 * @param {Set<string>|null} reachable 签到范围（群成员 ∪ 好友）；为空表示范围不可信，直接放弃
 * @param {{listUsers?: Function}} [options] listUsers 注入用（测试替身）
 * @returns {Promise<{ok: boolean, reason?: string, list: object[], users: number, accounts: number, withCredentials: number}>}
 */
export async function scanOrphans (reachable, { listUsers = defaultListUsers } = {}) {
  if (!reachable?.size) return { ok: false, reason: 'no-scope', list: [], users: 0, accounts: 0, withCredentials: 0 }
  const keep = readKeep()
  if (!keep) return { ok: false, reason: 'keep-unavailable', list: [], users: 0, accounts: 0, withCredentials: 0 }
  const list = []
  let withCredentials = 0
  await listUsers(async user => {
    const qq = String(user?.qq ?? '')
    if (!qq) return
    const own = stokenStore.getOwnStoken(qq)
    const ids = accountIds(user, own)
    if (!ids.accounts) return
    withCredentials++
    if (reachable.has(qq) || keep[qq]) return
    // 确认时分别核对 SK 和 CK 的账号身份，换绑后的账号数可能完全相同。
    list.push({
      qq, sk: ids.stuids.size, ck: ids.ltuids.length, accounts: ids.accounts,
      stuids: [...ids.stuids].sort(), ltuids: ids.ltuids.sort()
    })
  })
  list.sort((a, b) => a.qq.localeCompare(b.qq))
  return {
    ok: true,
    list,
    users: list.length,
    accounts: list.reduce((n, item) => n + item.accounts, 0),
    withCredentials
  }
}

/**
 * 清理一批离群用户的凭据（SK 文件 + CK 账号），保留 Users 行与手动 UID
 *
 * @param {string[]} qqs
 * @param {{loadUser?: Function}} [options] loadUser 注入用（测试替身）
 * @returns {Promise<{users: number, accounts: number, done: object[]}>}
 */
export async function purgeOrphans (qqs = [], { loadUser = qq => NoteUser.create(qq) } = {}) {
  const done = []
  for (const raw of qqs) {
    const qq = String(raw)
    const user = await loadUser(qq)
    const own = stokenStore.getOwnStoken(qq, { forUpdate: true })
    if (Object.values(own).some(entry => !entry?.stuid)) throw new Error('存在无法确认归属的 SK，请先核对账号')
    const ids = accountIds(user, own)
    if (!ids.accounts) continue
    const remove = () => stokenStore.saveBingStoken(qq, {})
    if (!ids.ltuids.length) remove()
    else if (!Object.keys(own).length) await user.delMysUsers(ids.ltuids)
    else await stokenStore.removeWithAccounts(qq, ids.ltuids[0], remove, beforeCommit => user.delMysUsers(ids.ltuids, beforeCommit))
    done.push({ qq, accounts: ids.accounts })
    logger?.mark(`${LOG_PREFIX}[签到][清理] qq=${qq} SK=${ids.stuids.size} CK=${ids.ltuids.length} accounts=${ids.accounts}`)
  }
  return {
    users: done.length,
    accounts: done.reduce((n, item) => n + item.accounts, 0),
    done
  }
}
