/** 数据总览（探索/宝箱/成就/尘歌壶/家园/声望）
 *  六条命令共用一套数据与一张图；上限表缺失或过期时按防呆显示。
 */
import plugin from '../../../lib/plugins/plugin.js'
import NoteUser from '../model/mys/NoteUser.js'
import { checkUidBing } from '../model/mys/userAuth.js'
import { fetchExplore, exploreView } from '../model/mys/roleIndex.js'
import { noteFailureText } from '../model/mys/note.js'
import { render } from '../components/render.js'
import { resolveTarget, noDataTip } from '../components/targetUser.js'
import { LOG_PREFIX } from '../components/constants.js'

const QR_TIP = '请「#扫码登录」'

export class roleIndex extends plugin {
  constructor () {
    super({
      name: '[Axiu-Plugin] 数据总览',
      dsc: '原神数据总览（探索、宝箱、成就、家园、声望）',
      event: 'message',
      priority: 5,
      rule: [
        {
          reg: /^#(宝箱|成就|尘歌壶|家园|探索|探险|声望|探险度|探索度)[ |0-9]*$/,
          fnc: 'explore',
          permission: 'all',
          log: true
        }
      ]
    })
  }

  /** 六条命令共用一个处理 */
  async explore (e) {
    const target = await resolveTarget(e)
    const user = target.user

    let uids = [...new Set(user.getCkUidList('gs').map(ds => String(ds.uid)))]
    if (!uids.length && user.getUid('gs')) uids = [String(user.getUid('gs'))]
    if (!uids.length) {
      await e.reply(noDataTip({ isSelf: target.isSelf, game: 'gs', hasCk: user.hasCk }))
      return true
    }

    let sent = 0
    /** 没有 CK 的 UID：以前是静默 continue，结果只剩一句「未获取到数据」，排查时看不出卡在哪 */
    const noCk = []
    for (const uid of uids) {
      const auth = await checkUidBing(uid, 'gs', target.qq)
      if (!auth?.ck) {
        noCk.push(uid)
        logger?.warn(`${LOG_PREFIX}[数据总览] 无可用 CK uid=${uid}`)
        continue
      }

      const data = await fetchExplore(e, uid, auth.ck)
      if (!data.ok) {
        // 把「登录失效 / 触发验证码 / 接口报错」分开说，别一律「未获取到数据」
        await e.reply(noteFailureText({ game: 'gs', retcode: data.retcode, message: data.message, isSelf: target.isSelf }))
        continue
      }

      const img = await render('html/player', 'role-explore', exploreView(uid, data.indexData, data.basicInfo))
      if (!img) continue
      await e.reply(img)
      sent++
    }

    if (!sent) {
      logger?.warn(`${LOG_PREFIX}[数据总览] 未取到数据 uids=${uids.join(',')} 无CK=${noCk.length}/${uids.length}`)
      // 「没 CK」和「接口没给数据」是两回事，回执要能指向下一步动作
      await e.reply(noCk.length === uids.length
        ? noDataTip({ isSelf: target.isSelf, game: 'gs', hasCk: user.hasCk })
        : '没取到数据，稍后再试')
    }
    return true
  }
}