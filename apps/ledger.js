/** 札记（原石 / 星琼）
 *  月度记录一张图；仅支持最近三个月。
 */
import plugin from '../../../lib/plugins/plugin.js'
import NoteUser from '../model/mys/NoteUser.js'
import { checkUidBing } from '../model/mys/userAuth.js'
import { fetchLedger, parseMonth } from '../model/mys/ledger.js'
import { render } from '../components/render.js'
import { LOG_PREFIX } from '../components/constants.js'

const QR_TIP = '请「#扫码登录」'

export class ledger extends plugin {
  constructor () {
    super({
      name: '[Axiu-Plugin] 札记查询',
      dsc: '原石 / 星琼月度札记',
      event: 'message',
      priority: 5,
      rule: [
        {
          reg: /^(#原石|#*札记|#*(星铁)?星琼)([0-9]|[一二两三四五六七八九十]+)*月*$/,
          fnc: 'ledger',
          permission: 'all',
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

    const user = await NoteUser.create(e)
    let uids = [...new Set(user.getCkUidList(game).map(ds => String(ds.uid)))]
    if (!uids.length && user.getUid(game)) uids = [String(user.getUid(game))]
    if (!uids.length) {
      await e.reply(`未绑定可用的 UID，${QR_TIP}`)
      return true
    }

    let sent = 0
    for (const uid of uids) {
      const auth = await checkUidBing(uid, game)
      if (!auth?.ck) continue

      const data = await fetchLedger(uid, auth.ck, game, month.apiMonth, month.label)
      if (!data) continue

      const img = await render('ledger', 'ledger', data)
      if (!img) continue
      await e.reply(img)
      sent++
    }

    if (!sent) {
      logger?.warn(`${LOG_PREFIX}[札记] 未取到数据 game=${game} month=${month.label} uids=${uids.join(',')}`)
      await e.reply(`未获取到札记数据，${QR_TIP}`)
    }
    return true
  }
}
