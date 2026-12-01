/** 实时便笺（体力）
 *  数据来自 dailyNote 接口，一张图；CK 过期由 ckRefresh 自动处理，缺 CK 只提示扫码。
 */
import plugin from '../../../lib/plugins/plugin.js'
import NoteUser from '../model/mys/NoteUser.js'
import { checkUidBing } from '../model/mys/userAuth.js'
import { fetchNote } from '../model/mys/note.js'
import { render } from '../components/render.js'
import { LOG_PREFIX } from '../components/constants.js'

const QR_TIP = '请「#扫码登录」'

export class dailyNote extends plugin {
  constructor () {
    super({
      name: '[Axiu-Plugin] 体力查询',
      dsc: '原神/星铁实时便笺',
      event: 'message',
      priority: 5,
      rule: [
        { reg: /^#*(原神|星铁)?(体力|树脂|查询体力)$/, fnc: 'note', permission: 'all', log: true }
      ]
    })
  }

  /** #体力 */
  async note (e) {
    const game = e.game || (e.isSr ? 'sr' : 'gs')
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

      const data = await fetchNote(uid, auth.ck, game)
      if (!data) continue

      const img = await render('note', 'note', data)
      if (!img) continue
      await e.reply(img)
      sent++
    }

    if (!sent) {
      logger?.warn(`${LOG_PREFIX}[体力] 未取到数据 game=${game} uids=${uids.join(',')}`)
      await e.reply(`未获取到体力数据，${QR_TIP}`)
    }
    return true
  }
}
