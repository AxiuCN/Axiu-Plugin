/**
 * #云绝区零token <x-rpc-combo_token> —— 手填云绝区零凭据
 *
 * 云绝区零没有 Web 端，combo_token 只能从客户端抓一次；si 由客户端签好，我们原样保存与透传。
 * 存档写到 data/cloud/<QQ>.yaml 的 games.zzz.comboToken，签到直接复用。
 */
import plugin from '../../../lib/plugins/plugin.js'
import NoteUser from '../model/mys/NoteUser.js'
import { saveCloudCombo } from '../model/cloudStore.js'
import { isValidCombo, signCloudZzz } from '../model/signin/cloudZzz.js'
import { LOG_PREFIX } from '../components/constants.js'

const GAMES = ['zzz', 'gs', 'sr']

export class CloudZzzApp extends plugin {
  constructor () {
    super({
      name: '[Axiu-Plugin] 云绝区零凭据',
      dsc: '保存云绝区零 x-rpc-combo_token，供云绝区零签到使用',
      event: 'message',
      priority: -10000,
      rule: [
        {
          reg: '^#云绝区零(令牌|token)',
          fnc: 'saveToken',
          permission: 'all',
          log: true
        }
      ]
    })
  }

  /** 从消息里取 token（命令后整串） */
  _tokenOf (msg) {
    return String(msg || '')
      .replace(/^#云绝区零/, '')
      .replace(/^(令牌|token)/i, '')
      .trim()
  }

  async saveToken (e) {
    const token = this._tokenOf(e.msg)
    if (!token) {
      await e.reply('用法：#云绝区零token ai=..;ci=..;oi=..;ct=..;si=..;bi=nap_cn')
      await e.reply('从云·绝区零客户端抓到 x-rpc-combo_token 后整串发来（云端登录后有效期内复用）')
      return true
    }
    if (!isValidCombo(token)) {
      await e.reply('这串不像 x-rpc-combo_token：需要包含 ai= / ct= / si=，bi 应为 nap_cn')
      return true
    }

    const user = await NoteUser.create(e)
    const mys = GAMES.map(game => user.getMysUser(game)).find(item => item?.ltuid)
    if (!mys?.ltuid) {
      await e.reply('还没绑定米游社账号，请先发 #扫码登录')
      return true
    }

    if (!saveCloudCombo(e.user_id, mys.ltuid, 'zzz', token)) {
      await e.reply('保存失败（检查数据目录写权限）')
      return true
    }

    // 立刻打一次钱包，确认 token 真能用（pace 关掉，别让回执等 3-6 秒）
    const ret = await signCloudZzz({ comboToken: token, pace: false })
    if (ret.status === 'ckExpired') {
      await e.reply('token 已保存，但校验未通过：已失效，请重新抓取')
    } else if (ret.status === 'failed') {
      await e.reply('token 已保存，但校验未通过：' + ret.message)
    } else {
      logger.mark(LOG_PREFIX + ' 云绝区零 token 已保存 stuid=' + mys.ltuid + ' qq=' + e.user_id)
      await e.reply('云绝区零凭据已保存（账号 ' + mys.ltuid + '，免费时长 ' + (ret.freeMinutes ?? 0) + ' 分钟）。开启「云绝区零签到」后每次 #签到 会自动执行')
    }
    return true
  }
}