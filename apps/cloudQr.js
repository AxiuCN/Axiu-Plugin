/**
 * #云游戏扫码登陆 —— 米哈游云游戏通用授权（云原神 / 云绝区零）
 *
 * 云游戏签到要的是「网页登录会话」（webVerifyForGame 认会话、不认 stoken / cookie_token），
 * 所以用云游戏自己的 app_id 扫一次码，把会话 cookie 存下来给签到复用。
 * 会话是**账号级**的：一次授权同时覆盖云原神与云绝区零（webVerifyForGame 换个 game_biz 即可），
 * 授权按米游社账号（stuid）分别保存，见 model/cloudStore.js。
 */
import plugin from '../../../lib/plugins/plugin.js'
import { render } from '../components/render.js'
import { getPluginConfig } from '../components/config.js'
import {
  createCloudQr,
  queryCloudQr,
  probeCloudCandidates,
  cookieCandidates,
  cloudDeviceId
} from '../model/cloudAuth.js'
import { webLogin, resolveCloudGame } from '../model/signin/cloudGenshin.js'
import { saveCloudCookie } from '../model/cloudStore.js'
import { LOG_PREFIX } from '../components/constants.js'

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))
const POLL_INTERVAL = 2000
const POLL_ROUNDS = 90

export class CloudQrApp extends plugin {
  constructor () {
    super({
      name: '[Axiu-Plugin] 云游戏扫码登陆',
      dsc: '米哈游云游戏网页授权（扫码），供云原神 / 云绝区零签到使用',
      event: 'message',
      priority: -10000,
      rule: [
        {
          // 必须带「云」：云星铁没有签到业务，但米哈游云游戏的扫码接口是通用的，所以也算进来；
          // 不能吃掉普通的 #扫码登录 / #登录（那是 apps/qrLogin.js 的 stoken 体系入口）
          reg: '^#(?:云(?:游戏|原神|星铁|崩铁|绝区零)?(?:扫码)?登(?:录|陆|入)|(?:扫码)?登(?:录|陆|入)云(?:游戏|原神|星铁|崩铁|绝区零)?)$',
          fnc: 'cloudQrLogin',
          permission: 'all',
          log: true
        }
      ]
    })
  }

  /** 取扫码确认后归属的米游社账号：先看 user_info，再看会话 cookie */
  _stuidOf (userInfo, cookie) {
    const info = userInfo || {}
    const fromInfo = info.aid || info.uid || info.account_id || info.stuid
    if (fromInfo) return String(fromInfo)
    const matched = String(cookie || '').match(/(?:^|[;&]\s*)(?:account_id_v2|ltuid_v2|account_id|ltuid)=(\d+)/i)
    return matched ? matched[1] : ''
  }

  async cloudQrLogin (e) {
    const cfg = getPluginConfig()?.signin || {}
    // 允许先授权后开开关：开关只管签到，不影响这次授权
    const cloudEnabled = cfg.cloud?.genshin === true || cfg.cloud?.zzz === true

    const deviceId = cloudDeviceId(e.user_id)
    const guardKey = 'Axiu-Plugin:cloudQr:' + e.user_id
    try {
      const acquired = await redis.set(guardKey, '1', { EX: 300, NX: true })
      if (acquired !== 'OK') {
        await e.reply('上一个二维码还没扫完，请稍后再试（或等它过期）')
        return true
      }
    } catch { /* redis 不可用时不做防抖 */ }

    let qrMsgId = null
    try {
      const created = await createCloudQr({ deviceId })
      if (!created.ok) {
        await e.reply('获取云原神二维码失败(' + created.retcode + ')：' + (created.message || '接口无响应'))
        return true
      }

      const img = await render('qrCode', 'index', { url: created.url })
      if (!img) {
        await e.reply('二维码渲染失败，请稍后再试')
        return true
      }
      const sent = await e.reply([segment.at(e.user_id), '请使用米游社 App 扫描二维码授权云原神', img])
      qrMsgId = sent?.message_id || sent

      let confirmed = null
      let scanned = false
      for (let i = 0; i < POLL_ROUNDS; i++) {
        await sleep(POLL_INTERVAL)
        const res = await queryCloudQr({ ticket: created.ticket, deviceId })
        if (res.retcode && res.retcode !== 0 && res.retcode !== -3505) {
          await e.reply(res.message || '二维码已过期，请重新发送指令', true)
          return true
        }
        if (res.status === 'Scanned' && !scanned) {
          scanned = true
          logger.mark(LOG_PREFIX + ' 云原神二维码已扫描 user=' + e.user_id)
          if (qrMsgId) {
            try { e.group?.recallMsg?.(qrMsgId) || e.friend?.recallMsg?.(qrMsgId) } catch {}
          }
          await e.reply('已扫描，请在手机上确认授权', true)
        }
        if (res.status === 'Confirmed') {
          confirmed = res
          break
        }
      }

      if (!confirmed) {
        await e.reply('等待超时，请重新发送 #云游戏扫码登陆', true)
        return true
      }

      // 会话 cookie 可能落在 Set-Cookie，也可能在 tokens[]，逐个试
      const candidates = cookieCandidates({
        setCookies: [...(created.setCookie || []), ...(confirmed.setCookie || [])],
        tokens: confirmed.tokens
      })
      if (!candidates.length) {
        await e.reply('授权已确认，但没有拿到会话 cookie，请把这条消息反馈给维护者', true)
        return true
      }

      const probed = await probeCloudCandidates({ candidates, deviceId })
      const stuid = this._stuidOf(
        confirmed.userInfo || probed.userInfo,
        probed.cookie || candidates[candidates.length - 1]
      )
      if (!probed.ok) {
        await e.reply('授权已确认，但会话校验未通过(' + probed.retcode + ')：' + (probed.message || '接口无响应'))
        await e.reply('可能是该账号没开通过云原神：请先在浏览器打开一次 mhyy.mihoyo.com 再试')
        return true
      }
      if (!stuid) {
        await e.reply('会话校验通过，但没解析出米游社账号 ID，请把这条消息反馈给维护者', true)
        return true
      }

      const saved = saveCloudCookie(e.user_id, stuid, probed.cookie)
      if (!saved) {
        await e.reply('会话已通过，但保存失败（检查数据目录写权限）', true)
        return true
      }

      // 立刻给每个云游戏换一次 combo_token，确认这条链路真的能用
      const report = []
      for (const gameKey of ['genshin', 'zzz']) {
        const game = resolveCloudGame(gameKey)
        const login = await webLogin({ ck: probed.cookie, deviceId, gameKey })
        report.push(game.name + '：' + (login.ok
          ? '可用'
          : '换票失败(' + login.retcode + ' ' + (login.message || '接口无响应') + ')'))
      }
      logger.mark(LOG_PREFIX + ' 云游戏授权成功 stuid=' + stuid + ' qq=' + e.user_id + ' | ' + report.join('；'))
      await e.reply('云游戏授权成功（账号 ' + stuid + '），现在可以发 #签到 了' +
        (cloudEnabled ? '' : '（云游戏签到还没开启，记得在锅巴里打开）'), true)
      await e.reply(report.join('\n'))
      if (report.some(line => line.includes('换票失败'))) {
        await e.reply('会话已保存，失败的那项下次签到会再试；持续失败请把这条消息反馈给维护者')
      }
      return true
    } finally {
      try { await redis.del(guardKey) } catch { /* ignore */ }
    }
  }
}