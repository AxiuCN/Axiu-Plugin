/** 账号管理 — sk / ck / uid 三层
 *  视图：仅私聊（#我的ck / #我的sk），凭据泄漏警告
 *  列表：#uid 一张图（含来源标记；序号按游戏分区，每个分区从 1 起）
 *  删除：#删除uidN / #删除ckN / #删除skN（删除后重发 #uid 图）
 *  绑定：#绑定uid 123456789（只登记 UID，不建 CK；不鼓励只绑定）
 *
 *  游戏分区由命令前缀决定，与 genshin 原版一致：不带前缀 = 原神，
 *  `*`（框架改写为 `#星铁`）= 星铁，`%`（`#绝区零`）= 绝区零。
 *  所以规则里必须带可选游戏组，否则 `*uid` 之类会被框架改写后全部落空。
 */
import plugin from '../../../lib/plugins/plugin.js'
import NoteUser from '../model/mys/NoteUser.js'
import { buildAccountView, resolveRow, resolveCurrentRow, listSkAccounts, toUidListView } from '../model/mys/accountView.js'
import { deleteUid, deleteCk, deleteSk } from '../model/mys/accountOps.js'
import { checkCkStatus } from '../model/mys/checkCkStatus.js'
import { isValidUid } from '../components/mysFields.js'
import { GAMES as GAME_LIST, GAME_MAP, gameAliasPattern, gameKeyOfAlias } from '../components/games.js'
import { render } from '../components/render.js'
import { LOG_PREFIX } from '../components/constants.js'

const QR_TIP = '请「#扫码登录」'
const WARN = '⚠️ 以下内容包含账号凭据，请勿截图或转发；泄漏可能导致账号被盗。'
/** 游戏展示名（缺失时回落 key） */
const gameName = key => GAME_MAP[key]?.name || key
/** 命令里可写的游戏名/别名（来自注册表，长的优先） */
const ALIAS_RE = gameAliasPattern()
/** #uid / #uidN */
const RE_UID = new RegExp(`^#(${ALIAS_RE})?uid(\\d*)$`, 'i')
/** #删除uidN / #删除ckN / #删除skN（兼容原版的空格/加号写法与「解绑」别名） */
const RE_DEL = new RegExp(`^#(${ALIAS_RE})?(删除|解绑)(uid|ck|sk|stoken)[\\s+]*(\\d*)$`, 'i')
/** #绑定uid 123456789 / #绑定 123456789（数字位数放宽到 6~12 是为了给格式提示而不是静默） */
const RE_BIND = new RegExp(`^#(${ALIAS_RE})?绑定(uid)?[\\s+]*(\\d{6,12})$`, 'i')

/**
 * 账号命令的游戏分区：显式游戏名/别名 > 框架或 gamePrefix 设的 `e.game` > 原神
 * @param {object} e 事件
 * @param {string} [prefix] 正则里命中到的游戏名
 * @returns {string}
 */
function cmdGame (e, prefix = '') {
  const named = gameKeyOfAlias(prefix)
  if (named) return named
  return GAME_MAP[e?.game] ? e.game : 'gs'
}

export class accountManager extends plugin {
  constructor () {
    super({
      name: '[Axiu-Plugin] 账号管理',
      dsc: '米游社账号 sk / ck / uid 查看与解绑',
      event: 'message',
      priority: -10000,
      rule: [
        { reg: new RegExp(`^#(${ALIAS_RE})?(我的|查看)(ck|cookie)$`, 'i'), fnc: 'myCk', permission: 'all', log: true },
        { reg: new RegExp(`^#(${ALIAS_RE})?(我的|查看)(sk|stoken)$`, 'i'), fnc: 'mySk', permission: 'all', log: true },
        { reg: RE_UID, fnc: 'uidCmd', permission: 'all', log: true },
        { reg: RE_DEL, fnc: 'delCmd', permission: 'all', log: true },
        { reg: RE_BIND, fnc: 'bindUid', permission: 'all', log: true },
        { reg: new RegExp(`^#(${ALIAS_RE})?检查\\s*c(oo)?k(ie)?\\s*(状态)?$`, 'i'), fnc: 'checkCk', permission: 'all', log: true }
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
      for (const { key: game } of GAME_LIST) {
        for (const uid of mys.uids?.[game] || []) uids.push(`${uid}（${gameName(game)}）`)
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
      const uids = acc.uids.map(u => `${u.uid}（${gameName(u.game)}）`).join('、')
      const exchange = acc.canExchange ? '可换票' : (acc.isV2 ? '缺少 mid，不可换票' : '非 v2，不可换票')
      return [`[${i + 1}] stuid ${acc.stuid}`, `角色 UID：${uids}`, `stoken：${acc.stoken}`, `换票：${exchange}`].join('\n')
    })
    await e.reply([WARN, '', ...items].join('\n'))
    return true
  }

  // ==================== 列表与切换 ====================

  /** #uid / #uidN（*uid / %uid 由框架改写为 #星铁uid / #绝区零uid） */
  async uidCmd (e) {
    const match = e.msg.match(RE_UID)
    const index = Number(match?.[2] || 0)
    /** 序号落在哪个分区：不带前缀是原神 */
    const game = cmdGame(e, match?.[1] || '')
    const user = await NoteUser.create(e)

    if (!index) {
      // 不带序号：三种前缀出同一张全图（原版行为），序号按各分区从 1 起
      const view = await buildAccountView(user)
      if (!view.rows.length) {
        await e.reply(`当前没有绑定账号或 UID，${QR_TIP}`)
        return true
      }
      await this.replyView(e, view)
      return true
    }

    const found = await resolveRow(user, index, game)
    if (!found) {
      await e.reply(`${gameName(game)}分区没有第 ${index} 个 UID，发送 #uid 查看当前列表`)
      return true
    }
    if (found.row.skOnly) {
      const mark = found.view.games.find(g => g.key === game).mark
      await e.reply(`该角色仅有 SK，暂不能切换。请先发送「${mark}绑定uid ${found.row.uid}」或「#扫码登录」`)
      return true
    }
    user.setMainUid(found.row.uid, found.row.game, false)
    await user.save()
    await this.replyView(e, await buildAccountView(user))
    return true
  }

  /** 渲染并回复账号图 */
  async replyView (e, view) {
    await fillProfiles(view)
    const img = await render('html/user', 'uid-list', { ...toUidListView(view), element: 'hydro' })
    if (!img) {
      await e.reply('账号图渲染失败，请稍后再试')
      return false
    }
    await e.reply(img)
    return true
  }

  // ==================== 绑定 UID ====================

  /**
   * #绑定uid 123456789 / *绑定uid 123456789 / #绑定 123456789
   *
   * 只登记 UID（`type: 'reg'`），不建立 CK——原版就有这条命令；
   * 但口径仍是「不鼓励只绑定」：能查多少取决于有没有登录状态，回执要说明并引导扫码。
   * @param {object} e 事件
   * @returns {Promise<boolean>}
   */
  async bindUid (e) {
    const match = e.msg.match(RE_BIND)
    const uid = String(match?.[3] || '')
    const game = cmdGame(e, match?.[1] || '')
    if (!isValidUid(uid, game)) {
      const item = GAME_MAP[game]
      const tip = ['gs', 'sr', 'zzz'].includes(game)
        ? 'UID 格式不对（应为 8~10 位数字），例如 #绑定uid 123456789'
        : `UID 格式不对（${gameName(game)} 应为 ${item.uidHint}），例如 #${item.short}绑定uid ${item.uidExample}`
      await e.reply(tip)
      return true
    }
    const user = await NoteUser.create(e)
    await user.addRegUid(uid, game)
    logger?.info(`${LOG_PREFIX}[账号管理] 登记 UID=${uid} game=${game} qq=${e.user_id}`)
    await e.reply([
      `已登记${gameName(game)} UID ${uid}`,
      '这是「只绑定 UID」，不含登录状态',
      `要查角色、体力、探索等自己的数据，请${QR_TIP}`
    ].join('\n'))
    return true
  }

  // ==================== 删除 ====================

  /** #删除uidN / #删除ckN / #删除skN（序号指该游戏分区内的第 N 条） */
  async delCmd (e) {
    const match = e.msg.match(RE_DEL)
    if (!match) return false
    const namedGame = gameKeyOfAlias(match[1] || '')
    const kind = match[3].toLowerCase() === 'stoken' ? 'sk' : match[3].toLowerCase()
    const index = Number(match[4] || 0)

    // 注册 UID 必须点名：不带序号推不出「所属账号」
    if (!index && kind === 'uid') {
      await e.reply('请带上序号，例如 #删除uid1\n发送 #uid 查看序号')
      return true
    }

    const user = await NoteUser.create(e)
    // 带序号：删该分区第 N 条；不带序号：删「当前生效 UID 所属账号」——
    // 写了游戏名就只认这个分区，没写则按注册表顺序取第一个有主 UID 的游戏
    const found = index
      ? await resolveRow(user, index, cmdGame(e, match[1] || ''))
      : await resolveCurrentRow(user, namedGame)
    if (!found) {
      await e.reply(index
        ? `${gameName(cmdGame(e, match[1] || ''))}分区序号不存在，发送 #uid 查看当前列表`
        : `当前没有生效账号，${QR_TIP}`)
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
    if (kind === 'uid' && found.row.source === 'sk') {
      await e.reply(`已撤销 UID ${found.row.uid} 的手动登记，保留该角色的 SK`)
    }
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
/** miao 不可用只提示一次，避免每张图刷一行 */
let warnedNoMiao = false

async function fillProfiles (view) {
  let Player
  try {
    ({ Player } = await import('../../miao-plugin/models/index.js'))
  } catch (err) {
    if (!warnedNoMiao) {
      warnedNoMiao = true
      logger?.warn(`[Axiu-Plugin][账号管理] miao 不可用，账号页不显示角色昵称/等级：${err?.message ?? err}`)
    }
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