/** 数据总览（探索/宝箱/成就/尘歌壶/家园/声望）
 *  六条命令共用一套数据与一张图；上限表缺失或过期时按防呆显示。
 */
import plugin from '../../../lib/plugins/plugin.js'
import NoteUser from '../model/mys/NoteUser.js'
import { checkUidBing } from '../model/mys/userAuth.js'
import { fetchExplore, exploreView } from '../model/mys/roleIndex.js'
import { noteFailureText } from '../model/mys/note.js'
import { render } from '../components/render.js'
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
    const user = await NoteUser.create(e)

    let uids = [...new Set(user.getCkUidList('gs').map(ds => String(ds.uid)))]
    if (!uids.length && user.getUid('gs')) uids = [String(user.getUid('gs'))]
    if (!uids.length) {
      await e.reply(`未绑定可用的 UID，${QR_TIP}`)
      return true
    }

    let sent = 0
    for (const uid of uids) {
      const auth = await checkUidBing(uid, 'gs')
      if (!auth?.ck) continue

      const data = await fetchExplore(e, uid, auth.ck)
      if (!data.ok) {
        // 把「登录失效 / 触发验证码 / 接口报错」分开说，别一律「未获取到数据」
        await e.reply(noteFailureText({ game: 'gs', uid, retcode: data.retcode, message: data.message }))
        continue
      }

      const img = await render('html/player', 'role-explore', exploreView(uid, data.indexData, data.basicInfo))
      if (!img) continue
      await e.reply(img)
      sent++
    }

    if (!sent) {
      logger?.warn(`${LOG_PREFIX}[数据总览] 未取到数据 uids=${uids.join(',')}`)
      await e.reply(`未获取到数据，${QR_TIP}`)
    }
    return true
  }
}