/** QR 扫码登录 + 刷新CK
 *  从 xiaoyao-cvs-plugin apps/mhyTopUpLogin.js + apps/user.js 合并移植
 *  注：#更新抽卡记录 已迁移至 apps/gachaLog.js
 */

import plugin from '../../../lib/plugins/plugin.js'
import QrLogin from '../model/qrLogin.js'
import QrUser from '../model/qrUser.js'
import { listSkAccounts } from '../model/mys/accountView.js'
import { getServer } from '../model/mys/passportUtils.js'
import { render } from '../components/render.js'
import { getPluginConfig } from '../components/config.js'
import { buildV2Cookie } from '../components/mysCookie.js'
import { bindCk } from '../model/mys/ckBind.js'
import { parsePairs } from '../model/mys/qrInterop.js'
import { LOG_PREFIX } from '../components/constants.js'
import { broadcastLogin } from '../components/broadcast.js'

export class QrLoginApp extends plugin {
  constructor () {
    super({
      name: '[Axiu-Plugin] 扫码登录',
      dsc: 'QR扫码登录、刷新CK',
      event: 'message',
      priority: -10000,
      rule: [
        {
          reg: '^#(?:(?:米哈?游社?|扫码|米哈?游社?扫码)登(?:录|陆|入)|(?:扫码)?登(?:录|陆|入)米哈?游社?)$',
          fnc: 'qrCodeLogin',
          permission: 'all',
          log: true
        },
        {
          reg: '^#(刷新|更新|获取)(ck|cookie)$',
          fnc: 'updCookie',
          permission: 'all',
          log: true
        }
      ]
    })
  }

  /** 扫码登录开关（fail-closed：关闭时命令直接拒绝） */
  _qrEnabled () {
    return getPluginConfig()?.api?.qrLogin_enabled !== false
  }

  // ==================== #扫码登录 ====================

  async qrCodeLogin (e) {
    if (!e.isPrivate || e.isGroup) {
      await e.reply('请私聊我发送 #扫码登录')
      return true
    }
    if (!this._qrEnabled()) {
      e.reply('扫码登录功能已关闭')
      return true
    }
    const qr = new QrLogin(e)
    await qr.init()

    const res = await qr.qrCodeLogin()
    if (!res?.data) return true

    const { url, ticket } = res.data

    let sent
    try {
      const img = await render('qrCode', 'index', { url })
      if (img) sent = await e.reply(['请使用米游社扫描本人发起的二维码', img])
      if (!sent) return true
    } catch {
      logger.warn(`${LOG_PREFIX} 登录二维码发送失败`)
      return true
    } finally {
      if (!sent) await redis.del(`Axiu-Plugin:qrLogin:${e.user_id}`)
    }

    const loginRes = await qr.GetQrCode(ticket, sent.message_id || sent)
    if (loginRes && await this._bindSkCK(e, loginRes)) {
      broadcastLogin(e, { stoken: loginRes.stoken })
    }
    return true
  }

  async _bindSkCK (e, loginRes) {
    const { stuid, stoken, ltoken, mid } = Object.fromEntries(parsePairs(loginRes.stoken))
    try {
      await bindCk(e, loginRes.cookie, { stuid, stoken, ltoken, mid })
    } catch (err) {
      logger.warn(`${LOG_PREFIX} 扫码绑定失败（${err.name}）`)
      await e.reply('绑定失败，请稍后重新扫码')
      return false
    }
    await e.reply('扫码登录成功，发送 #uid 查看角色')
    return true
  }

  // ==================== #刷新ck ====================

  async updCookie (e) {
    if (!this._qrEnabled()) {
      e.reply('扫码登录功能已关闭')
      return true
    }
    // 按 stuid 聚合：一个米游社账号下的多个角色共用同一个 stoken，
    // 逐 uid 换票只是把同一份票换两遍（多两次 Passport 请求、多写两次库）
    const accounts = await listSkAccounts(e.user_id)
    if (!accounts.length) {
      e.reply('登录信息不可用，请私聊重新扫码登录')
      return true
    }

    const isGet = /获取/.test(e.msg)
    if (!e.isPrivate && isGet) {
      e.reply('请私聊发送')
      return true
    }

    const user = new QrUser(e)
    const sendMsg = []
    e._reply = e.reply
    e.reply = (msg) => { sendMsg.push(msg) }

    try {
      for (const acc of accounts) {
        const uid = String(acc.uids?.[0]?.uid || '')
        const uidText = (acc.uids || []).map(item => item.uid).join(', ')
        const label = acc.stuid ? `账号 ${acc.stuid}（UID: ${uidText}）` : `uid:${uid}`
        e.region = getServer(uid)
        e.uid = uid
        if (!uid) {
          logger.mark(`${LOG_PREFIX} [刷新ck] qq:${e?.user_id} uid为空，跳过`)
          continue
        }

        // v1 stoken 换不了 v2 凭证，只能重新扫码
        if (!acc.isV2) {
          e.reply('登录信息不可用，请私聊重新扫码登录')
          continue
        }

        // 老 getCookieAccountInfoBySToken 已废弃（-464），改走换票接口：
        // dst_token_type=2 → ltoken_v2；dst_token_type=4 → cookie_token_v2
        // 换票必须带 mid，早期条目缺 mid 时只能重新扫码
        if (!acc.mid) {
          e.reply('登录信息不可用，请私聊重新扫码登录')
          continue
        }
        const ex2 = await user.getData('exchange', { token: acc.stoken, mid: acc.mid, dstTokenType: 2 }, false)
        const ex4 = await user.getData('exchange', { token: acc.stoken, mid: acc.mid, dstTokenType: 4 }, false)
        const ltoken = ex2?.data?.token?.token
        const cookieToken = ex4?.data?.token?.token
        if (!ltoken || !cookieToken) {
          const fail = !ltoken ? ex2 : ex4
          e.reply(`${label},请求异常：${fail?.message || fail?.retcode}`)
          continue
        }

        // 全 v2 cookie + 兼容旧别名（与扫码登录产出一致）
        e.msg = buildV2Cookie({ stuid: acc.stuid, mid: acc.mid, ltoken, cookieToken })

        if (isGet) {
          sendMsg.push(label, e.msg)
        } else {
          // 绑定到 V3 cookie 系统
          try {
            e.ck = e.msg
            await bindCk(e, e.msg)
          } catch (err) {
            logger.error(`${LOG_PREFIX} 绑定cookie失败: ${err.message}`)
            e.reply('操作失败，请稍后重试')
          }
        }
      }

      // 合并转发结果
      if (sendMsg.length > 0) {
        // node 匿名：不携带机器人昵称（与 common.makeForwardMsg 一致）
        const msgList = sendMsg.map(msg => ({ message: msg }))
        const forwardMsg = e.isGroup
          ? await e.group.makeForwardMsg(msgList)
          : await e.friend.makeForwardMsg(msgList)
        await e._reply(forwardMsg)
      }
    } finally {
      // 还原 e.reply：中途抛异常时否则框架的错误回复会被收集器吞掉
      e.reply = e._reply
    }
    return true
  }
}
