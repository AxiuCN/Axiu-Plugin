/**
 * 签到文本报告 —— 不出图（渲染层按决策不做），只拼文本
 *
 * 报告口径：统计头 + 分类统计 + 失败明细。成功明细只给 master，
 * 群聊只发统计头与失败列表（沿用旧口径，避免刷屏）。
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
  cloudZzz: { signed: 0, none: 0, failed: 0 },
    failures: []
  }
  for (const game of GAMES) agg.games[game] = { total: 0, signed: 0, already: 0, failed: 0 }

  for (const r of results) {
    let userFailed = false
    for (const game of GAMES) {
      const bucket = r.games?.[game]
      if (!bucket) continue
      const target = agg.games[game]
      target.total += bucket.total || 0
      target.signed += bucket.signed || 0
      target.already += bucket.already || 0
      target.failed += (bucket.failed || []).length
      for (const item of bucket.failed || []) {
        userFailed = true
        agg.failures.push(`${r.qq} ${GAME_INFO[game].name} ${item.uid}：${item.message}`)
      }
    }

    if (r.bbs) {
      if (r.bbs.status === 'signed' || r.bbs.status === 'partial') agg.bbs.signed++
      else if (r.bbs.status === 'already') agg.bbs.already++
      else {
        agg.bbs.failed++
        userFailed = true
        agg.failures.push(`${r.qq} 社区：${r.bbs.message}`)
      }
    }

    if (r.cloud) {
      if (r.cloud.status === 'signed') agg.cloud.signed++
      else if (r.cloud.status === 'none') agg.cloud.none++
      else {
        agg.cloud.failed++
        userFailed = true
        agg.failures.push(`${r.qq} 云原神：${r.cloud.message}`)
      }
    }

    if (r.cloudZzz) {
      if (r.cloudZzz.status === 'signed') agg.cloudZzz.signed++
      else if (r.cloudZzz.status === 'none') agg.cloudZzz.none++
      else {
        agg.cloudZzz.failed++
        userFailed = true
        agg.failures.push(`${r.qq} 云绝区零：${r.cloudZzz.message}`)
      }
    }

    if (userFailed) agg.failed++
    else agg.ok++
  }
  return agg
}

/**
 * 生成报告文本
 * @param {{results: object[], date?: string, withSuccess?: boolean}} p
 * @returns {string}
 */
export function buildReport ({ results = [], date = '', withSuccess = false }) {
  const agg = aggregate(results)
  const lines = []
  lines.push(`[签到] ${date || new Date().toLocaleDateString('zh-CN')}`)
  lines.push(`用户 ${agg.users} 人｜完成 ${agg.ok}｜失败 ${agg.failed}`)
  lines.push('')

  for (const game of GAMES) {
    const g = agg.games[game]
    if (!g.total) continue
    const parts = [`成功 ${g.signed}`]
    if (g.already) parts.push(`已签 ${g.already}`)
    if (g.failed) parts.push(`失败 ${g.failed}`)
    lines.push(`${GAME_INFO[game].name} ${g.total} 个UID：${parts.join('、')}`)
  }

  if (agg.bbs.signed || agg.bbs.already || agg.bbs.failed) {
    const parts = [`成功 ${agg.bbs.signed}`]
    if (agg.bbs.already) parts.push(`已签 ${agg.bbs.already}`)
    if (agg.bbs.failed) parts.push(`失败 ${agg.bbs.failed}`)
    lines.push(`社区：${parts.join('、')}`)
  }

  if (agg.cloud.signed || agg.cloud.none || agg.cloud.failed) {
    const parts = [`成功 ${agg.cloud.signed}`]
    if (agg.cloud.none) parts.push(`未获得 ${agg.cloud.none}`)
    if (agg.cloud.failed) parts.push(`失败 ${agg.cloud.failed}`)
    lines.push(`云游戏：${parts.join('、')}`)
  }
  if (agg.cloudZzz.signed || agg.cloudZzz.none || agg.cloudZzz.failed) {
    const parts = [`成功 ${agg.cloudZzz.signed}`]
    if (agg.cloudZzz.none) parts.push(`未获得 ${agg.cloudZzz.none}`)
    if (agg.cloudZzz.failed) parts.push(`失败 ${agg.cloudZzz.failed}`)
    lines.push(`云绝区零：${parts.join('、')}`)
  }

  if (agg.failures.length) {
    lines.push('')
    lines.push('失败：')
    for (const item of agg.failures.slice(0, 20)) lines.push(`- ${item}`)
    if (agg.failures.length > 20) lines.push(`- …另有 ${agg.failures.length - 20} 条`)
  } else if (withSuccess) {
    lines.push('')
    lines.push('全部完成，无失败。')
  }

  return lines.join('\n')
}

/**
 * `#签到状态` 文本
 * @param {{user: object, config: object, cloudAuthorized?: boolean}} p
 * @returns {string}
 */
export function buildStatus ({ user, config = {}, cloudAuthorized = false, cloudZzzReady = false }) {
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
    ? `云游戏：云原神 开启（${cloudAuthorized ? '已授权' : '未授权，发 #云原神扫码登陆'}）`
    : '云游戏：关闭')
  const zzzOn = config.cloud?.zzz === true
  lines.push(zzzOn
    ? `云绝区零：开启（${cloudZzzReady ? '已配置 token' : '未配置，发 #云绝区零token <token>'}）`
    : '云绝区零：关闭')
  lines.push(`定时：${config.schedule || '0 0 5 * * ?'}`)
  return lines.join('\n')
}
