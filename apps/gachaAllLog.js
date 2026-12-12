/** 全部抽卡记录 — 各卡池汇总
 *  #全部记录 / #全部抽卡记录（星铁走 * / #星铁 前缀）
 *  一池一卡：抽数、五星统计、五星历史与五星序列；数据来自自有 gachaStore。
 */

import plugin from '../../../lib/plugins/plugin.js'
import { render } from '../components/render.js'
import { resolveTarget } from '../components/targetUser.js'
import { resolveGachaUid } from '../model/mys/gachaTransfer.js'
import { buildAllLog } from '../model/mys/gachaAll.js'
import { LOG_PREFIX } from '../components/constants.js'

export class gachaAllLog extends plugin {
  constructor () {
    super({
      name: '[Axiu-Plugin] 全部抽卡记录',
      dsc: '按卡池汇总全部抽卡记录与五星序列',
      event: 'message',
      // 早于 genshin gcLog(300)：#全部记录 两边都有，谁先谁答
      priority: 5,
      rule: [
        {
          reg: /^#(原神|星铁)?全部(抽卡|祈愿)?(记录|祈愿|分析)$/,
          fnc: 'allLog',
          permission: 'all',
          log: true
        }
      ]
    })
  }

  async allLog (e) {
    const game = e.isSr ? 'sr' : 'gs'
    const target = await resolveTarget(e)
    const boundUid = target.user.getUid(game)
    // @ 别人时不带入发送者的命令参数 UID（e.uid），只用被 @ 者自己的绑定
    const uid = resolveGachaUid({ game, qq: target.qq, uid: target.isSelf ? e.uid : '', boundUid })
    const emptyTip = target.isSelf
      ? `暂无抽卡记录\n${this.updateTip(game)}`
      : '对方暂无抽卡记录'
    if (!uid) {
      await e.reply(emptyTip)
      return true
    }

    const data = await buildAllLog({ qq: target.qq, uid, game })
    if (!data.data.length) {
      await e.reply(emptyTip)
      return true
    }

    try {
      // _miao_path 由 components/render.js 统一注入
      const img = await render('gacha', 'all-log', data, 'jpeg')
      if (!img) {
        await e.reply('[Axiu-Plugin] 抽卡记录出图失败，请重试。')
        return true
      }
      await e.reply(img)
    } catch (err) {
      logger?.error(`${LOG_PREFIX}[全部记录] 出图失败: ${err?.message ?? err}`)
      await e.reply('[Axiu-Plugin] 抽卡记录出图失败，请重试。')
    }
    return true
  }

  /** 「暂无记录」时的下一步提示 */
  updateTip (game) {
    return game === 'sr'
      ? '可发送【*更新星铁抽卡记录】更新，或【*导入记录】导入旧记录'
      : '可发送【#更新抽卡记录】更新，或【#导入记录】导入旧记录'
  }
}