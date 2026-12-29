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
import { bindCk, prepareBinding } from '../model/mys/ckBind.js'
import { parseCredential } from '../model/mys/qrInterop.js'
import { LOG_PREFIX } from '../components/constants.js'
import { withAt } from '../components/atSegment.js'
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
    if (!this._qrEnabled()) {
      e.reply('扫码登录功能已关闭')
      return true
    }
    const qr = new QrLogin(e)
    await qr.init()

    const res = await qr.qrCodeLogin()
    if (!res?.data) return true

    const { url, ticket } = res.data

    // 渲染 QR 码 HTML 页面
    const imgRet = await render('qrCode', 'index', { url })
    if (!imgRet) {
      e.reply('QR码渲染失败，请稍后再试')
      return true
    }
    // 发送 QR 码；群聊 @ 绑定者（对齐逍遥），私聊不能带 at 段（OneBot 1400）
    const replyResult = await e.reply(withAt(e, '\n请使用米游社扫描二维码登录', imgRet))
    const qrMsgId = replyResult?.message_id || replyResult

    // 轮询等待扫码（传入消息ID，扫码后自动撤回QR码）
    const loginRes = await qr.GetQrCode(ticket, qrMsgId)
    if (!loginRes) return true

    if (await this._bindSkCK(e, loginRes)) {
      broadcastLogin(e, { stoken: loginRes.stoken })
    }
    return true
  }

  /** 先校验 CK 和账号归属，再保存 SK。未完成的登录不广播。 */
  async _bindSkCK (e, loginRes) {
    const sk = parseCredential(loginRes.stoken)
    if (!sk.stoken || !sk.stuid || sk.stuid !== parseCredential(loginRes.cookie).stuid) {
      await e.reply('扫码凭据缺失或账号不一致，未绑定，请重新扫码')
      return false
    }
    let bound
    try {
      bound = await bindCk(e, loginRes.cookie)
    } catch (err) {
      logger?.warn(`${LOG_PREFIX} 自动绑定CK失败: QQ=${e.user_id} ${err.name}`)
      const reason = /已绑定其他 QQ/.test(err.message) ? '该账号已绑定其他 QQ' : '请稍后重新扫码'
      await e.reply(`自动绑定CK失败：${reason}`)
      return false
    }

    const sendMsg = []
    // 避免把凭据和临时回执处理器留在原消息上。
    const event = Object.create(e)
    event.reply = msg => sendMsg.push({ message: msg })
    let saved = false
    try {
      saved = await this._bindStoken(event, loginRes, sk, bound.binding)
    } catch (err) {
      logger?.warn(`${LOG_PREFIX} 保存SK失败: QQ=${e.user_id} ${err.name}`)
    }
    if (!saved) {
      await e.reply('本次 SK 未保存，请核对当前绑定后重新扫码。')
      return false
    }
    sendMsg.unshift({ message: '扫码登录成功，Bot大部分功能已开放' })
    const target = e.isGroup ? e.group : e.friend
    await e.reply(await target.makeForwardMsg(sendMsg))
    return true
  }

  /** 扫码成功后绑定 stoken（对齐逍遥 bindStoken） */
  async _bindStoken (e, loginRes, { stuid, stoken, ltoken, mid }, binding) {
    const user = new QrUser(e)

    // 设置 stoken 消息格式供 seachUid 解析
    e.sk = new Map(Object.entries({ stuid, stoken, ltoken, mid }).filter(([, v]) => v))

    e.uid = e.sk.get('stuid')
    e.region = getServer(e.uid)
    e.raw_message = loginRes.stoken

    // GetQrCode 已换票，复用刚才校验过的 cookie。
    const { cookieToken } = parseCredential(loginRes.cookie)
    if (!cookieToken) return false
    return user.seachUid({ data: { cookie_token: cookieToken } }, binding)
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
      e.reply('请先绑定stoken\n发送【#扫码登录】进行绑定')
      return true
    }

    const isGet = /获取/.test(e.msg)
    if (!e.isPrivate && isGet) {
      e.reply('请私聊发送')
      return true
    }

    const user = new QrUser(e)
    const sendMsg = []
    /** 刷新成功的账号（只回一条汇总，不逐账号刷屏） */
    const refreshed = []
    e._reply = e.reply
    e.reply = (msg) => { sendMsg.push(msg) }

    try {
      // 先固定整批原绑定。前一个账号等接口时，后一个账号可能已经被解绑。
      if (!isGet) {
        for (const acc of accounts) {
          if (!acc.canExchange) continue
          try {
            acc.candidate = await prepareBinding(acc.stuid)
          } catch {
            e.reply(`账号 ${acc.stuid}，读取原绑定失败，本次未刷新`)
          }
        }
      }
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
          e.reply(`${label},stoken不是v2_格式，无法刷新，请重新扫码登录`)
          continue
        }

        // 老 getCookieAccountInfoBySToken 已废弃（-464），改走换票接口：
        // dst_token_type=2 → ltoken_v2；dst_token_type=4 → cookie_token_v2
        // 换票必须带 mid，早期条目缺 mid 时只能重新扫码
        if (!acc.mid) {
          e.reply(`${label},stoken缺少mid，无法刷新，请重新扫码登录`)
          continue
        }
        if (!isGet && !acc.candidate) continue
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
        const cookie = buildV2Cookie({ stuid: acc.stuid, mid: acc.mid, ltoken, cookieToken })

        if (isGet) {
          sendMsg.push(label, cookie)
        } else {
          // 绑定到 V3 cookie 系统
          try {
            const checkTicket = async () => (await listSkAccounts(e.user_id)).some(current =>
              current.stuid === acc.stuid && current.stoken === acc.stoken && current.mid === acc.mid)
            await bindCk(e, cookie, { candidate: acc.candidate, checkTicket })
            refreshed.push(label)
          } catch (err) {
            logger.error(`${LOG_PREFIX} 绑定cookie失败: ${err.message}`)
            e.reply(`${label},绑定cookie失败：${err.message}`)
          }
        }
      }

      // 刷新成功：原来成功分支一条消息都不发，命令看起来像没反应
      if (refreshed.length > 0) {
        e.reply(`CK 刷新完成：${refreshed.length} 个账号\n${refreshed.join('\n')}`)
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
