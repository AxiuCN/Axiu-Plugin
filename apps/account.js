/** 账号管理 — sk / ck / uid 三层
 *  视图：仅私聊（#我的ck / #我的sk），凭据泄漏警告
 *  列表：#uid 一张图（含来源标记与全局序号）
 *  删除：#删除uidN / #删除ckN / #删除skN（删除后重发 #uid 图）
 */
import plugin from '../../../lib/plugins/plugin.js'
import path from 'node:path'
import NoteUser from '../model/mys/NoteUser.js'
import { buildAccountView, resolveRow, resolveCurrentRow, listSkAccounts } from '../model/mys/accountView.js'
import { deleteUid, deleteCk, deleteSk } from '../model/mys/accountOps.js'
import { checkCkStatus } from '../model/mys/checkCkStatus.js'
import { render } from '../components/render.js'
import { LOG_PREFIX } from '../components/constants.js'

const QR_TIP = '请「#扫码登录」'
const WARN = '⚠️ 以下内容包含账号凭据，请勿截图或转发；泄漏可能导致账号被盗。'
const GAME_NAME = { gs: '原神', sr: '星穹铁道', zzz: '绝区零' }
const MIAO_RESOURCE = path.resolve('plugins/miao-plugin/resources').replace(/\\/g, '/') + '/'

export class accountManager extends plugin {
  constructor () {
    super({
      name: '[Axiu-Plugin] 账号管理',
      dsc: '米游社账号 sk / ck / uid 查看与解绑',
      event: 'message',
      priority: -10000,
      rule: [
        { reg: /^#(我的|查看)(ck|cookie)$/i, fnc: 'myCk', permission: 'all', log: true },
        { reg: /^#(我的|查看)(sk|stoken)$/i, fnc: 'mySk', permission: 'all', log: true },
        { reg: /^#uid(\d*)$/i, fnc: 'uidCmd', permission: 'all', log: true },
        { reg: /^#删除(uid|ck|sk|stoken)(\d*)$/i, fnc: 'delCmd', permission: 'all', log: true },
        { reg: /^#检查\s*c(oo)?k(ie)?\s*(状态)?$/i, fnc: 'checkCk', permission: 'all', log: true }
      ]
    })
  }

  // ==================== 视图：仅私聊 ====================

  /** #我的ck / #我的cookie —— 一条文本 */
  async myCk (e) {
    if (e.isGroup) {
      await e.reply('请私聊查看')
      return true
    }
    const user = await NoteUser.create(e)
    const items = []
    for (const [ltuid, mys] of Object.entries(user.mysUsers || {})) {
      if (!mys?.ck) continue
      const uids = []
      for (const game of ['gs', 'sr', 'zzz']) {
        for (const uid of mys.uids?.[game] || []) uids.push(`${uid}（${GAME_NAME[game]}）`)
      }
      items.push([`[${items.length + 1}] ltuid ${ltuid}`, `绑定 UID：${uids.join('、') || '无'}`, `CK：${mys.ck}`].join('\n'))
    }
    if (!items.length) {
      await e.reply(`当前未绑定 CK，${QR_TIP}`)
      return true
    }
    await e.reply([WARN, '', ...items].join('\n'))
    return true
  }

  /** #我的sk / #我的stoken —— 一条文本 */
  async mySk (e) {
    if (e.isGroup) {
      await e.reply('请私聊查看')
      return true
    }
    const accounts = await listSkAccounts(e.user_id)
    if (!accounts.length) {
      await e.reply(`当前未绑定 sk，${QR_TIP}`)
      return true
    }
    const items = accounts.map((acc, i) => {
      const uids = acc.uids.map(u => `${u.uid}（${GAME_NAME[u.game] || u.game}）`).join('、')
      const exchange = acc.canExchange ? '可换票' : (acc.isV2 ? '缺少 mid，不可换票' : '非 v2，不可换票')
      return [`[${i + 1}] stuid ${acc.stuid}`, `角色 UID：${uids}`, `stoken：${acc.stoken}`, `换票：${exchange}`].join('\n')
    })
    await e.reply([WARN, '', ...items].join('\n'))
    return true
  }

  // ==================== 列表与切换 ====================

  /** #uid / #uidN */
  async uidCmd (e) {
    const match = e.msg.match(/^#uid(\d*)$/i)
    const index = Number(match?.[1] || 0)
    const user = await NoteUser.create(e)

    if (!index) {
      const view = await buildAccountView(user)
      if (!view.rows.length) {
        await e.reply(`当前没有绑定账号或 UID，${QR_TIP}`)
        return true
      }
      await this.replyView(e, view)
      return true
    }

    const found = await resolveRow(user, index)
    if (!found) {
      await e.reply('序号不存在，发送 #uid 查看当前列表')
      return true
    }
    user.setMainUid(found.row.uid, found.row.game)
    await this.replyView(e, await buildAccountView(user))
    return true
  }

  /** 渲染并回复账号图 */
  async replyView (e, view) {
    await fillProfiles(view)
    const img = await render('uid', 'uid-list', { games: view.games, rows: view.rows, _miao_path: MIAO_RESOURCE, element: 'hydro' })
    if (!img) {
      await e.reply('账号图渲染失败，请稍后再试')
      return false
    }
    await e.reply(img)
    return true
  }

  // ==================== 删除 ====================

  /** #删除uidN / #删除ckN / #删除skN */
  async delCmd (e) {
    const match = e.msg.match(/^#删除(uid|ck|sk|stoken)(\d*)$/i)
    if (!match) return false
    const kind = match[1].toLowerCase() === 'stoken' ? 'sk' : match[1].toLowerCase()
    const index = Number(match[2] || 0)

    // 注册 UID 必须点名：不带序号推不出「所属账号」
    if (!index && kind === 'uid') {
      await e.reply('请带上序号，例如 #删除uid1\n发送 #uid 查看序号')
      return true
    }

    const user = await NoteUser.create(e)
    // 不带序号 = 删「当前生效 UID 所属账号」（原神 → 星铁 → 绝区零，取第一个有主 UID 的）
    const found = index ? await resolveRow(user, index) : await resolveCurrentRow(user)
    if (!found) {
      await e.reply(index ? '序号不存在，发送 #uid 查看当前列表' : `当前没有生效账号，${QR_TIP}`)
      return true
    }

    try {
      if (kind === 'uid') await deleteUid(user, found.row)
      else if (kind === 'ck') await deleteCk(user, found.row)
      else await deleteSk(user, found.row)
    } catch (err) {
      logger?.warn(`${LOG_PREFIX}[账号管理] 删除 ${kind} 失败: ${err.message}`)
      await e.reply(err.message || '删除失败，请稍后再试')
      return true
    }

    // 删除后重发列表图
    await this.replyView(e, await buildAccountView(user))

    // 删 sk 要把下游插件的副本也清掉：xiaoyao 的 sk 在 stoken 回退链里，不清就会「复活」
    if (kind === 'sk') return false
    return true
  }

  // ==================== CK 状态 ====================

  /** #检查ck状态 */
  async checkCk (e) {
    const user = await NoteUser.create(e)
    const cks = Object.entries(user.mysUsers || {}).filter(([, mys]) => mys?.ck)
    if (!cks.length) {
      await e.reply(`当前未绑定 CK，${QR_TIP}`)
      return true
    }

    const lines = []
    for (const [ltuid, mys] of cks) {
      const ret = await checkCkStatus(mys.ck)
      lines.push(`#${lines.length + 1} [CK:${ltuid}] ${ret.status === 0 ? '正常' : '异常'}`)
      if (ret.uids?.length) lines.push(`绑定 UID：${ret.uids.join(', ')}`)
      if (ret.status !== 0) lines.push(ret.msg)
    }
    await e.reply(lines.join('\n'))
    return true
  }
}

/**
 * 为 uid 行补充面板信息（名称/等级/头像/背景）；miao 不可用时跳过
 * @param {object} view buildAccountView 的返回值
 * @returns {Promise<void>}
 */
async function fillProfiles (view) {
  let Player
  try {
    ({ Player } = await import('../../../miao-plugin/models/index.js'))
  } catch {
    return
  }
  if (!Player) return
  for (const row of view.rows) {
    try {
      const player = Player.create(row.uid, row.game)
      if (!player) continue
      row.name = player.name || ''
      row.level = player.level || ''
      const imgs = player.faceImgs || {}
      row.face = imgs.face || ''
      row.banner = imgs.banner || ''
    } catch { /* 无面板数据时忽略 */ }
  }
}
