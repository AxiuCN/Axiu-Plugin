/** 札记（原石 / 星琼）
 *  月度记录一张图；统计读本地快照（沿用 genshin 的 data/NoteData、data/SR_NoteData）。
 *  页面用 genshin 原版模板 `html/ledger/ledger-<game>` 与 `ledger-count-<game>`。
 */
import plugin from '../../../lib/plugins/plugin.js'
import NoteUser from '../model/mys/NoteUser.js'
import { checkUidBing } from '../model/mys/userAuth.js'
import MysUser from '../model/mys/MysUser.js'
import {
  fetchLedgerRaw,
  saveAndBackfill,
  backfillRecent,
  ledgerView,
  ledgerCountView,
  parseMonth
} from '../model/mys/ledger.js'
import { readAll } from '../model/mys/ledgerStore.js'
import { render } from '../components/render.js'
import { resolveTarget, noDataTip } from '../components/targetUser.js'
import { LOG_PREFIX } from '../components/constants.js'

const QR_TIP = '请发送 #扫码登录 '

export class ledger extends plugin {
  constructor () {
    super({
      name: '[Axiu-Plugin] 札记查询',
      dsc: '原石 / 星琼月度札记与统计',
      event: 'message',
      priority: 5,
      rule: [
        {
          // 单层量词：原来 `([0-9]|[一二…]+)*` 是嵌套量词，长串「一一一一…」会指数回溯（CodeQL js/redos）
          reg: /^(#原石|#*札记|#*(星铁)?星琼)((?:[0-9]|[一二两三四五六七八九十])*)月*$/,
          fnc: 'ledger',
          permission: 'all',
          log: true
        },
        {
          reg: /^(#去年|#今年|#\d{4}年)(原石|星琼|札记)统计$/,
          fnc: 'stats',
          permission: 'all',
          log: true
        },
        {
          reg: /^(#原石|#星琼|#札记)统计$/,
          fnc: 'stats',
          permission: 'all',
          log: true
        },
        {
          reg: /^#(原石|(星铁)?星琼)任务$/,
          fnc: 'ledgerTask',
          permission: 'master',
          log: true
        }
      ]
    })
  }

  /** 月度记录 */
  async ledger (e) {
    const game = /星琼|星铁/.test(e.msg) || e.isSr ? 'sr' : 'gs'
    const month = parseMonth(e.msg, game)
    if (month.error) {
      await e.reply(month.error)
      return true
    }

    const target = await resolveTarget(e)
    const user = target.user
    let uids = [...new Set(user.getCkUidList(game).map(ds => String(ds.uid)))]
    if (!uids.length && user.getUid(game)) uids = [String(user.getUid(game))]
    if (!uids.length) {
      await e.reply(noDataTip({ isSelf: target.isSelf, game, hasCk: user.hasCk }))
      return true
    }

    let sent = 0
    /** 没有 CK 的 UID：静默跳过会让日志只剩一句「未取到数据」，看不出卡在哪一步 */
    const noCk = []
    for (const uid of uids) {
      const auth = await checkUidBing(uid, game, target.qq)
      if (!auth?.ck) {
        noCk.push(uid)
        logger?.warn(`${LOG_PREFIX}[札记] 无可用 CK uid=${uid}`)
        continue
      }

      const raw = await fetchLedgerRaw(uid, auth.ck, game, month.apiMonth)
      if (!raw) continue

      const img = await render('html/ledger', `ledger-${game}`, ledgerView(game, uid, raw, month))
      if (!img) continue
      await e.reply(img)
      sent++

      // 落盘 + 补齐最近三个月（失败不影响出图）
      await saveAndBackfill({ game, uid, ck: auth.ck, year: month.year, month: month.month, raw })
        .catch(err => logger?.warn(`${LOG_PREFIX}[札记] 快照保存失败 uid=${uid}: ${err.message}`))
    }

    if (!sent) {
      logger?.warn(`${LOG_PREFIX}[札记] 未取到数据 game=${game} month=${month.label} uids=${uids.join(',')} 无CK=${noCk.length}/${uids.length}`)
      await e.reply(noCk.length === uids.length
        ? noDataTip({ isSelf: target.isSelf, game, hasCk: user.hasCk })
        : '`未获取到本月的札记数据，稍后再试')
    }
    return true
  }

  /** 全量补录（master）：遍历所有绑定账号，补齐最近三个月 */
  async ledgerTask (e) {
    const game = /星琼/.test(e.msg) ? 'sr' : 'gs'
    const label = game === 'sr' ? '星琼' : '原石'

    const accounts = []
    await MysUser.forEach(async mys => {
      if (mys?.ck && mys.hasGame(game)) accounts.push({ uid: mys.getUid(game), ck: mys.ck })
    })

    if (!accounts.length) {
      await e.reply(`没有可补录的${label}账号`)
      return true
    }

    await e.reply(`开始补录 ${accounts.length} 个账号的${label}数据，请稍候…`)

    let saved = 0
    let failed = 0
    for (const account of accounts) {
      try {
        saved += await backfillRecent({ game, uid: account.uid, ck: account.ck })
      } catch (err) {
        failed++
        logger?.warn(`${LOG_PREFIX}[札记任务] uid=${account.uid} 补录失败: ${err.message}`)
      }
      await new Promise(resolve => setTimeout(resolve, 500))
    }

    await e.reply(`${label}补录完成：${accounts.length} 个账号，新增 ${saved} 个月份${failed ? `，失败 ${failed} 个` : ''}`)
    return true
  }

  /** 统计 / 去年 / 指定年份 */
  async stats (e) {
    const game = /星琼/.test(e.msg) ? 'sr' : 'gs'
    let year = null
    if (e.msg.includes('去年')) year = new Date().getFullYear() - 1
    else if (e.msg.includes('今年')) year = new Date().getFullYear()
    else {
      const matched = e.msg.match(/(\d{4})年/)
      if (matched) year = Number(matched[1])
    }

    const target = await resolveTarget(e)
    const user = target.user
    const uids = [...new Set(user.getCkUidList(game).map(ds => String(ds.uid)))]
    if (!uids.length && user.getUid(game)) uids.push(String(user.getUid(game)))
    if (!uids.length) {
      await e.reply(noDataTip({ isSelf: target.isSelf, game, hasCk: user.hasCk }))
      return true
    }

    const uid = uids[0]
    const label = game === 'sr' ? '星琼' : '原石'

    // 先补最近三个月的快照（与原版一致：统计页要把当月也算进去）；失败只影响图表完整度，不挡出图
    const auth = await checkUidBing(uid, game, target.qq)
    if (auth?.ck) {
      await backfillRecent({ game, uid, ck: auth.ck })
        .catch(err => logger?.warn(`${LOG_PREFIX}[札记] 统计前补录失败 uid=${uid}: ${err.message}`))
    }

    const view = ledgerCountView(game, uid, readAll(game, uid), { year })
    if (!view) {
      await e.reply(year
        ? `${year}年没有可统计的${label}数据`
        : `暂无${label}统计数据，请先发送「${game === 'sr' ? '*星琼' : '#原石'}」再统计`)
      return true
    }

    const img = await render('html/ledger', `ledger-count-${game}`, view)
    if (!img) {
      await e.reply('统计图渲染失败，请稍后再试')
      return true
    }
    await e.reply(img)
    return true
  }
}