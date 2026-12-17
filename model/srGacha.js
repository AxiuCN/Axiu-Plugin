/** 星铁抽卡记录同步 — 参考荷花重制版（Lotus-ReFactor）starRailGacha
 *
 *  官方接口链路（不走 authkey，星铁外部 authkey 不可用）：
 *    1. badge login: POST api-takumi.mihoyo.com/common/badge/v1/login/account
 *       （cookie + uid/region/game_biz=hkrpg_cn）→ Set-Cookie e_hkrpg_token
 *    2. rpg_gacha_record: GET act-api-takumi.mihoyo.com/event/rpg_gacha_record/{brief|five_star_list|pool_stat}
 *       （cookie + badge_uid/badge_region + gacha_type，five_star_list 游标分页）
 *    3. 数据镜像成 genshin srJson 格式（data/srJson/{qq}/{uid}/{type}.json），
 *       使 genshin gcLog 查询/统计/渲染体系（*角色记录 等）直接可用
 *
 *  注意：官方小程序接口仅暴露五星列表 + 卡池统计 + 垫抽，无每抽明细——
 *        每抽全量需手动星铁 authkey 链接走 genshin 导入
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const pluginRoot = path.resolve(__dirname, '..')

const BADGE_LOGIN_URL = 'https://api-takumi.mihoyo.com/common/badge/v1/login/account'
const GACHA_API_ROOT = 'https://act-api-takumi.mihoyo.com/event/rpg_gacha_record'

/** 星铁卡池：外部枚举 → 游戏数值 gacha_type */
export const STAR_RAIL_GACHA_TYPES = Object.freeze({
  GachaType_AvatarUp: 11,
  GachaType_EquipmentUp: 12,
  GachaType_CollabAvatarUp: 21,
  GachaType_CollabEquipmentUp: 22,
  GachaType_Standard: 1,
  GachaType_Newbie: 2
})

const POOL_NAME = {
  11: '角色活动跃迁',
  12: '光锥活动跃迁',
  21: '联动角色跃迁',
  22: '联动光锥跃迁',
  1: '常驻跃迁',
  2: '新手跃迁'
}

/** genshin srJson 后缀（对应 genshin gachaLog srPool） */
const SR_POOL_TYPES = Object.freeze({ 11: 11, 12: 12, 21: 21, 22: 22, 1: 1, 2: 2 })

const DEFAULT_REQUEST_TIMEOUT = 30000
const DEFAULT_MAX_PAGES = 50
const DEFAULT_PAGE_DELAY = 0
const DEFAULT_POOL_DELAY = 300

export class StarRailGachaService {
  constructor (options = {}) {
    this.fetch = options.fetch || globalThis.fetch
    this.maxPages = Number(options.maxPages ?? DEFAULT_MAX_PAGES)
    this.pageDelayMs = Number(options.pageDelayMs ?? DEFAULT_PAGE_DELAY)
    this.poolDelayMs = Number(options.poolDelayMs ?? DEFAULT_POOL_DELAY)
    this.requestTimeoutMs = Number(options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT)
    this.sleep = options.sleep || (ms => new Promise(resolve => setTimeout(resolve, ms)))
  }

  /**
   * 用星铁账号 cookie 同步抽卡记录到本地 srJson
   * @param {object} param
   * @param {string|number} param.qq - QQ
   * @param {string|number} param.uid - 星铁 UID
   * @param {string} param.region - 星铁 region（prod_*）
   * @param {string} param.cookie - 账号 cookie（含 ltuid/ltoken/cookie_token）
   * @returns {Promise<{ok: boolean, uid: string, added: number, pools: Array}>}
   */
  async updateByCookie ({ qq, uid, region, cookie }) {
    if (!qq || !uid || !region || !cookie) {
      throw new Error('星铁 UID、region 和 cookie 均不能为空')
    }

    const jar = new CookieJar(cookie)
    await this.badgeLogin({ uid, region, jar })
    if (!jar.has('e_hkrpg_token')) {
      throw new Error('星铁活动登录未返回 e_hkrpg_token')
    }

    const context = {
      uid: String(uid),
      region: String(region),
      jar,
      deviceId: randomHex32()
    }

    const previous = readSrJson(qq, uid)
    let added = 0
    const poolResults = []
    const pending = new Map()

    const typeEntries = Object.entries(STAR_RAIL_GACHA_TYPES)
    for (const [index, [, type]] of typeEntries.entries()) {
      const prevPool = previous?.[type] ?? []

      const [poolStat, fiveStarPage] = await Promise.all([
        this.requestGacha('pool_stat', context, { gacha_type: type }).catch(() => null),
        this.fetchFiveStars(context, type)
      ])
      const fiveStars = fiveStarPage.records
      const cards = Array.isArray(poolStat?.cards) ? poolStat.cards.map(normalizeCard) : []
      const totalDraws = cards.reduce((sum, card) => sum + nonNegativeInt(card.total_count), 0)
      const pity = fiveStarPage.pity != null ? fiveStarPage.pity : undefined

      // 池级保护：该池已有导入的真实完整数据 → 只在其后（时间更新方向）追加新记录，不覆盖原数据
      if (!canRebuildPool(prevPool)) {
        const { records, added: addedInPool, order } = appendNewRecordsToGenuinePool({
          prevRecords: prevPool,
          totalDraws,
          fiveStars,
          pity,
          uid,
          type
        })
        if (records.length !== prevPool.length) pending.set(type, records)
        added += addedInPool

        poolResults.push({
          type,
          name: POOL_NAME[type] || String(type),
          merged: addedInPool > 0,
          kept: addedInPool === 0,
          added: addedInPool,
          total: countFiveStarRecords(records),
          totalDraws,
          // 合并后保持原文件方向，垫抽必须按同一方向数
          pity: pity != null ? pity : currentPity(records, order)
        })

        if (this.poolDelayMs > 0 && index < typeEntries.length - 1) {
          await this.sleep(this.poolDelayMs)
        }
        continue
      }

      const oldStars = prevPool.filter(r => r.rank_type === '5')
      const oldIds = new Set(oldStars.map(recordKey))
      const addedInPool = fiveStars.filter(item => !oldIds.has(recordKey(item))).length
      added += addedInPool

      // 构造 genshin srJson 每池记录（五星 + 占位补抽数）
      const records = buildMiaoPoolRecords({
        fiveStars,
        pity,
        totalDraws,
        uid,
        type,
        prevRecords: oldStars
      })
      pending.set(type, records)

      poolResults.push({
        type,
        name: POOL_NAME[type] || String(type),
        added: addedInPool,
        total: fiveStars.length,
        totalDraws,
        // buildMiaoPoolRecords 产出的就是「新在前」
        pity: pity != null ? pity : currentPity(records, 'newest')
      })

      if (this.poolDelayMs > 0 && index < typeEntries.length - 1) {
        await this.sleep(this.poolDelayMs)
      }
    }
    // 所有池读档、取数和合并都完成后才落盘，避免末池失败时前面的池已被替换。
    for (const [type, records] of pending) writeSrJson(qq, uid, type, records)
    writeSrJsonMetadata(qq, uid, region)

    return {
      ok: true,
      game: 'sr',
      source: 'cookie',
      uid: String(uid),
      added,
      pools: poolResults
    }
  }

  /** badge 登录：拿 e_hkrpg_token（Set-Cookie） */
  async badgeLogin ({ uid, region, jar }) {
    await this.requestJson(BADGE_LOGIN_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json, text/plain, */*',
        'Content-Type': 'application/json',
        Cookie: jar.header(),
        Origin: 'https://act.mihoyo.com',
        Referer: 'https://act.mihoyo.com/',
        'User-Agent': 'Mozilla/5.0 Axiu-StarRail-Gacha'
      },
      body: JSON.stringify({ uid: String(uid), region: String(region), game_biz: 'hkrpg_cn', lang: 'zh-cn' })
    }, jar)
  }

  /** 分页拉取指定池全部五星 */
  async fetchFiveStars (context, type) {
    const records = []
    let pity = null
    let cursor = null
    const seenCursors = new Set()
    for (let page = 1; page <= this.maxPages; page++) {
      const extra = { gacha_type: type }
      if (cursor) Object.assign(extra, cursor)
      const data = await this.requestGacha('five_star_list', context, extra)
      const list = Array.isArray(data?.list) ? data.list : []
      for (const raw of list) {
        if (!raw?.item) {
          if (pity === null) pity = nonNegativeInt(raw?.gacha_count)
          continue
        }
        records.push(normalizeFiveStar(raw))
      }
      if (!data?.has_more) break

      const versionId = String(data.version_id || '')
      const maxId = String(data.next_max_id || '')
      const key = `${versionId}:${maxId}`
      if (!versionId || !maxId || seenCursors.has(key)) {
        throw new Error(`星铁${POOL_NAME[type] || type}分页游标异常`)
      }
      seenCursors.add(key)
      cursor = { version_id: versionId, max_id: maxId }
      if (this.pageDelayMs > 0) await this.sleep(this.pageDelayMs)
      if (page === this.maxPages) throw new Error(`星铁${POOL_NAME[type] || type}分页超过上限`)
    }
    return { records, pity }
  }

  /** rpg_gacha_record 请求 */
  async requestGacha (endpoint, context, extra = {}) {
    const query = new URLSearchParams({
      badge_region: context.region,
      badge_uid: context.uid,
      game_biz: 'hkrpg_cn',
      region: context.region,
      uid: context.uid,
      ...extra
    })
    return this.requestJson(`${GACHA_API_ROOT}/${endpoint}?${query}`, {
      headers: {
        Accept: 'application/json, text/plain, */*',
        Cookie: context.jar.header(),
        Origin: 'https://act.mihoyo.com',
        Referer: 'https://act.mihoyo.com/sr/event/gt-aio/gacha-records/index.html',
        'User-Agent': 'Mozilla/5.0 Axiu-StarRail-Gacha',
        'x-rpc-device_id': context.deviceId,
        'x-rpc-jump_source': 'wechatmp',
        'x-rpc-platform': '4'
      }
    }, context.jar)
  }

  async requestJson (url, options, jar) {
    const requestOptions = { ...options }
    if (!requestOptions.signal && typeof AbortSignal?.timeout === 'function') {
      requestOptions.signal = AbortSignal.timeout(this.requestTimeoutMs)
    }
    let response
    try {
      response = await this.fetch(url, requestOptions)
    } catch (error) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
        throw new Error(`星铁抽卡接口请求超时（${this.requestTimeoutMs}ms）`)
      }
      throw error
    }
    jar?.update(response)
    const body = await response.json().catch(() => null)
    if (!response.ok || body?.retcode !== 0) {
      const error = new Error(body?.message || `HTTP ${response.status}`)
      error.retcode = body?.retcode
      error.response = body
      throw error
    }
    return body?.data || {}
  }
}

/** 简易 Cookie 容器（解析 + Set-Cookie 更新） */
class CookieJar {
  constructor (cookie = '') {
    this.values = new Map()
    for (const part of String(cookie).split(';')) {
      const index = part.indexOf('=')
      if (index > 0) this.values.set(part.slice(0, index).trim(), part.slice(index + 1).trim())
    }
  }

  has (key) { return this.values.has(key) }
  header () { return [...this.values].map(([key, value]) => `${key}=${value}`).join('; ') }

  update (response) {
    const setCookies = typeof response?.headers?.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response?.headers?.get?.('set-cookie')].filter(Boolean)
    for (const value of setCookies) {
      const pair = String(value).split(';', 1)[0]
      const index = pair.indexOf('=')
      if (index > 0) this.values.set(pair.slice(0, index).trim(), pair.slice(index + 1).trim())
    }
  }
}

// ==================== 数据归一化 ====================

function normalizeFiveStar (item = {}) {
  return {
    id: String(item.id || ''),
    uuid: String(item.uuid || ''),
    item: item.item || null,
    is_up: Boolean(item.is_up),
    got_item: item.got_item || null,
    gacha_count: nonNegativeInt(item.gacha_count)
  }
}

function normalizeCard (card = {}) {
  return {
    ...card,
    gacha_id: String(card.gacha_id || ''),
    total_count: nonNegativeInt(card.total_count),
    up_count: nonNegativeInt(card.up_count)
  }
}

function recordKey (item = {}) {
  return String(item.id || item.uuid || '')
}

function nonNegativeInt (value) {
  const number = Number(value)
  return Number.isInteger(number) && number > 0 ? number : 0
}

function randomHex32 () {
  let result = ''
  const chars = '0123456789abcdef'
  for (let i = 0; i < 32; i++) result += chars[Math.floor(Math.random() * 16)]
  return result
}

function isFiller (row) {
  return String(row.rank_type) === '3' && row.name === '占位记录' && /^(lotus|axiu)-\d+-/.test(row.id)
}

/** 仅重建本插件的三星占位和有 ID 的标准五星。无 ID 旧档、元数据不全的导入记录只追加。 */
function canRebuildPool (records) {
  return records.every(r => {
    if (String(r.rank_type) === '3') return isFiller(r)
    return r.rank_type === '5' && r.name && r.name !== '占位记录' && recordKey(r)
  })
}

// ==================== srJson 读写（genshin gcLog 兼容格式） ====================

function srJsonDir (qq, uid) {
  return path.join(process.cwd(), 'data', 'srJson', String(qq), String(uid))
}

export function isSavedSrDraw (row) {
  // UIGF 导入时物品表可能暂不可用，只有 item_id 没有星级和名称仍是有效存档。
  if (row?.item_id && row.id && row.time) return true
  return [3, 4, 5, '3', '4', '5'].includes(row?.rank_type) &&
    typeof row.name === 'string' && row.name.trim() !== ''
}

/** 同步、查询和导入导出共用。接受 UTF-8 BOM，拒绝损坏字节，避免带替代字符写回。 */
export function readSrPoolFile (file) {
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const records = JSON.parse(decoder.decode(fs.readFileSync(file)))
  if (!Array.isArray(records) || !records.every(isSavedSrDraw)) throw new Error('存档结构不完整')
  return records
}

/** 更新前先读完已有卡池。只有不存在的存档可以按空池处理。 */
export function readSrJson (qq, uid) {
  const dir = srJsonDir(qq, uid)
  const result = {}
  let files
  try {
    files = fs.readdirSync(dir)
  } catch (cause) {
    if (cause.code === 'ENOENT') return null
    throw new Error('无法读取星铁抽卡目录，已停止更新', { cause })
  }
  for (const file of files) {
    const match = file.match(/^(\d+)\.json$/)
    if (!match || !Object.hasOwn(SR_POOL_TYPES, match[1])) continue
    const type = match[1]
    try {
      result[type] = readSrPoolFile(path.join(dir, file))
    } catch (cause) {
      throw new Error(`无法读取${POOL_NAME[type]}的本地记录，已停止更新，请检查存档`, { cause })
    }
  }
  return result
}

/** 写入单池 srJson */
function writeSrJson (qq, uid, type, records) {
  const dir = srJsonDir(qq, uid)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, `${type}.json`), JSON.stringify(records, null, 2), 'utf8')
}

/** 记录小程序最近一次同步时间，供导入区分同步之后的新抽 */
function writeSrJsonMetadata (qq, uid, region) {
  const dir = srJsonDir(qq, uid)
  fs.mkdirSync(dir, { recursive: true })
  try {
    fs.writeFileSync(path.join(dir, '_meta.json'), JSON.stringify({
      source: 'mihoyo_star_rail_gacha_miniapp',
      region,
      updatedAt: new Date().toISOString()
    }, null, 2), 'utf8')
  } catch {}
}

// ==================== 星铁五星 + 占位 → genshin srJson 记录 ====================

/**
 * 构造 miao 兼容的星铁抽卡记录（每池）
 * 官方接口只有五星列表+垫抽+总抽数，无每抽明细：
 *   - 已保存的五星在前（保持历史），远端五星去重后追加
 *   - 当前垫抽 = 距离最近一次五星的抽数（five_star_list 的 gacha_count 或统计口径）
 * 记录字段对齐 genshin GachaLog 渲染所需（id/uid/name/item_type/rank_type/gacha_type/time）
 * @param {object} param
 * @param {Array} param.fiveStars - 远端五星（含 gacha_count）
 * @param {number} [param.pity] - 当前垫抽
 * @param {number} [param.totalDraws] - 池总抽数
 * @param {string|number} param.uid - 星铁 UID
 * @param {number} param.type - gacha_type
 * @param {Array} [param.prevRecords] - 已保存的该池记录（含占位）
 * @returns {Array} 记录数组（五星真实 + 占位补抽数）
 */
/** 历史 srJson 五星（平铺格式：name/item_type 直接在记录上，无 item 对象）归一化为统一结构 */
function normalizeHistoricalStar (r) {
  return {
    id: String(r?.id || r?.uuid || ''),
    uuid: String(r?.uuid || ''),
    item: r?.item || { name: r?.name, item_type: r?.item_type },
    is_up: Boolean(r?.is_up),
    got_item: r?.got_item || null,
    gacha_count: nonNegativeInt(r?.gacha_count),
    time: String(r?.time || '')
  }
}

/** 判断是否为角色（兼容官方 ItemType_Avatar 与已转换的「角色」） */
function isAvatarItem (item) {
  return item?.item_type === 'ItemType_Avatar' || item?.item_type === '角色'
}

/** 星铁记录时间基准偏移（米游社 time/id 时间戳均为 UTC+8 本地时间） */
const SR_TIME_OFFSET_SECONDS = 8 * 3600

/** 由 id 前 10 位 Unix 时间戳推导本地时间（UTC+8，格式与米游社 time 字段一致） */
function deriveTimeFromId (id) {
  const seconds = String(id || '').slice(0, 10)
  if (!/^\d{10}$/.test(seconds)) return ''
  return new Date((Number(seconds) + SR_TIME_OFFSET_SECONDS) * 1000).toISOString().replace('T', ' ').slice(0, 19)
}

/** 五星时间：优先显式 time，否则 id 前 10 位 Unix 时间戳，最后兜底 */
function fiveStarTime (record) {
  const explicit = String(record?.time || record?.legacy_time || '')
  if (explicit) return explicit
  return deriveTimeFromId(record?.id) || '1970-01-01 00:00:00'
}

/** 数字文本升序比较（先比长度再比字典序：抽卡 id 为 19 位，超出 Number 精度不能用减法） */
function compareNumericTextAsc (a, b) {
  const x = String(a ?? '')
  const y = String(b ?? '')
  if (x.length !== y.length) return x.length - y.length
  return x < y ? -1 : x > y ? 1 : 0
}

/** 数字/字符串混合降序（官方 id 数字随时间递增，大 = 新） */
function compareNumericTextDesc (a, b) {
  const aNum = /^\d+$/.test(a)
  const bNum = /^\d+$/.test(b)
  if (aNum && bNum) return compareNumericTextAsc(b, a)
  return String(b).localeCompare(String(a))
}

/** 记录时间（优先 time 字段，回退 id 前 10 位时间戳；无法解析返回空串） */
function recordTime (record) {
  const explicit = String(record?.time || '')
  if (explicit) return explicit
  return deriveTimeFromId(record?.id)
}

// 抽卡记录是 UTC+8 的本地时间。旧档可能没有同步元信息，仍按五星区间归并。
export function readSrSyncTime (dir) {
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(dir, '_meta.json'), 'utf8'))
    if (meta.source !== 'mihoyo_star_rail_gacha_miniapp') return ''
    return new Date(Date.parse(meta.updatedAt) + SR_TIME_OFFSET_SECONDS * 1000)
      .toISOString().replace('T', ' ').slice(0, 19)
  } catch {
    return ''
  }
}

/**
 * 小程序占位的时间可能和五星相同，ID 也不代表先后。先按本地顺序分出
 * 当前垫抽和每个五星之前的区间，再让新增逐抽明细在所属区间逐条替换占位。
 */
export function mergeSrDetails (local, incoming, syncedAt = '') {
  const saved = recordTime(local[0]) < recordTime(local.at(-1)) ? local.slice().reverse() : local
  const slots = new Map()
  const ids = new Set()
  let anchor = null
  for (const row of saved) {
    if (String(row.rank_type) === '5') anchor = row
    if (isFiller(row)) {
      if (!slots.has(anchor)) slots.set(anchor, [])
      slots.get(anchor).push(row)
    }
    if (recordKey(row)) ids.add(recordKey(row))
  }

  const updates = new Map(incoming.map(row => [recordKey(row) || row, row]))
  const newestFirst = (a, b) => recordTime(b).localeCompare(recordTime(a)) || compareNumericTextDesc(a.id, b.id)
  const fresh = [...updates.values()].filter(row => !ids.has(recordKey(row))).sort(newestFirst)

  // 同步后又出金时，原来的垫抽属于第一颗新增五星的间隔，不再是当前垫抽。
  if (slots.has(null)) {
    const latest = saved.find(row => String(row.rank_type) === '5')
    const next = fresh.findLast(row => String(row.rank_type) === '5' && (!latest || newestFirst(row, latest) < 0))
    if (next) {
      slots.set(next, slots.get(null))
      slots.delete(null)
    }
  }

  // 只归并真实记录。保留本地相对顺序与无 ID 的旧记录，相同 ID 的更新不再消耗占位。
  const merged = []
  anchor = null
  function insert (row) {
    merged.push(row)
    if (String(row.rank_type) === '5') {
      anchor = row
      return
    }
    const time = recordTime(row)
    if (!time || (syncedAt && time > syncedAt)) return
    if (['3', '4'].includes(String(row.rank_type)) && !isFiller(row)) slots.get(anchor)?.pop()
  }

  let i = 0
  for (const row of saved) {
    if (isFiller(row)) continue
    while (i < fresh.length && newestFirst(fresh[i], row) < 0) insert(fresh[i++])
    merged.push(row)
    if (String(row.rank_type) === '5') anchor = row
  }
  while (i < fresh.length) insert(fresh[i++])

  // 每个区间未被明细替代的占位仍紧随对应五星，当前垫抽放在最前面。
  const result = slots.get(null) ?? []
  for (const row of merged) {
    result.push(updates.get(recordKey(row)) ?? row)
    for (const filler of slots.get(row) ?? []) result.push(filler)
  }
  return result
}

/** 五星计数 */
function countFiveStarRecords (records) {
  return (Array.isArray(records) ? records : []).filter(r => String(r?.rank_type) === '5').length
}

/** 生成时间严格晚于基准的「现在」时间（保证再次更新时能被统计为已记录的垫抽）
 *  记录 time 与米游社抽卡时间同为 UTC+8 本地时间，此处按同一偏移生成：
 *  否则占位时间会比同批记录早 8 小时，再次同步时被判为「未记录」而重复追加
 */
function nextTailTime (records) {
  let max = ''
  for (const r of (Array.isArray(records) ? records : [])) {
    const t = recordTime(r)
    if (t > max) max = t
  }
  const nowStr = new Date(Date.now() + (SR_TIME_OFFSET_SECONDS + 1) * 1000)
    .toISOString().replace('T', ' ').slice(0, 19)
  return nowStr > max ? nowStr : max
}

/** 生成占位记录（id 带运行标记，避免与已有记录冲突） */
function buildFillerRecords (count, numericType, uid, time, tag) {
  const out = []
  for (let i = 0; i < Math.max(0, count); i++) {
    out.push({
      id: `axiu-${numericType}-${tag}-${i + 1}`,
      uid: String(uid),
      name: '占位记录',
      item_type: '光锥',
      rank_type: '3',
      gacha_type: String(numericType),
      time: time || '1970-01-01 00:00:00'
    })
  }
  return out
}

/**
 * 导入片段里已有五星时，只追加更新的五星会遗漏片段之前的间隔。
 * 只接受同源完整统计，并逐条核对原记录仍在且顺序不变，否则退回原追加逻辑。
 */
function completeSrFragment ({ existing, existingStars, fiveStars, pity, totalDraws, uid, type, order }) {
  if (!existingStars.length || !(totalDraws > existing.length) || pity == null) return null
  if (existing.some(row => !/^\d{10,}$/.test(row.id) || !['3', '4', '5'].includes(String(row.rank_type)))) return null
  if (fiveStars.some(star => !/^\d{10,}$/.test(star.id) || !star.gacha_count)) return null
  if (fiveStars.reduce((n, star) => n + star.gacha_count, pity) !== totalDraws) return null

  const byId = new Map(fiveStars.map(star => [recordKey(star), star]))
  if (byId.size !== fiveStars.length || existingStars.some(row => {
    const star = byId.get(recordKey(row))
    return !star || star.item?.name !== row.name || fiveStarTime(star) !== recordTime(row)
  })) return null

  const snapshot = buildMiaoPoolRecords({ fiveStars, pity, uid, type })
  const records = mergeSrDetails(snapshot, existing)
  if (records.length !== totalDraws) return null
  if (order === 'oldest') records.reverse()
  const original = new Set(existing)
  const kept = records.filter(row => original.has(row))
  if (kept.length !== existing.length || kept.some((row, i) => row !== existing[i])) return null
  return { records, added: fiveStars.length - existingStars.length, order }
}

/**
 * 在已有真实（导入）数据的池上追加新抽卡数据——不覆盖、不删除原记录
 *
 * 若同源的完整统计可验证，先补导入片段缺失的历史。其余情况下只追加以下内容：
 *   1. 当前垫抽占位（最新，位于数组最新方向）
 *   2. 新增五星（时间晚于原数据最新五星，且「名称 + 时间」未出现过）及其与上一个五星的间隔占位
 * 判定「新增」采用时间比较（两侧 id 均内嵌时间戳，格式一致），并用「名称+时间」去重，
 * 兼容导入数据与小程序数据 id 命名空间不同的情况。
 * 最旧的那个新增五星的间隔会扣除原数据中「最新五星之后已记录的抽数」，避免重复计数。
 *
 * @param {object} param
 * @param {Array} param.prevRecords - 该池已有记录（真实导入数据）
 * @param {Array} param.fiveStars - 接口返回五星（最新在前）
 * @param {number} [param.pity] - 当前垫抽
 * @param {number} [param.totalDraws] - 接口池总抽数
 * @param {string|number} param.uid - 星铁 UID
 * @param {number} param.type - gacha_type
 * @returns {{records: Array, added: number, order: string}} 合并后记录（保持原文件新旧方向）、新增五星数
 */
export function appendNewRecordsToGenuinePool ({ prevRecords = [], fiveStars = [], pity, totalDraws, uid, type } = {}) {
  const numericType = Number(type)
  const existing = (Array.isArray(prevRecords) ? prevRecords : []).filter(Boolean)
  if (existing.length === 0) return { records: existing, added: 0, order: 'newest' }

  const existingStars = existing.filter(r => String(r?.rank_type) === '5')

  // 文件时间方向：genshin 写入为新在前；兼容旧在前
  const order = recordTime(existing[0]) >= recordTime(existing[existing.length - 1]) ? 'newest' : 'oldest'

  const complete = completeSrFragment({ existing, existingStars, fiveStars, pity, totalDraws, uid, type, order })
  if (complete) return complete

  /** 同源数字 id（米游社抽卡 id 为时间戳前缀的长数字串），可精确表示抽取先后 */
  const isNumericId = (id) => /^\d{10,}$/.test(String(id || ''))

  /** 同一批记录内 a 是否比 b 更新：先比时间，同秒再比同源数字 id，最后退化为数组顺序 */
  const isNewerRecord = (a, ia, b, ib) => {
    const ta = recordTime(a)
    const tb = recordTime(b)
    if (ta !== tb) return ta > tb
    if (isNumericId(a?.id) && isNumericId(b?.id)) return compareNumericTextAsc(a.id, b.id) > 0
    if (ia >= 0 && ib >= 0) return order === 'newest' ? ia < ib : ia > ib
    return false
  }

  // 最新五星：十连同秒时不能只看 time，需借助同源 id 或数组顺序
  let newestFiveIdx = -1
  for (let i = 0; i < existing.length; i++) {
    if (String(existing[i]?.rank_type) !== '5') continue
    if (newestFiveIdx < 0 || isNewerRecord(existing[i], i, existing[newestFiveIdx], newestFiveIdx)) newestFiveIdx = i
  }
  const newestFive = newestFiveIdx >= 0 ? existing[newestFiveIdx] : null
  const newestFiveTime = newestFive ? recordTime(newestFive) : ''

  /** 本地记录 r 是否早于接口返回的新五星 c（先比时间，同秒再用同源数字 id 判定） */
  const isOlderThanStar = (r, c) => {
    const t = recordTime(r)
    if (t !== c.time) return t < c.time
    if (isNumericId(r?.id) && isNumericId(c.raw?.id)) return compareNumericTextAsc(r.id, c.raw.id) < 0
    return false
  }

  // 原数据中「最新五星之后已记录的抽数」（不含五星本身）——用于避免间隔重复计数。
  // 判定按记录先后而非秒级时间：十连内同秒的多条记录用 `time > 最新五星时间` 会全部漏计
  const recordedAfterLastFive = newestFive
    ? existing.filter((r, i) => String(r?.rank_type) !== '5' && isNewerRecord(r, i, newestFive, newestFiveIdx)).length
    : 0

  // 该池尚无五星时，本地已记录的抽数（含本插件占位）全部落在当前垫抽窗口内，
  // 否则每次同步都会把垫抽重复追加一遍
  const recordedPity = newestFiveTime
    ? recordedAfterLastFive
    : existing.filter(r => String(r?.rank_type) !== '5').length

  // 去重：优先用**同源 id** 精确命中；跨命名空间（导入数据 vs 小程序数据）时按「名称|秒级时间」
  // **按条数消费**——做成集合会把十连同秒的同名五星整类压掉，少记一个五星（第四轮 #2）
  const keyOfStar = (r) => `${r?.name || ''}|${recordTime(r)}`
  const knownIds = new Set(existing.map(r => String(r?.id || '')).filter(Boolean))
  const knownLeft = new Map()
  for (const r of existingStars) knownLeft.set(keyOfStar(r), (knownLeft.get(keyOfStar(r)) || 0) + 1)

  const candidates = []
  for (const raw of fiveStars) { // 接口顺序：最新在前
    const time = fiveStarTime(raw)
    const name = String(raw?.item?.name || '')
    if (!time || time <= newestFiveTime) continue
    const rawId = String(raw?.id || raw?.uuid || '')
    if (rawId && knownIds.has(rawId)) continue
    const key = `${name}|${time}`
    const left = knownLeft.get(key) || 0
    if (left > 0) {
      knownLeft.set(key, left - 1)
      continue
    }
    if (rawId) knownIds.add(rawId)
    candidates.push({ raw, name, time, gachaCount: nonNegativeInt(raw?.gacha_count) })
  }

  const tag = Date.now().toString(36)

  if (candidates.length === 0) {
    // 无新五星：仅按当前垫抽差额补占位（差额 = 接口垫抽 - 原数据已记录的垫抽）
    const delta = nonNegativeInt(pity) - recordedPity
    if (delta <= 0) return { records: existing, added: 0, order }
    const pad = buildFillerRecords(delta, numericType, uid, nextTailTime(existing), tag)
    return {
      records: order === 'newest' ? [...pad, ...existing] : [...existing, ...pad],
      added: 0,
      order
    }
  }

  // 有新增五星：先把「新五星 + 其间隔占位」按时间归并进已有记录，再算垫抽。
  // 不能整段前置：候选的真实抽取时间可能早于上次同步留下的垫抽占位，
  // 整段前置会让数组顺序与时间倒挂，消费者（genshin GachaLog.analyse）按数组顺序累计就会算错
  // 五星间隔与首抽时间（第四轮 #3）
  const newEntries = []
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i]
    newEntries.push({
      id: String(c.raw.id || c.raw.uuid || `axiu-five-${numericType}-${tag}-${i}`),
      uid: String(uid),
      name: c.name,
      item_type: isAvatarItem(c.raw.item) ? '角色' : '光锥',
      rank_type: '5',
      gacha_type: String(numericType),
      time: c.time,
      gacha_count: c.gachaCount
    })
    // 该五星与上一个五星之间的间隔已部分记录在原数据中，需扣除以免重复补数。
    // 上一个五星：更旧的下一个候选（接口按新在前返回）；没有更旧候选时取本地最新五星；
    // 两者都没有（该池首次出五星）则不设下界，区间即「早于该五星的全部本地记录」
    const olderStar = i < candidates.length - 1 ? candidates[i + 1] : null
    const overlap = existing.reduce((n, r, ri) => {
      if (String(r?.rank_type) === '5') return n
      if (!isOlderThanStar(r, c)) return n
      if (olderStar) return isOlderThanStar(r, olderStar) ? n : n + 1
      if (newestFive) return isNewerRecord(r, ri, newestFive, newestFiveIdx) ? n + 1 : n
      return n + 1
    }, 0)

    const gap = Math.max(0, c.gachaCount - 1 - overlap)
    newEntries.push(...buildFillerRecords(gap, numericType, uid, c.time, `${tag}-${i}`))
  }

  // 归一到「新在前」后逐条插入：已有记录的相对顺序与身份完全不动，只决定新条目落在哪
  const canonical = order === 'newest' ? existing.slice() : existing.slice().reverse()
  for (const entry of newEntries) {
    let at = 0
    const asStar = { time: recordTime(entry), raw: entry }
    while (at < canonical.length && !isOlderThanStar(canonical[at], asStar)) at++
    canonical.splice(at, 0, entry)
  }

  // 补录的五星可能早于已导入的逐抽记录。按归并后的顺序只补最新五星之后的差额。
  const missingPity = nonNegativeInt(pity) - currentPity(canonical)
  const pityPad = buildFillerRecords(missingPity, numericType, uid, nextTailTime(canonical), `${tag}p`)
  const merged = [...pityPad, ...canonical]
  return {
    records: order === 'newest' ? merged : merged.reverse(),
    added: candidates.length,
    order
  }
}

/**
 * 构造 miao 兼容的星铁抽卡记录（每池）——对齐荷花重制版 buildMiaoPoolRecords
 * 官方接口只有五星列表+垫抽+总抽数，无每抽明细：
 *   - 五星合并：以接口返回为权威（覆盖历史 gacha_count），按 id 降序 = 新在前
 *   - 开头补当前垫抽（pity），每条五星后补 (gacha_count-1) 占位（与前一条五星的间隔）
 *   - 末尾以 totalDraws 补齐总抽数
 * 记录字段对齐 genshin GachaLog 渲染所需（id/uid/name/item_type/rank_type/gacha_type/time）
 * @param {object} param
 * @param {Array} param.fiveStars - 远端五星（含 gacha_count）
 * @param {number} [param.pity] - 当前垫抽
 * @param {number} [param.totalDraws] - 池总抽数
 * @param {string|number} param.uid - 星铁 UID
 * @param {number} param.type - gacha_type
 * @param {Array} [param.prevRecords] - 已保存的该池记录（含占位）
 * @returns {Array} 记录数组（五星真实 + 占位补抽数）
 */
export function buildMiaoPoolRecords ({ fiveStars = [], pity, totalDraws, uid, type, prevRecords = [] } = {}) {
  const numericType = Number(type)
  const output = []

  // 合并历史 + 远端五星：以接口为权威（远端记录覆盖历史同名条目，保 gacha_count 正确）
  const merged = new Map()
  const saved = new Map()
  for (const r of Array.isArray(prevRecords) ? prevRecords : []) {
    if (r?.rank_type === '5' && r?.name && r.name !== '占位记录') {
      const norm = normalizeHistoricalStar(r)
      const key = recordKey(norm)
      if (key) {
        merged.set(key, norm)
        saved.set(key, r)
      }
    }
  }
  for (const raw of fiveStars) {
    const norm = normalizeFiveStar(raw)
    const key = recordKey(norm)
    if (!key) continue
    merged.set(key, norm) // 接口权威覆盖
  }
  // 新在前（id 数值大 = 更新；非数字 uuid 保持字符串降序）
  const all = [...merged.values()].sort((a, b) => compareNumericTextDesc(recordKey(a), recordKey(b)))

  let seq = 0
  const pushFiller = (time) => {
    seq += 1
    output.push({
      id: `lotus-${numericType}-${seq}`, uid: String(uid), name: '占位记录',
      item_type: '光锥', rank_type: '3', gacha_type: String(numericType), time: time || fallbackTime
    })
  }
  const pushFillers = (count, time) => {
    for (let i = 0; i < Math.max(0, count); i++) pushFiller(time || fallbackTime)
  }

  const fallbackTime = new Date().toISOString().replace('T', ' ').slice(0, 19)

  // 开头：当前垫抽（距最近一次五星的抽数）
  pushFillers(nonNegativeInt(pity), fiveStarTime(all[0]))

  // 五星 + 该五星后与前一条五星的间隔占位（gacha_count-1）
  for (const star of all) {
    const time = fiveStarTime(star)
    output.push({
      id: String(star.id || star.uuid || `lotus-five-${numericType}-${seq}`),
      uid: String(uid),
      name: String(star.item?.name || '未知'),
      item_type: isAvatarItem(star.item) ? '角色' : '光锥',
      rank_type: '5',
      gacha_type: String(numericType),
      time,
      // 仅有五星明细的导入池也会走重建，保留原始 item_id 等逐抽字段。
      ...saved.get(recordKey(star)),
      // 持久化 gacha_count（供下次更新从 srJson 重建间隔）
      gacha_count: nonNegativeInt(star.gacha_count)
    })
    pushFillers(Math.max(0, nonNegativeInt(star.gacha_count) - 1), time)
  }

  // 末尾：totalDraws 补齐（保证序列总条数 = 池总抽数）
  const accounted = output.length
  pushFillers(Math.max(0, nonNegativeInt(totalDraws) - accounted), fiveStarTime(all.at(-1)))
  return output
}

/** 未提供 pity 时，从最新一端往前数到第一个五星，得到当前垫抽
 *  @param {Array} records 记录数组
 *  @param {'newest'|'oldest'} [order] 数组的新旧方向（默认新在前，与 genshin 写入一致）。
 *    规范记录是「新在前」，此时要从下标 0 往后数；只有旧版本遗留的「旧在前」文件才从末尾数。
 *    以前固定从末尾数，在「新在前」的文件上算出来的是「最早那个五星之前的抽数」。
 */
export function currentPity (records, order = 'newest') {
  if (!Array.isArray(records) || !records.length) return 0
  const n = records.length
  let pity = 0
  for (let k = 0; k < n; k++) {
    const r = records[order === 'oldest' ? n - 1 - k : k]
    if (String(r?.rank_type) === '5') break
    pity++
  }
  return pity
}
