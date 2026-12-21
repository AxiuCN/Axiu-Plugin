/**
 * 账号视图 — 把 sk / ck / uid 三层合成一份「当前 QQ 的账号全貌」
 *
 * 视图与删除命令共用同一份数据与**分区序号**（`#uid` 图里每个游戏分区各自从 1 开始），
 * 与 genshin 原版一致：不带前缀的命令指原神分区，`*` / `%` 指星铁 / 绝区零分区。
 */
import stokenStore from '../stokenStore.js'
import { isValidUid } from '../../components/mysFields.js'
import { GAMES as GAME_LIST, GAME_MAP } from '../../components/games.js'
import { facePool, zzzFacePool, createFacePicker, miaoAssetUrl } from '../../components/miaoAssets.js'

/** 活跃游戏（key / 展示名 / 命令前缀），顺序与注册表一致 */
export const GAMES = GAME_LIST.map(game => ({ key: game.key, name: game.name, mark: game.mark }))

/**
 * sk 条目归属哪个游戏
 *
 * 优先用条目里的 `game`（`seachUid` 写入）；没有时回退旧判据：`prod_*` 前缀算星铁、其余算原神。
 * 只靠前缀不行——绝区零的 region 也是 `prod_*`，会被误判成星铁。
 * @param {string} [region] 区服标识（旧数据回退用）
 * @param {'gs'|'sr'|'zzz'} [game] 条目里显式记录的游戏
 * @returns {'gs'|'sr'|'zzz'}
 */
export function gameOfRegion (region = '', game = '') {
  if (GAME_MAP[game]) return game
  return /^prod_/.test(String(region)) ? 'sr' : 'gs'
}

/**
 * 读当前 QQ 的 sk 账号（按 stuid 聚合多角色）
 * @param {string|number} qq QQ 号
 * @returns {Promise<object[]>} 账号列表（带序号）
 */
export async function listSkAccounts (qq) {
  const data = await stokenStore.getUserStoken(qq)
  const map = new Map()
  for (const [key, st] of Object.entries(data || {})) {
    const stuid = String(st?.stuid || '')
    if (!stuid) continue
    let acc = map.get(stuid)
    if (!acc) {
      acc = { stuid, stoken: String(st?.stoken || ''), mid: String(st?.mid || ''), ltoken: String(st?.ltoken || ''), uids: [] }
      map.set(stuid, acc)
    }
    acc.uids.push({
      uid: String(st?.uid || key),
      game: gameOfRegion(st?.region, st?.game),
      region: st?.region || '',
      regionName: st?.region_name || ''
    })
  }
  return [...map.values()].map((acc, i) => ({
    index: i + 1,
    ...acc,
    isV2: acc.stoken.startsWith('v2_'),
    canExchange: acc.stoken.startsWith('v2_') && !!acc.mid
  }))
}

/**
 * 构建当前 QQ 的账号视图
 * @param {object} user NoteUser 实例
 * @returns {Promise<{qq: string, games: object[], rows: object[], skAccounts: object[]}>}
 */
export async function buildAccountView (user) {
  const qq = String(user.qq)
  const skAccounts = await listSkAccounts(qq)

  const games = GAMES.map(g => ({
    ...g,
    currentUid: String(user.getUid(g.key) || ''),
    uidList: []
  }))
  const gameMap = new Map(games.map(g => [g.key, g]))

  // CK 带来的 UID
  const ckRows = []
  for (const [ltuid, mys] of Object.entries(user.mysUsers || {})) {
    if (!mys) continue
    for (const g of GAMES) {
      for (const uid of mys.uids?.[g.key] || []) {
        // 库里的历史数据可能留着空串 / 半截 uid（接口给过 game_uid: ''），这类行渲染出来就是空白行
        if (!isValidUid(uid, g.key)) continue
        ckRows.push({ uid: String(uid), game: g.key, source: 'ck', ltuid: String(ltuid) })
      }
    }
  }

  // sk 带来、且 CK 未覆盖的 UID
  const skRows = []
  for (const acc of skAccounts) {
    for (const u of acc.uids) {
      if (!isValidUid(u.uid, u.game)) continue
      skRows.push({ uid: u.uid, game: u.game, source: 'sk', stuid: acc.stuid, skOnly: !user.hasUid(u.uid, u.game) })
    }
  }

  // 手动注册的 UID
  const regRows = []
  for (const g of GAMES) {
    for (const uid of Object.keys(user._games?.[g.key]?.data || {})) {
      if (!isValidUid(uid, g.key)) continue
      regRows.push({ uid: String(uid), game: g.key, source: 'reg' })
    }
  }

  const rows = []
  for (const g of games) {
    const seen = new Set()
    const push = ds => {
      if (seen.has(ds.uid)) return
      seen.add(ds.uid)
      const game = gameMap.get(g.key)
      const item = {
        ...ds,
        // 分区序号：每个游戏从 1 开始（原版模板的 {{idx+1}} 口径），前缀决定命令落在哪个分区
        no: game.uidList.length + 1,
        current: String(ds.uid) === g.currentUid
      }
      rows.push(item)
      game.uidList.push(item)
    }
    for (const ds of ckRows) if (ds.game === g.key) push(ds)
    for (const ds of skRows) if (ds.game === g.key) push(ds)
    for (const ds of regRows) if (ds.game === g.key) push(ds)
  }

  return { qq, games, rows, skAccounts }
}

/**
 * 视图映射 — 转成 genshin 原版 `html/user/uid-list` 的模板数据
 *
 * 该模板按游戏分组（`uids[].uidList`）渲染头像条，行号是该分区内的序号（从 1 开始）；
 * `type` 对应模板的 CSS class（`ck` / `reg`），`zzz_*` 标记绝区零没有面板数据、
 * 头像与背景改用插件自带的通用图。
 *
 * @param {{games: object[]}} view buildAccountView 的返回值
 * @returns {{uids: object[]}}
 */
/**
 * 行头像的绝对路径
 *
 * - 行上自带 `face`（历史数据）：按 miao 资源根拼
 * - 原神 / 星铁：miao 角色头像
 * - 绝区零：ZZZ-Plugin 的方形头像
 * 取不到返回空串，模板留白。
 * @param {object} row 视图行
 * @param {string} game 游戏标识
 * @returns {string}
 */
export function toUidListView (view) {
  // 每次出图重新洗牌：同一张图里不重复，两次渲染顺序不同（池子比行数少时才会重复）
  // 头像跟游戏走：原神只用 meta-gs、星铁只用 meta-sr、绝区零只用 ZZZ 的方形头像
  // （合成一个池子时，原神行会顶一张星铁角色的脸）
  const pickFace = {
    gs: createFacePicker(facePool('gs').map(miaoAssetUrl)),
    sr: createFacePicker(facePool('sr').map(miaoAssetUrl)),
    zzz: createFacePicker(zzzFacePool())
  }
  const uids = (view?.games || []).map(game => ({
    key: game.key,
    name: game.name,
    uid: game.currentUid,
    uidList: (game.uidList || []).map(row => ({
      uid: row.uid,
      // 分区序号：本游戏第 N 行对应 #xxxN（原神不带前缀，星铁 *、绝区零 %）
      no: row.no,
      type: row.source === 'ck' ? 'ck' : 'reg',
      skOnly: row.skOnly,
      name: row.name || '',
      level: row.level || '',
      // 真实游戏头像要走 index 接口（每个 UID 一次，风控不划算）：
      // 原神/星铁取 miao 的角色头像，绝区零取 ZZZ-Plugin 下载的方形头像；都按 uid 稳定，
      // 两个插件都没装时为空串（页面留白）
      // 行上自带 face（历史数据）优先；否则原神/星铁取 miao 头像、绝区零取 ZZZ-Plugin 头像
      face: row.face ? miaoAssetUrl(row.face) : (pickFace[game.key] ? pickFace[game.key]() : ''),
      banner: row.banner || '',
      zzz_banner: game.key === 'zzz'
    }))
  }))
  return { uids }
}

/**
 * 按「分区序号」取行
 * @param {object} user NoteUser 实例
 * @param {number|string} index 序号（1 起，指该游戏分区内的第几条）
 * @param {'gs'|'sr'|'zzz'} [game] 分区（命令前缀决定，默认原神）
 * @returns {Promise<{view: object, row: object}|null>}
 */
export async function resolveRow (user, index, game = 'gs') {
  const view = await buildAccountView(user)
  const list = view.games.find(g => g.key === game)?.uidList || []
  const row = list[Number(index) - 1]
  return row ? { view, row } : null
}

/**
 * 取「当前生效 UID」所在行（无序号删除用）
 *
 * 生效 UID 是各游戏各自的主 UID（`NoteUser.getUid(game)`）：
 * - 带游戏前缀（`*删除sk` / `%删除ck`）：只认那个分区，没有主 UID 就返回 null
 *   （用户已明确指定游戏，跨区兜底会删错账号）
 * - 不带前缀：沿用原神 → 星铁 → 绝区零 的顺序取第一个有主 UID 的游戏
 *
 * @param {object} user NoteUser 实例
 * @param {'gs'|'sr'|'zzz'} [game] 前缀指定的分区；空串表示不限
 * @returns {Promise<{view: object, row: object}|null>} 找不到时返回 null
 */
export async function resolveCurrentRow (user, game = '') {
  const view = await buildAccountView(user)
  const order = game ? [game] : GAMES.map(g => g.key)
  for (const key of order) {
    const row = view.games.find(g => g.key === key)?.uidList.find(r => r.current)
    if (row) return { view, row }
  }
  return null
}