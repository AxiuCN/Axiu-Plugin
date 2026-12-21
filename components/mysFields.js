/**
 * 米游社返回字段的兜底取值
 *
 * 接口在这几个版本里换过 uid 字段、并且出现过空串（`game_uid: ''`）。
 * 直接读 `v.game_uid` 会把 uid 丢成空——签到、体力、`#uid` 列表跟着全是空。
 * 凡是「从角色列表里取 uid / 昵称」的地方一律走这里，不要直接读字段。
 */
import { isValidGameUid } from './games.js'

/** 旧口径：8~10 位纯数字（仅原神/星铁/绝区零，以及未指定游戏时的兜底） */
const UID_RE = /^\d{8,10}$/

/**
 * 校验一个 uid 是否合法
 * @param {*} value 待校验的值
 * @param {string} [game] 游戏 key；给了就按该游戏的 UID 规则（崩二 6~8 位等）
 * @returns {boolean}
 */
export function isValidUid (value, game = '') {
  const text = String(value ?? '').trim()
  if (game) return isValidGameUid(text, game)
  return UID_RE.test(text)
}

/**
 * 从角色列表条目里取 UID（多字段名兜底 + 形态校验）
 * @param {object} obj 接口返回的单条角色数据
 * @param {string} [game] 游戏 key；给了就按该游戏的 UID 规则校验
 * @returns {string} 合法 UID；取不到返回空串
 */
export function pickUid (obj = {}, game = '') {
  if (!obj || typeof obj !== 'object') return ''
  const candidates = [obj.game_uid, obj.uid, obj.gameUid, obj.uid_str, obj.game_uid_str]
  for (const item of candidates) {
    const value = String(item ?? '').trim()
    if (isValidUid(value, game)) return value
  }
  return ''
}

/**
 * 取昵称（兼容 nickname / nick_name）
 * @param {object} obj
 * @returns {string}
 */
export function pickNickname (obj = {}) {
  if (!obj || typeof obj !== 'object') return ''
  return String(obj.nickname ?? obj.nick_name ?? '').trim()
}