/**
 * 札记快照 — 沿用 genshin 的路径与结构
 *
 * 原神：`data/NoteData/<uid>.json`
 * 星铁：`data/SR_NoteData/<uid>.json`
 * 结构：`{ "2026": { "11": { ...接口 data, isUpdate: true }, "12": { ... } } }`
 *
 * 接口只能查最近三个月，年度统计必须靠按月落盘；沿用原路径可直接继承现网历史。
 */
import fs from 'node:fs'
import path from 'node:path'

/** 数据根目录：测试用 AXIU_LEDGER_DIR 指向临时目录，生产默认与 genshin 相同 */
const dataRoot = () => process.env.AXIU_LEDGER_DIR || './data'

/**
 * 快照目录
 * @param {'gs'|'sr'} game 游戏
 * @returns {string}
 */
export function storeDir (game) {
  return path.posix.join(dataRoot().replace(/\\/g, '/'), game === 'sr' ? 'SR_NoteData' : 'NoteData')
}

/**
 * 快照文件路径
 * @param {'gs'|'sr'} game 游戏
 * @param {string} uid UID
 * @returns {string}
 */
export function storeFile (game, uid) {
  return path.posix.join(storeDir(game), `${uid}.json`)
}

/**
 * 读取某 UID 的全部快照
 * @param {'gs'|'sr'} game 游戏
 * @param {string} uid UID
 * @returns {object} `{ year: { month: raw } }`
 */
export function readAll (game, uid) {
  try {
    return JSON.parse(fs.readFileSync(storeFile(game, uid), 'utf8')) || {}
  } catch {
    return {}
  }
}

/**
 * 写回全部快照
 * @param {'gs'|'sr'} game 游戏
 * @param {string} uid UID
 * @param {object} data 快照
 */
export function writeAll (game, uid, data) {
  const file = storeFile(game, uid)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(data, '', '\t'))
}

/**
 * 保存某个月份（幂等覆盖）
 * @param {'gs'|'sr'} game 游戏
 * @param {string} uid UID
 * @param {number} year 年
 * @param {number} month 月
 * @param {object} raw 接口返回的 data
 * @returns {object} 更新后的快照
 */
export function saveMonth (game, uid, year, month, raw) {
  const all = readAll(game, uid)
  if (!all[year]) all[year] = {}
  all[year][month] = raw
  writeAll(game, uid, all)
  return all
}

/**
 * 取某月快照
 * @param {'gs'|'sr'} game 游戏
 * @param {string} uid UID
 * @param {number} year 年
 * @param {number} month 月
 * @returns {object|undefined}
 */
export function getMonth (game, uid, year, month) {
  return readAll(game, uid)?.[year]?.[month]
}
