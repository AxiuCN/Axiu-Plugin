/**
 * 云原神授权落盘
 *
 * 云原神的 combo_token 要由「网页登录会话」换出来（见 docs/模块-签到.md 8.4），
 * 一次扫码拿到的会话 cookie 存在 data/cloud/<QQ>.yaml，按米游社账号（stuid）分别记录。
 * 只在本插件内使用，不外发、不写别人的目录。
 */
import fs from 'node:fs'
import path from 'node:path'
import YAML from 'yaml'

const DEFAULT_DIR = './plugins/Axiu-Plugin/data/cloud/'

/** 数据目录（测试用 AXIU_CLOUD_DIR 重定向） */
export function cloudDir () {
  const dir = process.env.AXIU_CLOUD_DIR || DEFAULT_DIR
  // 云原神会话 cookie 与 stoken 同级敏感：仅 Bot 运行用户可读（对齐 model/stokenStore.js）
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  return dir
}

/** 某用户的存档路径 */
function fileOf (qq) {
  return path.join(cloudDir(), String(qq) + '.yaml')
}

/**
 * 清洗 cookie：按名去重（后者覆盖）、丢掉空值
 * @param {string} cookie
 * @returns {string}
 */
export function sanitizeCookie (cookie) {
  const map = new Map()
  for (const segment of String(cookie || '').split(';')) {
    const text = segment.trim()
    if (!text || !text.includes('=')) continue
    const cut = text.indexOf('=')
    const key = text.slice(0, cut).trim()
    const value = text.slice(cut + 1).trim()
    if (key && value) map.set(key, value)
  }
  return [...map.entries()].map(([key, value]) => key + '=' + value).join('; ')
}

/**
 * 读某用户的全部云原神授权
 * @param {string|number} qq
 * @returns {{[stuid: string]: {cookie: string, updatedAt: string}}}
 */
export function getAllCloudAuth (qq) {
  try {
    const file = fileOf(qq)
    if (!fs.existsSync(file)) return {}
    const data = YAML.parse(fs.readFileSync(file, 'utf8'))
    return data && typeof data === 'object' ? data : {}
  } catch (err) {
    logger?.warn('[Axiu-Plugin][云原神] 读取授权失败: ' + err.message)
    return {}
  }
}

/**
 * 取某账号的会话 cookie
 * @param {string|number} qq
 * @param {string} stuid 米游社账号 ID
 * @returns {string} 没授权返回空串
 */
export function getCloudCookie (qq, stuid) {
  const all = getAllCloudAuth(qq)
  return sanitizeCookie(all[String(stuid)]?.cookie || '')
}

/**
 * 保存授权
 * @param {string|number} qq
 * @param {string} stuid
 * @param {string} cookie 会话 cookie（只在本插件内使用）
 * @returns {boolean}
 */
export function saveCloudCookie (qq, stuid, cookie) {
  if (!stuid || !cookie) return false
  try {
    const all = getAllCloudAuth(qq)
    all[String(stuid)] = { cookie: sanitizeCookie(cookie), updatedAt: new Date().toISOString() }
    fs.writeFileSync(fileOf(qq), YAML.stringify(all), { encoding: 'utf8', mode: 0o600 })
    return true
  } catch (err) {
    logger?.error('[Axiu-Plugin][云原神] 保存授权失败: ' + err.message)
    return false
  }
}

/**
 * 删除某账号的授权
 * @param {string|number} qq
 * @param {string} stuid
 * @returns {boolean}
 */
export function removeCloudCookie (qq, stuid) {
  try {
    const all = getAllCloudAuth(qq)
    if (!all[String(stuid)]) return false
    delete all[String(stuid)]
    fs.writeFileSync(fileOf(qq), YAML.stringify(all), { encoding: 'utf8', mode: 0o600 })
    return true
  } catch (err) {
    logger?.error('[Axiu-Plugin][云原神] 删除授权失败: ' + err.message)
    return false
  }
}
/** 信封缓存的顶层键：与 stuid（纯数字）不冲突，老存档不用迁移 */
const TOKENS_KEY = 'tokens'

/**
 * 读缓存的服务号信封（`ai=..;ci=1;oi=..;ct=..;si=..;bi=..`）
 * @param {string|number} qq
 * @param {string} stuid 米游社账号 ID
 * @param {string} [game] 游戏键
 * @returns {string} 没有返回空串
 */
export function getCloudToken (qq, stuid, game = 'genshin') {
  if (!stuid) return ''
  const all = getAllCloudAuth(qq)
  const value = all?.[TOKENS_KEY]?.[String(stuid)]?.[game]?.value
  return typeof value === 'string' ? value : ''
}

/**
 * 保存信封
 *
 * 存完整信封而不是 combo_token：si 是本地算的，重算一次没有收益。
 * @param {string|number} qq
 * @param {string} stuid
 * @param {string} [game]
 * @param {string} token 信封
 * @returns {boolean}
 */
export function saveCloudToken (qq, stuid, game = 'genshin', token = '') {
  const value = String(token || '').trim()
  if (!stuid || !value) return false
  try {
    const all = getAllCloudAuth(qq)
    const tokens = all[TOKENS_KEY] && typeof all[TOKENS_KEY] === 'object' ? all[TOKENS_KEY] : {}
    const account = tokens[String(stuid)] && typeof tokens[String(stuid)] === 'object' ? tokens[String(stuid)] : {}
    tokens[String(stuid)] = { ...account, [game]: { value, updatedAt: new Date().toISOString() } }
    all[TOKENS_KEY] = tokens
    fs.writeFileSync(fileOf(qq), YAML.stringify(all), { encoding: 'utf8', mode: 0o600 })
    return true
  } catch (err) {
    logger?.error('[Axiu-Plugin][云原神] 保存信封失败: ' + err.message)
    return false
  }
}

/**
 * 删除某账号某游戏的缓存信封
 * @param {string|number} qq
 * @param {string} stuid
 * @param {string} [game]
 * @returns {boolean}
 */
export function removeCloudToken (qq, stuid, game = 'genshin') {
  try {
    const all = getAllCloudAuth(qq)
    const tokens = all?.[TOKENS_KEY]
    if (!tokens?.[String(stuid)]?.[game]) return false
    delete tokens[String(stuid)][game]
    if (!Object.keys(tokens[String(stuid)]).length) delete tokens[String(stuid)]
    if (Object.keys(tokens).length) all[TOKENS_KEY] = tokens
    else delete all[TOKENS_KEY]
    fs.writeFileSync(fileOf(qq), YAML.stringify(all), { encoding: 'utf8', mode: 0o600 })
    return true
  } catch (err) {
    logger?.error('[Axiu-Plugin][云原神] 删除信封失败: ' + err.message)
    return false
  }
}