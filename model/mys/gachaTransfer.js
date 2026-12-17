/**
 * 抽卡记录导入导出 — 文件与网络 IO，格式转换交给 gachaUigf
 *
 * 路径与 genshin 一致：`<data>/gachaJson/<qq>/<uid>/`、`<data>/srJson/<qq>/<uid>/`；
 * 导出文件写在同一目录（`<uid>.json`），由命令层发送后删除；UIGF 物品字典缓存在 `<data>/uigf/`。
 * 测试用 AXIU_GACHA_DIR 指向临时目录，生产不设该变量。
 */
import fs from 'node:fs'
import path from 'node:path'
import fetch from 'node-fetch'
import GachaStore from './gachaStore.js'
import { isSavedSrDraw, mergeSrDetails, readSrSyncTime } from '../srGacha.js'
import { parseImport, buildExport, groupByPool, poolsOf } from './gachaUigf.js'
import { mergeRecords } from '../../components/gachaUtils.js'
import { LOG_PREFIX } from '../../components/constants.js'

/** 物品 id 字典（UIGF 官方接口，按游戏区分） */
const DICT_URL = {
  gs: 'https://api.uigf.org/dict/genshin/chs.json',
  sr: 'https://api.uigf.org/dict/starrail/chs.json'
}

/** 字典缓存有效期：过期后重新下载，下载失败沿用旧缓存 */
const DICT_TTL_MS = 7 * 24 * 3600 * 1000

/** 官方模拟器配置表：导入只有 item_id 的文件时用它补齐名称与类型 */
const ITEM_CONFIG = {
  gs: {
    url: 'https://api-takumi.mihoyo.com/event/platsimulator/config?gids=2&game=hk4e',
    roles: 'all_avatar',
    weapons: 'all_weapon',
    rank: 'level',
    roleItem: '角色',
    weaponItem: '武器',
    roleIdLength: 8
  },
  sr: {
    url: 'https://api-takumi.mihoyo.com/event/rpgsimulator/config?game=hkrpg',
    roles: 'avatar',
    weapons: 'equipment',
    rank: 'rarity',
    roleItem: '角色',
    weaponItem: '光锥',
    roleIdLength: 4
  }
}

/** 数据根目录 */
function dataRoot () {
  return process.env.AXIU_GACHA_DIR || './data'
}

/** 各池的「主文件」：用来判断该 UID 是否有记录（与 genshin 一致取角色池） */
function mainPoolFile (game) {
  return game === 'sr' ? '11.json' : '301.json'
}

/**
 * 解析要导出的 UID：命令内 UID → 当前绑定 UID → 数据目录里最近写入的 UID
 * @param {object} param
 * @param {'gs'|'sr'} param.game 游戏
 * @param {string} param.qq 用户 QQ
 * @param {string} [param.uid] 命令/消息里带的 UID
 * @param {string} [param.boundUid] 当前绑定 UID
 * @returns {string|false} 有记录可导出的 UID；没有返回 false
 */
export function resolveGachaUid ({ game, qq, uid, boundUid }) {
  const dir = new GachaStore({ user_id: qq, isSr: game === 'sr' }).path
  if (!fs.existsSync(dir)) return false

  const main = mainPoolFile(game)
  const uids = fs.readdirSync(dir).filter(item => {
    try {
      return fs.statSync(path.join(dir, item, main)).isFile()
    } catch {
      return false
    }
  })
  if (!uids.length) return false

  const want = String(uid || boundUid || '')
  if (want && uids.includes(want)) return want

  // 绑定 UID 没有记录时，取最近更新的那个（与 genshin 取 mtime 最大者一致）
  return uids
    .map(item => ({ item, mtime: fs.statSync(path.join(dir, item, main)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)[0].item
}

/**
 * 读取物品 id 字典（缺失或过期时下载；下载失败沿用旧缓存，无缓存返回空表）
 * @param {'gs'|'sr'} game 游戏
 * @returns {Promise<Record<string, string|number>>} 物品名 → item_id
 */
export async function loadItemIds (game) {
  const file = path.join(dataRoot(), 'uigf', `${game}.json`)
  const cached = fs.existsSync(file)
  if (!cached || Date.now() - fs.statSync(file).mtimeMs > DICT_TTL_MS) {
    try {
      const res = await fetch(DICT_URL[game])
      if (res?.ok) {
        const text = await res.text()
        JSON.parse(text) // 坏内容不落盘，避免下次读到残缺字典
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, text)
      }
    } catch (err) {
      logger?.warn(`${LOG_PREFIX}[抽卡] 物品字典下载失败: ${err.message}`)
    }
  }
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return {}
  }
}

/**
 * 导出抽卡记录
 * @param {object} param
 * @param {'gs'|'sr'} param.game 游戏
 * @param {string} param.qq 用户 QQ
 * @param {string} param.uid 要导出的 UID
 * @param {'v4'|'v2'} [param.version] 导出标准版本
 * @param {string} [param.app] 导出应用名
 * @param {string} [param.appVersion] 导出应用版本
 * @returns {Promise<{ok: true, file: string, name: string, count: number}|{ok: false, reason: string}>}
 */
export async function exportGacha ({ game, qq, uid, version = 'v4', app = 'Axiu-Plugin', appVersion = '' }) {
  const store = new GachaStore({ user_id: qq, isSr: game === 'sr' })
  store.uid = String(uid)

  const records = []
  for (const pool of poolsOf(game)) {
    store.type = pool.type
    records.push(...store.readJson().list)
  }
  if (!records.length) return { ok: false, reason: '暂无抽卡记录' }

  const itemIds = await loadItemIds(game)
  const data = buildExport({ game, uid: store.uid, records, version, app, appVersion, itemIds })

  store.creatFile()
  const file = path.join(store.path, store.uid, `${store.uid}.json`)
  fs.writeFileSync(file, JSON.stringify(data, '', '\t'))
  return { ok: true, file, name: `${store.uid}.json`, count: records.length }
}

/**
 * 导入抽卡记录（与本地记录按 id 合并，不覆盖本地已有记录）
 * @param {object} param
 * @param {string} param.qq 用户 QQ
 * @param {object} param.json 文件内容
 * @returns {Promise<object>} 成功：`{ok: true, game, uid, pools, skipped, count}`；失败：`{ok: false, reason}`
 */
export async function importGacha ({ qq, json }) {
  const parsed = parseImport(json)
  if (!parsed.ok) return parsed

  // 游戏以文件内容为准：群聊/私聊发文件时第二条消息拿不到命令前缀
  const { game, uid } = parsed
  const store = new GachaStore({ user_id: qq, isSr: game === 'sr' })
  store.uid = uid

  const syncedAt = game === 'sr' ? readSrSyncTime(path.join(store.path, uid)) : ''
  const list = await fillItemMeta(game, parsed.list)
  const { groups, skipped } = groupByPool(list, game)
  // 文件格式检测只检查首行。写入任何池之前，确保所有待写明细都能按本地存档规则读回。
  if (game === 'sr' && Object.values(groups).some(rows => !rows.every(isSavedSrDraw))) {
    return { ok: false, reason: '星铁抽卡记录不完整，请检查物品 ID 或名称与星级。' }
  }

  const pools = []
  for (const pool of poolsOf(game)) {
    const incoming = groups[String(pool.type)]
    if (!incoming?.length) continue
    store.type = pool.type
    const local = store.readJson().list
    const merged = game === 'sr' ? mergeSrDetails(local, incoming, syncedAt) : mergeRecords(local, incoming)
    store.writeJson(merged)
    pools.push({
      type: pool.type,
      typeName: pool.typeName,
      added: merged.length - local.length,
      total: merged.length
    })
  }

  return { ok: true, game, uid, pools, skipped, count: list.length }
}

/**
 * 补齐记录的名字与类型（UIGF v4 只保证 item_id）
 * 仅在首条记录缺 name / item_type / rank_type 时才请求官方配置表
 */
async function fillItemMeta (game, list) {
  const first = list[0] || {}
  if (first.name && first.item_type && first.rank_type) return list

  const meta = ITEM_CONFIG[game]
  let data = null
  try {
    const res = await fetch(meta.url)
    if (res?.ok) data = (await res.json())?.data
  } catch (err) {
    logger?.warn(`${LOG_PREFIX}[抽卡] 获取物品配置失败: ${err.message}`)
  }
  if (!data) return list // 拿不到配置就按原字段导入，缺什么就是什么

  const byId = new Map()
  for (const [key, itemType] of [[meta.roles, meta.roleItem], [meta.weapons, meta.weaponItem]]) {
    for (const item of data[key] || []) {
      const id = String(item?.id ?? item?.item_id ?? '')
      if (id) byId.set(id, { name: item.name ?? item.item_name, itemType, rank: String(item[meta.rank] ?? '') })
    }
  }

  return list.map(record => {
    const id = String(record?.item_id ?? '')
    const hit = byId.get(id)
    if (hit) {
      return {
        ...record,
        name: record.name || hit.name,
        item_type: record.item_type || hit.itemType,
        rank_type: record.rank_type || hit.rank
      }
    }
    if (!record.item_type && id) {
      const itemType = id.length === meta.roleIdLength
        ? meta.roleItem
        : (id.length === 5 ? meta.weaponItem : '')
      if (itemType) return { ...record, item_type: itemType }
    }
    return record
  })
}

/**
 * 下载文件到本地（覆盖写）
 * @returns {Promise<boolean>} 是否成功
 */
export async function downloadToFile (url, dest) {
  try {
    const res = await fetch(url)
    if (!res?.ok) return false
    const buf = Buffer.from(await res.arrayBuffer())
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, buf)
    return true
  } catch (err) {
    logger?.warn(`${LOG_PREFIX}[抽卡] 下载导入文件失败: ${err.message}`)
    return false
  }
}

/** 导入文件的临时落点（与字典同目录，命令层负责删除） */
export function importFilePath (qq) {
  return path.join(dataRoot(), 'uigf', `import-${qq}-${Date.now()}.json`)
}

/** 归一化导入文件名：只留 basename，去掉路径分隔与非法字符 */
export function safeImportName (name, qq) {
  const fallback = `${qq}.json`
  const base = path.basename(String(name || '').trim())
  if (!base || base === '.' || base === '..') return fallback
  const safe = base.replace(/[\\/:*?"<>|]/g, '_')
  if (!safe) return fallback
  return path.extname(safe) ? safe : `${safe}.json`
}

/** 从消息正文里取第一个 http(s) 链接（去掉中文标点尾巴） */
export function urlFromMessage (msg) {
  if (typeof msg !== 'string') return ''
  return msg.match(/https?:\/\/[^\s]+/i)?.[0]?.replace(/[)>】」』"'，。！？；;]+$/g, '') || ''
}

/** 从下载链接推断文件名（优先 query 里的 filename，其次路径末段） */
export function nameFromUrl (url, fallback) {
  try {
    const parsed = new URL(url)
    for (const key of ['filename', 'fileName', 'name']) {
      const value = parsed.searchParams.get(key)
      if (value) return decodeURIComponent(value)
    }
    const base = decodeURIComponent(path.basename(parsed.pathname || ''))
    if (base) return base
  } catch {}
  return fallback
}
