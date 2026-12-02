/** 兑换码 — 前瞻直播兑换码查询与使用
 *  #兑换码 / *兑换码 / #星铁兑换码 / #崩三兑换码 / #绝区零兑换码
 *  #兑换码使用 <cdk> / #cdk-u <cdk>（仅国际服 UID）
 *
 *  过期时间以官方文案为准，取不到才按直播结束日 + 兜底天数推算（口径见 genshin apps/exchange.js）。
 */

import plugin from '../../../lib/plugins/plugin.js'
import {
  EXCHANGE_GAMES,
  resolveGame,
  discoverActId,
  buildLiveCodes,
  useExchangeCode
} from '../model/exchange.js'
import { getUid, checkUidBing } from '../model/mys/userAuth.js'
import { LOG_PREFIX } from '../components/constants.js'

const QR_TIP = '请「#扫码登录」'

export class exchange extends plugin {
  constructor () {
    super({
      name: '[Axiu-Plugin] 兑换码',
      dsc: '前瞻直播兑换码查询与使用',
      event: 'message',
      priority: 5,
      rule: [
        {
          reg: /^(#|\*)?(原神|星铁|崩铁|崩三|崩坏三|崩坏3|绝区零)?(直播|前瞻)?兑换码$/,
          fnc: 'exchangeCodes',
          permission: 'all',
          log: true
        },
        {
          reg: /^#(原神|星铁|绝区零)?(兑换码使用|cdk-u).+/,
          fnc: 'useCode',
          permission: 'all',
          log: true
        }
      ]
    })
  }

  /** 查当期兑换码 */
  async exchangeCodes (e) {
    const game = e.game || resolveGame({ msg: e.msg, isSr: e.isSr })
    const { actId } = await discoverActId(game)
    if (!actId) {
      await e.reply('没找到当前的前瞻直播活动，请稍后再试')
      return true
    }

    const res = await buildLiveCodes({ game, actId })
    if (!res.ok) {
      await e.reply(res.reason)
      return true
    }

    const name = EXCHANGE_GAMES[game]?.name || EXCHANGE_GAMES.gs.name
    await e.reply([
      `${res.title}（${name}）`,
      `过期时间：${res.expire}`,
      ...res.codes,
      '可直接发送【#兑换码使用 <码>】兑换（仅国际服）'
    ].join('\n'))
    return true
  }

  /** 使用兑换码 */
  async useCode (e) {
    const game = e.game || resolveGame({ msg: e.msg, isSr: e.isSr })
    const cdk = String(e.msg).replace(/^#(原神|星铁|绝区零)?(兑换码使用|cdk-u)/, '').trim()
    if (!cdk) {
      await e.reply('请带上兑换码，例如【#兑换码使用 ABCD1234】')
      return true
    }

    const uid = await getUid(e)
    if (!uid) {
      await e.reply(QR_TIP)
      return true
    }

    const ckUser = await checkUidBing(String(uid), game)
    if (!ckUser?.ck) {
      await e.reply(QR_TIP)
      return true
    }

    const res = await useExchangeCode({ uid: String(uid), game, cookie: ckUser.ck, cdk })
    if (!res.ok) {
      logger?.warn(`${LOG_PREFIX}[兑换码] ${cdk} 兑换失败: ${res.reason}`)
      await e.reply(res.reason)
      return true
    }
    await e.reply(res.message)
    return true
  }
}
