/**
 * UIGF / SRGF 抽卡记录格式转换 — 纯函数，不读写文件、不发网络请求
 *
 * - 导出：默认 UIGF v4.0（`hk4e` / `hkrpg` 分键），可选 UIGF v2.3 / SRGF v1.0（`list` 平铺）
 * - 导入：接受 v2 / v4、UIGF / SRGF；原神按 `uigf_gacha_type` 分组，星铁按 `gacha_type`
 * - 记录顺序：导出按时间升序（旧在前，UIGF 约定）；本地存储仍是新在前
 *
 * 口径依据 https://uigf.org/zh/standards/uigf.html 与 genshin model/exportLog.js。
 */
import { GS_POOLS, SR_POOLS } from './gachaStore.js'
import { cstParts } from '../../components/cst.js'

/** 记录时间统一按 UTC+8 解释（米游社返回的 `time` 就是服务器当地时间） */
const TIMEZONE = 8

/** 游戏 → 卡池列表（与 gachaStore 共用同一份常量） */
export function poolsOf (game) {
  return game === 'sr' ? SR_POOLS : GS_POOLS
}

/**
 * 从文件内容判定游戏
 * @param {object} json UIGF / SRGF 文件内容
 * @returns {'gs'|'sr'|false} 判定不出返回 false
 */
export function detectGame (json) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return false
  if (json.hkrpg || json.info?.srgf_version) return 'sr'
  if (json.hk4e || json.info?.uigf_version) return 'gs'
  // v2 文件不一定带版本号，有 list 就按原神处理（与 genshin 的默认值一致）
  if (Array.isArray(json.list)) return 'gs'
  return false
}

/**
 * 解析导入文件
 * @param {object} json UIGF / SRGF 文件内容
 * @returns {{ok: true, game: string, uid: string, list: object[]}|{ok: false, reason: string}}
 */
export function parseImport (json) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    return { ok: false, reason: 'Json 内容错误：非统一祈愿记录标准' }
  }
  if (!json.list && !json.hk4e && !json.hkrpg) {
    return { ok: false, reason: 'Json 内容错误：非统一祈愿记录标准' }
  }

  const game = detectGame(json)
  if (!game) return { ok: false, reason: 'Json 内容错误：非统一祈愿记录标准' }

  const bucket = json[game === 'sr' ? 'hkrpg' : 'hk4e']
  const list = Array.isArray(json.list)
    ? json.list
    : (Array.isArray(bucket) ? bucket[0]?.list : null)
  if (!Array.isArray(list) || !list.length) {
    return { ok: false, reason: 'Json 内容错误：记录为空' }
  }

  const uid = String(json.info?.uid ?? (Array.isArray(bucket) ? bucket[0]?.uid : '') ?? '')
  if (!/^\d{8,12}$/.test(uid)) {
    return { ok: false, reason: 'Json 内容错误：缺少有效 UID' }
  }

  // v2 记录带 `name` / `item_type`，v4 可能只带 `item_id`；两套字段满足其一即可
  const first = list[0] || {}
  const missing = fields => fields.filter(field => first[field] === undefined || first[field] === '')
  const v2Missing = missing(['id', 'gacha_type', 'item_type', 'name', 'time'])
  const v4Missing = missing(['id', 'gacha_type', 'item_id', 'time'])
  if (v2Missing.length && v4Missing.length) {
    const shorter = v2Missing.length <= v4Missing.length ? v2Missing : v4Missing
    return { ok: false, reason: `Json 内容错误：缺少必要字段 ${shorter.join('、')}` }
  }

  return { ok: true, game, uid, list }
}

/**
 * 按卡池分组
 * @param {object[]} list 记录数组
 * @param {'gs'|'sr'} game 游戏
 * @returns {{groups: Record<string, object[]>, skipped: number}} 不认识的卡池单独计数
 */
export function groupByPool (list = [], game = 'gs') {
  const known = new Set(poolsOf(game).map(pool => String(pool.type)))
  const groups = {}
  let skipped = 0
  for (const record of list) {
    // 原神记录自带 uigf_gacha_type（301 覆盖 301/400），星铁没有这一层
    const type = String(
      (game === 'sr' ? record?.gacha_type : (record?.uigf_gacha_type || record?.gacha_type)) || ''
    )
    if (!known.has(type)) {
      skipped++
      continue
    }
    ;(groups[type] ||= []).push(record)
  }
  return { groups, skipped }
}

/**
 * 构建导出对象
 * @param {object} param
 * @param {'gs'|'sr'} param.game 游戏
 * @param {string} param.uid UID
 * @param {object[]} param.records 全部卡池的记录（顺序不限）
 * @param {'v4'|'v2'} [param.version] 导出标准版本
 * @param {string} [param.app] 导出应用名
 * @param {string} [param.appVersion] 导出应用版本
 * @param {Record<string, string|number>} [param.itemIds] 物品名 → item_id（导出时补齐）
 * @param {Date} [param.now] 导出时间（测试可注入）
 * @returns {object} UIGF / SRGF 文件内容
 */
export function buildExport ({
  game = 'gs',
  uid,
  records = [],
  version = 'v4',
  app = 'Axiu-Plugin',
  appVersion = '',
  itemIds = {},
  now = new Date()
} = {}) {
  const list = normalizeRecords(records, game, itemIds)
  const basic = {
    export_time: formatTime(now),
    export_timestamp: String(Math.floor(now.getTime() / 1000)),
    export_app: app,
    export_app_version: appVersion
  }

  if (version === 'v2') {
    const info = { uid: String(uid), lang: 'zh-cn', ...basic, region_time_zone: TIMEZONE }
    if (game === 'sr') info.srgf_version = 'v1.0'
    else info.uigf_version = 'v2.3'
    return { info, list }
  }

  const key = game === 'sr' ? 'hkrpg' : 'hk4e'
  return {
    info: { ...basic, version: 'v4.0' },
    [key]: [{ uid: String(uid), lang: 'zh-cn', timezone: TIMEZONE, list }]
  }
}

/** 按时间升序排好的导出记录（不改动传入的数组） */
function normalizeRecords (records, game, itemIds) {
  const seen = new Set()
  const list = []
  for (const raw of records) {
    if (!raw || typeof raw !== 'object') continue
    const record = { ...raw }
    const gachaType = String(record.gacha_type ?? record.uigf_gacha_type ?? '')
    // 原神 301 / 400 共用同一套保底，UIGF 里统一记为 301
    record.uigf_gacha_type = game === 'gs' && (gachaType === '301' || gachaType === '400')
      ? '301'
      : gachaType
    if (!record.item_id && itemIds?.[record.name] !== undefined) {
      record.item_id = String(itemIds[record.name])
    }
    record.id = uniqueId(record, seen)
    list.push(record)
  }
  return list.sort((a, b) => {
    const ta = String(a.time ?? '')
    const tb = String(b.time ?? '')
    if (ta !== tb) return ta < tb ? -1 : 1
    return String(a.id).localeCompare(String(b.id), 'en', { numeric: true })
  })
}

/** 兜底补齐 id：缺失按时间生成，13 位旧 id 补零到 19 位，重复加后缀 */
function uniqueId (record, seen) {
  let id = record?.id === undefined || record?.id === null ? '' : String(record.id)
  if (!id) id = `${timeToMs(record?.time)}` + '000000'
  if (/^\d{13}$/.test(id)) id = id + '000000'
  if (!id) id = `axiu-${seen.size + 1}`

  if (seen.has(id)) {
    const base = id
    let n = 1
    let candidate = nextId(base, n)
    while (seen.has(candidate)) candidate = nextId(base, ++n)
    id = candidate
  }
  seen.add(id)
  return id
}

/** 重复 id 的后缀：数字 id 保持纯数字，非数字 id 用 -dupN */
function nextId (id, n) {
  return /^\d+$/.test(id) ? `${id}0000${n}` : `${id}-dup${n}`
}

/** `YYYY-MM-DD HH:mm:ss`（UTC+8）→ 毫秒时间戳 */
function timeToMs (time) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(String(time ?? ''))
  if (!m) return Date.now()
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) - TIMEZONE * 3600 * 1000
}

/**
 * Date → `YYYY-MM-DD HH:mm:ss`
 *
 * **固定东八区**，不用宿主本地时区：v4 头里声明的是 `timezone: 8`，两边必须一致；
 * 用 `getFullYear/getHours` 这类本地读法会让 UTC 主机导出的时间整体差 8 小时。
 * @param {Date} date
 * @returns {string}
 */
function formatTime (date) {
  const { y, m, d, h, mi, s } = cstParts(date)
  const pad = n => String(n).padStart(2, '0')
  return [y, '-', pad(m), '-', pad(d), ' ', pad(h), ':', pad(mi), ':', pad(s)].join('')
}
