/**
 * 游戏注册表 —— 名称、命令前缀、game_biz 与 UID 规则
 *
 * 新米哈游游戏（崩坏3 / 崩坏学园2 / 未定事件簿 / 星布谷地）的 key、前缀与字段
 * 沿用 kissnavel/genshin 的约定（见 README 致谢与 genshinNotice 的说明）；
 * 数据库两表与 genshin 共用，uids / games 的 JSON 直接多这些 key，不改表结构。
 *
 * 新游戏只收国服 game_biz（bh3_cn / bh2_cn / nxx_cn / hyg_cn），国际服后续再考虑。
 */

/** 活跃游戏（按命令/报告里的展示顺序） */
export const GAMES = [
  { key: 'gs', name: '原神', reportName: '原神', short: '原神', mark: '#', aliases: ['原神'], biz: ['hk4e_cn', 'hk4e_global'], uidRe: /^\d{8,10}$/, uidHint: '8~10 位数字', uidExample: '123456789', regionFromUid: true },
  { key: 'sr', name: '星穹铁道', reportName: '星铁', short: '星铁', mark: '*', aliases: ['星铁', '星穹铁道', '星轨', '穹轨', '星穹', '崩铁', '崩坏星穹铁道', '铁道'], biz: ['hkrpg_cn', 'hkrpg_global'], uidRe: /^\d{8,10}$/, uidHint: '8~10 位数字', uidExample: '123456789', regionFromUid: true },
  { key: 'zzz', name: '绝区零', reportName: '绝区零', short: '绝区零', mark: '%', aliases: ['绝区零', '绝区'], biz: ['nap_cn', 'nap_global'], uidRe: /^\d{8,10}$/, uidHint: '8~10 位数字', uidExample: '123456789', regionFromUid: true },
  { key: 'bh3', name: '崩坏3', reportName: '崩坏3', short: '崩三', mark: '!', aliases: ['崩坏3', '崩坏三', '崩三'], biz: ['bh3_cn'], uidRe: /^[1-9]\d{7,9}$/, uidHint: '8~10 位数字', uidExample: '123456789' },
  { key: 'bh2', name: '崩坏学园2', reportName: '崩坏学园2', short: '崩二', mark: '¥', aliases: ['崩坏学园2', '崩坏2', '崩坏二', '崩二'], biz: ['bh2_cn'], uidRe: /^[1-9]\d{5,7}$/, uidHint: '6~8 位数字', uidExample: '12345678' },
  { key: 'wd', name: '未定事件簿', reportName: '未定事件簿', short: '未定', mark: '&', aliases: ['未定事件簿', '未定'], biz: ['nxx_cn'], uidRe: /^[1-9]\d{7,8}$/, uidHint: '8~9 位数字', uidExample: '123456789' },
  { key: 'pet', name: '星布谷地', reportName: '星布谷地', short: '星布', mark: '，', aliases: ['星布谷地', '星布'], biz: ['hyg_cn'], uidRe: /^[1-9]\d{8}$/, uidHint: '9 位数字', uidExample: '123456789' }
]

/**
 * 占位游戏 —— 只在注册表里留位置，不进入任何命令、配置、账号视图与签到遍历。
 * 等米游社完整开放且角色/签到接口可验证后，再移入 GAMES 并补 biz / 签到配置。
 */
export const PLANNED_GAMES = [
  { key: 'hna', name: '崩坏：因缘精灵', reportName: '因缘精灵', mark: '。', aliases: ['因缘精灵', '因缘', '精灵'], biz: ['abc_cn'], uidHint: '', note: '米游社尚未完整开放，占位不参与命令与签到' }
]

/** key → 游戏定义（无原型对象：外部数据里的 constructor / __proto__ 不能被当成有效游戏） */
export const GAME_MAP = Object.assign(Object.create(null), Object.fromEntries(GAMES.map(game => [game.key, game])))

/** game_biz → 游戏 key（只含活跃游戏收的 biz；无原型对象，同上） */
export const GAME_BIZ = Object.assign(Object.create(null), Object.fromEntries(
  GAMES.flatMap(game => game.biz.map(biz => [biz, game.key]))
))

/** 全部活跃游戏 key */
export function gameKeys () {
  return GAMES.map(game => game.key)
}

/**
 * game_biz → 游戏 key；未收录的返回空串（不能默认当原神）
 * @param {string} biz
 * @returns {string}
 */
export function gameKeyOfBiz (biz) {
  return GAME_BIZ[String(biz || '')] || ''
}

/**
 * 按 key 取游戏定义，未知返回 undefined
 * @param {string} key
 * @returns {object|undefined}
 */
export function getGame (key) {
  return GAME_MAP[key]
}

/**
 * 按中文名/别名取游戏 key，未命中返回空串
 * @param {string} text
 * @returns {string}
 */
export function gameKeyOfAlias (text) {
  const word = String(text || '')
  if (!word) return ''
  for (const game of GAMES) {
    if (game.aliases.includes(word)) return game.key
  }
  return ''
}

/**
 * 该游戏的 UID 是否合法
 * @param {string|number} uid
 * @param {string} game
 * @returns {boolean}
 */
export function isValidGameUid (uid, game = 'gs') {
  const item = GAME_MAP[game]
  if (!item) return false
  return item.uidRe.test(String(uid ?? '').trim())
}

/**
 * 该游戏是否用「角色列表里的 region」签到（老游戏按 UID 前缀推断，不用缓存）
 * @param {string} game
 * @returns {boolean}
 */
export function usesRegionCache (game) {
  return !!GAME_MAP[game] && !GAME_MAP[game].regionFromUid
}

/** 国服 game_biz 列表（扫码归档等只收国服的场景用） */
export function cnGameBizList () {
  return GAMES.flatMap(game => game.biz.filter(biz => /_cn$/.test(biz)))
}

/**
 * 该游戏的 UID 格式提示（用于错误回执）
 * @param {string} game
 * @returns {string}
 */
export function uidHint (game = 'gs') {
  return (GAME_MAP[game] || GAME_MAP.gs).uidHint
}

/** 命令正则里可用的中文游戏名（长名与别名，去重、按长到短排） */
export function gameAliasPattern () {
  const words = new Set()
  for (const game of GAMES) {
    words.add(game.name)
    for (const alias of game.aliases) words.add(alias)
  }
  return [...words]
    .filter(word => /^[\u4e00-\u9fff0-9]+$/.test(word))
    .sort((a, b) => b.length - a.length)
    .map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|')
}

export default { GAMES, PLANNED_GAMES, GAME_MAP, GAME_BIZ, gameKeys, gameKeyOfBiz, getGame, gameKeyOfAlias, isValidGameUid, uidHint, gameAliasPattern }
