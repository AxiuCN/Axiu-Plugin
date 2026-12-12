/** 实时便笺（体力）
 *  数据来自 dailyNote 接口，一张图；CK 过期由 ckRefresh 自动处理，缺 CK 只提示扫码。
 */
import plugin from '../../../lib/plugins/plugin.js'
import NoteUser from '../model/mys/NoteUser.js'
import { checkUidBing } from '../model/mys/userAuth.js'
import { fetchNote, noteFailureText } from '../model/mys/note.js'
import { render } from '../components/render.js'
import { resolveTarget, noDataTip } from '../components/targetUser.js'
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
    const target = await resolveTarget(e)
    const user = target.user

    let uids = [...new Set(user.getCkUidList(game).map(ds => String(ds.uid)))]
    if (!uids.length && user.getUid(game)) uids = [String(user.getUid(game))]
    if (!uids.length) {
      await e.reply(noDataTip({ isSelf: target.isSelf, game, hasCk: user.hasCk }))
      return true
    }

    let sent = 0
    /** 失败明细：既要进日志，也要能拼出回执 */
    const failures = []
    for (const uid of uids) {
      const auth = await checkUidBing(uid, game, target.qq)
      if (!auth?.ck) {
        failures.push({ uid, game, noCk: true, retcode: null, message: '' })
        continue
      }

      const result = await fetchNote(e, uid, auth.ck, game)
      if (!result.ok) {
        failures.push(result)
        continue
      }

      // 模板是 genshin 原版搬过来的（resources/html/player/daily-note-*）；
      // _miao_path / headImg 由 components/render.js 统一注入，调用方不要再传
      const tpl = result.game === 'sr' ? 'daily-note-sr' : 'daily-note-gs'
      const img = await render('html/player', tpl, result.view)
      if (!img) {
        failures.push({ uid, game, retcode: null, message: '图片渲染失败' })
        continue
      }
      await e.reply(img)
      sent++
    }

    if (!sent) {
      // 日志要能直接看出「哪一步失败」：无 CK / 接口 retcode / 渲染
      logger?.warn(`${LOG_PREFIX}[体力] 未取到数据 game=${game} uids=${uids.join(',')} 明细=` +
        failures.map(f => `${f.uid}:${f.noCk ? 'no-ck' : 'retcode=' + f.retcode + (f.message ? ' ' + f.message : '')}`).join(' | '))
      const real = failures.find(f => !f.noCk)
      await e.reply(real ? noteFailureText({ ...real, isSelf: target.isSelf }) : noDataTip({ isSelf: target.isSelf, game, hasCk: user.hasCk }))
    }
    return true
  }
}