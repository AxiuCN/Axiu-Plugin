/**
 * 签到报告与状态文本（不出图，只拼文本）
 *
 * 报告口径沿用旧实现的分层：**统计头 + 按用户分组的失败明细**；成功明细只发 master 私聊，
 * 群聊只给统计与失败用户（可 @ 本人），避免刷屏。数值能带的都带（社区米游币、云原神分钟数）。
 */
import { GAME_INFO } from '../../model/signin/client.js'

const GAMES = ['gs', 'sr', 'zzz']

/**
 * 汇总多个用户的结果
 * @param {object[]} results signUser 的返回值数组
 * @returns {object}
 */
export function aggregate (results = []) {
  const agg = {
    users: results.length,
    ok: 0,
    failed: 0,
    games: {},
    bbs: { signed: 0, already: 0, failed: 0 },
    cloud: { signed: 0, none: 0, failed: 0 },
    failures: []
  }
  for (const game of GAMES) agg.games[game] = { total: 0, signed: 0, already: 0, failed: 0 }

  for (const r of results) {
    const { failures } = userLines(r)
    if (failures.length) agg.failed++
    else agg.ok++

    for (const game of GAMES) {
      const bucket = r.games?.[game]
      if (!bucket) continue
      const target = agg.games[game]
      target.total += bucket.total || 0
      target.signed += bucket.signed || 0
      target.already += bucket.already || 0
      target.failed += (bucket.failed || []).length
      for (const item of bucket.failed || []) {
        agg.failures.push(`${r.qq} ${GAME_INFO[game].name} ${item.uid}：${item.message}`)
      }
    }

    if (r.bbs) {
      if (r.bbs.status === 'signed' || r.bbs.status === 'partial') agg.bbs.signed++
      else if (r.bbs.status === 'already') agg.bbs.already++
      else {
        agg.bbs.failed++
        agg.failures.push(`${r.qq} 社区：${r.bbs.message}`)
      }
    }

    if (r.cloud) {
      if (r.cloud.status === 'signed') agg.cloud.signed++
      else if (r.cloud.status === 'none') agg.cloud.none++
      else {
        agg.cloud.failed++
        agg.failures.push(`${r.qq} 云原神：${r.cloud.message}`)
      }
    }
  }
  return agg
}

/**
 * 单个用户的明细行
 *
 * 失败行进报告正文，成功行只进 master 私聊的「成功明细」。
 * 社区与云原神的 message 本身已带数值（米游币、分钟数），原文透出。
 * @param {object} r signUser 的返回值
 * @returns {{failures: string[], successes: string[]}}
 */
export function userLines (r = {}) {
  const failures = []
  const successes = []

  for (const game of GAMES) {
    const bucket = r.games?.[game]
    if (!bucket || !bucket.total) continue
    for (const item of bucket.failed || []) {
      failures.push(`${GAME_INFO[game].name} ${item.uid}：${item.message}`)
    }
    const ok = (bucket.signed || 0) + (bucket.already || 0)
    if (ok) {
      const parts = [`成功 ${bucket.signed || 0}`]
      if (bucket.already) parts.push(`已签 ${bucket.already}`)
      successes.push(`${GAME_INFO[game].name}：${parts.join('、')}`)
    }
  }

  if (r.bbs) {
    if (r.bbs.status === 'signed' || r.bbs.status === 'partial') {
      const points = Number(r.bbs.points?.canGet)
      successes.push(`社区：${r.bbs.message}${points > 0 ? `（可领 ${points} 米游币）` : ''}`)
    } else if (r.bbs.status === 'already') {
      successes.push(`社区：${r.bbs.message}`)
    } else {
      failures.push(`社区：${r.bbs.message}`)
    }
  }

  if (r.cloud) {
    if (r.cloud.status === 'signed' || r.cloud.status === 'none') successes.push(`云原神：${r.cloud.message}`)
    else failures.push(`云原神：${r.cloud.message}`)
  }

  return { failures, successes }
}

/**
 * 统计头（日期 + 人数 + 各链路统计）
 * @param {object} agg aggregate 的返回值
 * @param {string} [date] 日期文案
 * @returns {string}
 */
export function buildHeader (agg, date = '') {
  const lines = []
  lines.push(`[签到] ${date || new Date().toLocaleDateString('zh-CN')}`)
  lines.push(`用户 ${agg.users} 人｜完成 ${agg.ok}｜失败 ${agg.failed}`)

  const stats = []
  for (const game of GAMES) {
    const g = agg.games[game]
    if (!g.total) continue
    const parts = [`成功 ${g.signed}`]
    if (g.already) parts.push(`已签 ${g.already}`)
    if (g.failed) parts.push(`失败 ${g.failed}`)
    stats.push(`${GAME_INFO[game].name} ${g.total} 个UID：${parts.join('、')}`)
  }
  if (agg.bbs.signed || agg.bbs.already || agg.bbs.failed) {
    const parts = [`成功 ${agg.bbs.signed}`]
    if (agg.bbs.already) parts.push(`已签 ${agg.bbs.already}`)
    if (agg.bbs.failed) parts.push(`失败 ${agg.bbs.failed}`)
    stats.push(`社区：${parts.join('、')}`)
  }
  if (agg.cloud.signed || agg.cloud.none || agg.cloud.failed) {
    const parts = [`成功 ${agg.cloud.signed}`]
    if (agg.cloud.none) parts.push(`未获得 ${agg.cloud.none}`)
    if (agg.cloud.failed) parts.push(`失败 ${agg.cloud.failed}`)
    stats.push(`云游戏：${parts.join('、')}`)
  }
  if (stats.length) {
    lines.push('')
    lines.push(...stats)
  }
  return lines.join('\n')
}

/**
 * 报告结构（供命令层按「群聊 @ / 私聊明细」分别组装）
 * @param {{results?: object[], date?: string}} p
 * @returns {{agg: object, header: string, failedUsers: Array<{qq: string, lines: string[]}>,
 *   successUsers: Array<{qq: string, lines: string[]}>}}
 */
export function buildSummary ({ results = [], date = '' } = {}) {
  const agg = aggregate(results)
  const failedUsers = []
  const successUsers = []
  for (const r of results) {
    const { failures, successes } = userLines(r)
    if (failures.length) failedUsers.push({ qq: String(r.qq), lines: failures })
    if (successes.length) successUsers.push({ qq: String(r.qq), lines: successes })
  }
  return { agg, header: buildHeader(agg, date), failedUsers, successUsers }
}

/**
 * 生成完整报告文本（按用户分组的失败明细 + 可选的成功明细）
 * @param {{results?: object[], date?: string, withSuccess?: boolean}} p
 * @returns {string}
 */
export function buildReport ({ results = [], date = '', withSuccess = false }) {
  const { agg, header, failedUsers, successUsers } = buildSummary({ results, date })
  const lines = [header]

  if (failedUsers.length) {
    lines.push('')
    lines.push('失败：')
    for (const user of failedUsers) {
      lines.push(`用户 ${user.qq}`)
      for (const line of user.lines.slice(0, 20)) lines.push(`  ${line}`)
      if (user.lines.length > 20) lines.push(`  …另有 ${user.lines.length - 20} 条`)
    }
  }

  if (withSuccess && !failedUsers.length) {
    lines.push('')
    lines.push('全部完成，无失败。')
  }

  if (withSuccess && successUsers.length) {
    lines.push('')
    lines.push('--- 成功明细 ---')
    for (const user of successUsers) {
      lines.push(`用户 ${user.qq}`)
      for (const line of user.lines) lines.push(`  ${line}`)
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
  const cloudOn = config.cloud?.genshin === true
  lines.push(cloudOn
    ? `云游戏：云原神 开启（${cloudAuthorized ? '已授权' : '未授权，发 #云游戏扫码登陆'}）`
    : '云游戏：关闭')
  lines.push(`定时：${config.schedule || '0 0 5 * * ?'}`)
  return lines.join('\n')
}