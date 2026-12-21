/**
 * 签到报告（纯文本，不出图）
 *
 * 三层受众、三套内容：
 * - **群**：本群成员口径的统计 + 云游戏提示 + 「需重新扫码」人名（@ 只给因 sk/CK 失效的人）
 * - **master 私聊**：全局汇总，不逐人；明细交日志
 * - **个人（#签到 回复）**：只说自己，且**不带 retcode / 接口原文**
 *
 * 用户口径三分类：完成（参与链路全成功）/ 部分成功（有成功也有失败）/ 失败（参与的全失败）。
 * 没有参与任何链路的人不进统计；没有 yunToken 的云游戏算「没参与」，不算失败。
 */
import { GAME_INFO } from '../../model/signin/client.js'
import { CLOUD_GAMES } from '../../model/signin/cloudGame.js'
import { GAMES as GAME_LIST } from '../../components/games.js'

const GAMES = GAME_LIST.map(game => game.key)
/** 云游戏链路（按 CLOUD_GAMES 注册顺序出报告）；云星铁不做每日签到，故不在这里 */
const CLOUD_KEYS = Object.keys(CLOUD_GAMES)

/** 需要本人重新扫码的失败文案（群/个人都只用这一句） */
export const RESCAN_TEXT = '登录已失效，请重新 #扫码登录'

/** 云游戏固定提示 */
export const CLOUD_TIP = '云游戏签到默认开启，bot会用你的sk扫码登录云游戏，你会收到云游戏登录通知是正常现象'

/**
 * 是否有任一云游戏签到开着
 * @param {object} [config] signin 配置
 * @returns {boolean}
 */
export function anyCloudEnabled (config = {}) {
  return CLOUD_KEYS.some(key => config.cloud?.[key] === true)
}

/**
 * 该用户本轮云游戏是否「全都没参与」（用于汇总日志）
 * @param {object} [result] signUser 的返回值
 * @returns {boolean}
 */
export function cloudAllSkipped (result = {}) {
  const items = CLOUD_KEYS.map(key => result.cloud?.[key]).filter(Boolean)
  return items.length > 0 && items.every(item => item.status === 'skipped')
}

/**
 * 单个结果单元的归类
 * @param {object} r signUser 的返回值
 * @returns {{complete: boolean, partial: boolean, failed: boolean, empty: boolean, needsRescan: boolean}}
 */
export function classifyUser (r = {}) {
  let ok = 0
  let bad = 0
  let needsRescan = false

  const take = (status, rescan = false) => {
    if (!status) return
    if (status === 'ok' || status === 'already') ok++
    else {
      bad++
      if (rescan) needsRescan = true
    }
  }

  for (const game of GAMES) {
    const bucket = r.games?.[game]
    if (!bucket) continue
    ok += (bucket.signed || 0) + (bucket.already || 0)
    for (const item of bucket.failed || []) {
      bad++
      if (item.needsRescan) needsRescan = true
    }
  }

  if (r.bbs && r.bbs.status !== 'skipped') take(r.bbs.status, r.bbs.needsRescan)
  for (const key of CLOUD_KEYS) {
    const item = r.cloud?.[key]
    if (item && item.status !== 'skipped') take(item.status, false)
  }

  return {
    complete: ok > 0 && bad === 0,
    partial: ok > 0 && bad > 0,
    failed: ok === 0 && bad > 0,
    empty: ok === 0 && bad === 0,
    needsRescan
  }
}

/** 游戏链路的统计桶 */
const emptyGame = () => ({ total: 0, signed: 0, already: 0, failed: 0 })

/**
 * 汇总一组结果（可先按群成员切片再传进来）
 * @param {object[]} results
 * @returns {object}
 */
export function summarize (results = []) {
  const agg = {
    users: 0,
    complete: 0,
    partial: 0,
    failed: 0,
    rescanUsers: [],
    games: {},
    bbs: { total: 0, signed: 0, already: 0, failed: 0, rescan: 0 },
    cloud: Object.fromEntries(CLOUD_KEYS.map(key => [key, { total: 0, signed: 0, already: 0, failed: 0 }])),
    /** 逐条失败（给日志与 master 用，含原文） */
    failures: []
  }
  for (const game of GAMES) agg.games[game] = emptyGame()

  for (const r of results) {
    const cls = classifyUser(r)
    if (cls.empty) continue
    agg.users++
    if (cls.complete) agg.complete++
    else if (cls.partial) agg.partial++
    else if (cls.failed) agg.failed++
    if (cls.needsRescan) agg.rescanUsers.push(String(r.qq))

    for (const game of GAMES) {
      const bucket = r.games?.[game]
      if (!bucket) continue
      const target = agg.games[game]
      target.total += bucket.total || 0
      target.signed += bucket.signed || 0
      target.already += bucket.already || 0
      target.failed += (bucket.failed || []).length
      for (const item of bucket.failed || []) {
        agg.failures.push({
          qq: String(r.qq),
          chain: game,
          uid: item.uid,
          retcode: item.retcode ?? null,
          message: item.message,
          needsRescan: !!item.needsRescan
        })
      }
    }

    if (r.bbs && r.bbs.status !== 'skipped') {
      const chain = agg.bbs
      chain.total++
      if (r.bbs.status === 'ok') chain.signed++
      else if (r.bbs.status === 'already') chain.already++
      else {
        chain.failed++
        if (r.bbs.needsRescan) chain.rescan++
        agg.failures.push({
          qq: String(r.qq),
          chain: 'bbs',
          retcode: r.bbs.retcode ?? null,
          message: r.bbs.message,
          needsRescan: !!r.bbs.needsRescan
        })
      }
    }

    for (const key of CLOUD_KEYS) {
      const item = r.cloud?.[key]
      if (!item || item.status === 'skipped') continue
      const chain = agg.cloud[key]
      chain.total++
      if (item.status === 'ok') chain.signed++
      else if (item.status === 'already') chain.already++
      else {
        chain.failed++
        agg.failures.push({ qq: String(r.qq), chain: 'cloud', game: key, retcode: item.retcode ?? null, message: item.message })
      }
    }
  }

  return agg
}

/**
 * 云原神专用分段：加时长 / 不加时长 / 失败
 *
 * 云游戏没有「签到成功」这个概念——每日免费时长是登录即发，我们只能观察「时长有没有增加」。
 * 所以这里不写「已签/成功」，只写观测到的事实。
 */
function cloudParts (item) {
  const parts = []
  if (item.signed) parts.push(`加时长 ${item.signed}`)
  if (item.already) parts.push(`不加时长 ${item.already}`)
  if (item.failed) parts.push(`失败 ${item.failed}`)
  return parts.length ? parts.join('、') : '不加时长 0'
}

/** 「成功 1、已签 2、失败 3」这种分段文案（为 0 的段一律省略；全 0 时兜底写成功 0） */
function partsText (item) {
  const parts = []
  if (item.signed) parts.push(`成功 ${item.signed}`)
  if (item.already) parts.push(`已签 ${item.already}`)
  if (item.failed) parts.push(`失败 ${item.failed}`)
  return parts.length ? parts.join('、') : '成功 0'
}

/**
 * 链路统计行（群与汇总共用）
 * @param {object} agg summarize 的返回值
 * @param {{withCloud?: boolean}} [options]
 * @returns {string[]}
 */
export function chainLines (agg, { withCloud = true } = {}) {
  const lines = []
  for (const game of GAMES) {
    const item = agg.games[game]
    if (!item.total) continue
    lines.push(`${GAME_INFO[game].name} ${item.total} 个UID：${partsText(item)}`)
  }
  if (agg.bbs.total) lines.push(`社区 ${agg.bbs.total} 个Stoken：${partsText(agg.bbs)}`)
  if (withCloud) {
    for (const key of CLOUD_KEYS) {
      const item = agg.cloud?.[key]
      if (item?.total) lines.push(`${CLOUD_GAMES[key].name} ${item.total} 个UID：${cloudParts(item)}`)
    }
  }
  return lines
}

/**
 * 统计头
 * @param {object} agg
 * @param {string} date
 * @param {{scope?: 'group'|'master'}} [options] group 用「本群 N 人参与」
 * @returns {string}
 */
export function buildHeader (agg, date = '', { scope = 'group' } = {}) {
  const prefix = scope === 'group' ? '本群 ' : ''
  const suffix = scope === 'master' ? ' 汇总' : ''
  const today = date || new Date().toLocaleDateString('zh-CN')
  return [
    `[签到] ${today}${suffix}`,
    `${prefix}${agg.users} 人参与｜完成 ${agg.complete}｜部分成功 ${agg.partial}｜失败 ${agg.failed}`
  ].join('\n')
}

/**
 * 群报告正文（@ 由调用方按 rescan 名单追加）
 * @param {object} agg 本群切片后的汇总
 * @param {{date?: string, cloudEnabled?: boolean}} [options]
 * @returns {{text: string, rescan: string[]}}
 */
export function buildGroupReport (agg, { date = '', cloudEnabled = false } = {}) {
  const lines = [buildHeader(agg, date, { scope: 'group' }), '']
  lines.push(...chainLines(agg))
  if (cloudEnabled) lines.push('', `提示：${CLOUD_TIP}`)
  return { text: lines.join('\n'), rescan: agg.rescanUsers }
}

/**
 * master 汇总（不逐人；明细在日志）
 * @param {object} agg 全局汇总
 * @param {{date?: string, logHint?: string, cloudEnabled?: boolean}} [options]
 * @returns {string}
 */
export function buildMasterReport (agg, { date = '', logHint = '', cloudEnabled = false } = {}) {
  const lines = [buildHeader(agg, date, { scope: 'master' }), '']
  lines.push(...chainLines(agg))
  const cloudTotal = CLOUD_KEYS.reduce((sum, key) => sum + (agg.cloud?.[key]?.total || 0), 0)
  if (cloudEnabled && cloudTotal === 0) lines.push('', '云游戏：本轮没有已授权账号，未参与')
  lines.push('', `需重新扫码 ${agg.rescanUsers.length} 个账号`)
  if (logHint) lines.push(`明细见日志：${logHint}`)
  return lines.join('\n')
}

/**
 * 个人 #签到 回复（只说自己，不带 retcode）
 * @param {object} result signUser 的返回值
 * @param {{date?: string, cloudEnabled?: boolean}} [options]
 * @returns {string}
 */
export function buildPersonalReport (result = {}, { date = '', cloudEnabled = false } = {}) {
  const lines = [`[签到] ${date || new Date().toLocaleDateString('zh-CN')}`]
  const pushChain = (name, item) => {
    if (!item || item.status === 'skipped') return
    if (item.status === 'ok') lines.push(`${name}：${item.message || '成功'}`)
    else if (item.status === 'already') lines.push(`${name}：今天已签`)
    else lines.push(`${name}：${item.needsRescan ? RESCAN_TEXT : '签到失败，请稍后重试'}`)
  }

  for (const game of GAMES) {
    const bucket = result.games?.[game]
    if (!bucket || !bucket.total) continue
    const ok = (bucket.signed || 0) + (bucket.already || 0)
    if (ok && !(bucket.failed || []).length) {
      const parts = [`成功 ${bucket.signed}`]
      if (bucket.already) parts.push(`已签 ${bucket.already}`)
      lines.push(`${GAME_INFO[game].name}：${parts.join('、')}`)
    } else if (ok) {
      lines.push(`${GAME_INFO[game].name}：成功 ${bucket.signed}、失败 ${(bucket.failed || []).length}`)
    } else {
      const rescan = (bucket.failed || []).some(item => item.needsRescan)
      lines.push(`${GAME_INFO[game].name}：${rescan ? RESCAN_TEXT : '签到失败，请稍后重试'}`)
    }
  }

  pushChain('社区', result.bbs)
  for (const key of CLOUD_KEYS) {
    const c = result.cloud?.[key]
    if (!c) continue
    const name = CLOUD_GAMES[key].name
    if (c.status === 'skipped') {
      if (cloudEnabled) lines.push(`${name}：未授权（#云游戏扫码登陆）`)
      continue
    }
    if (c.status === 'ok') {
      const minutes = Number(c.gainMinutes || 0)
      lines.push(`${name}：加时长${minutes > 0 ? ` ${minutes} 分钟` : ''}`)
    } else if (c.status === 'already') {
      lines.push(`${name}：不加时长`)
    } else {
      lines.push(`${name}：失败`)
    }
  }
  return lines.join('\n')
}

/**
 * `#签到状态` 文本
 * @param {{user: object, config: object, cloudAuthorized?: boolean}} p
 * @returns {string}
 */
export function buildStatus ({ user, config = {}, cloudAuthorized = false }) {
  const lines = ['[签到状态]']
  for (const game of GAMES) {
    const mys = user.getMysUser(game)
    if (!mys?.ck) {
      lines.push(`${GAME_INFO[game].name}：未绑定 CK`)
      continue
    }
    const uids = mys.uids?.[game] || []
    lines.push(`${GAME_INFO[game].name}：CK 已绑定，${uids.length} 个 UID`)
  }

  const bbs = config.bbs || {}
  const tasks = [bbs.read && '看帖', bbs.like && '点赞', bbs.cancelLike && '取消点赞', bbs.share && '分享'].filter(Boolean)
  lines.push(`社区签到：${bbs.enable === false ? '关闭' : `开启（${tasks.length ? tasks.join('/') : '仅版块签到'}）`}`)
  const cloudNames = CLOUD_KEYS.filter(key => config.cloud?.[key] === true).map(key => CLOUD_GAMES[key].name)
  lines.push(cloudNames.length
    ? `云游戏：${cloudNames.join('、')} 开启（${cloudAuthorized ? '已授权' : '未授权，发 #云游戏扫码登陆'}）`
    : '云游戏：关闭')
  lines.push(`定时：${config.schedule || '0 0 5 * * ?'}`)
  return lines.join('\n')
}