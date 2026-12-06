/** 米游社签到 —— 游戏（原神/星铁/绝区零）+ 社区 + 云原神
 *  判定门：用户在该游戏有 CK 才签，没有就跳过（不再有 profile / 注册步骤）
 */
import plugin from '../../../lib/plugins/plugin.js'
import NoteUser from '../model/mys/NoteUser.js'
import { getPluginConfig } from '../components/config.js'
import { signUser, signAllUsers, hasAnyCk } from '../modules/signin/runner.js'
import { getCloudCookie, getCloudCombo } from '../model/cloudStore.js'
import { buildReport, buildStatus } from '../modules/signin/report.js'
import {
  tryAcquireBatch,
  releaseBatch,
  acquireBatchWaiting,
  batchBusy,
  tryAcquireUser,
  releaseUser
} from '../modules/signin/lock.js'
import { LOG_PREFIX } from '../components/constants.js'

export class SigninApp extends plugin {
  constructor () {
    const cfg = getPluginConfig()?.signin || {}
    super({
      name: '[Axiu-Plugin] 签到',
      dsc: '米游社签到（游戏 + 社区 + 云原神）',
      event: 'message',
      priority: 5,
      rule: [
        { reg: '^#(开始|手动|测试)?签到$', fnc: 'signMe', permission: 'all', log: true },
        { reg: '^#签到状态$', fnc: 'status', permission: 'all', log: true },
        { reg: '^#全部签到$', fnc: 'signAll', permission: 'master', log: true }
      ],
      task: [
        {
          name: '[Axiu-Plugin] 米游社自动签到',
          cron: cfg.schedule || '0 0 5 * * ?',
          fnc: () => this.autoSignin(),
          log: false
        }
      ]
    })
  }

  /** 签到配置（每次现读，改配置不必重启） */
  _cfg () {
    return getPluginConfig()?.signin || {}
  }

  /** `#签到` */
  async signMe (e) {
    const cfg = this._cfg()
    if (cfg.enable === false) {
      await e.reply('签到功能已关闭')
      return true
    }

    const qq = String(e.user_id)
    if (!tryAcquireUser(qq)) {
      await e.reply('你的签到还在进行中，请稍后再试')
      return true
    }
    try {
      const user = await NoteUser.create(e)
      if (!hasAnyCk(user)) {
        await e.reply('当前没有可签到的账号，请「#扫码登录」')
        return true
      }
      const result = await signUser({ qq, user, config: cfg })
      await e.reply(buildReport({ results: [result], withSuccess: true }))
      return true
    } finally {
      releaseUser(qq)
    }
  }

  /** `#签到状态` */
  async status (e) {
    const user = await NoteUser.create(e)
    const ltuid = user.getMysUser?.('gs')?.ltuid
    const cloudAuthorized = ltuid ? !!getCloudCookie(e.user_id, ltuid) : false
    const cloudZzzReady = ltuid ? !!getCloudCombo(e.user_id, ltuid, 'zzz') : false
    await e.reply(buildStatus({ user, config: this._cfg(), cloudAuthorized, cloudZzzReady }))
    return true
  }

  /** `#全部签到` */
  async signAll (e) {
    const cfg = this._cfg()
    if (!tryAcquireBatch('manual-all')) {
      await e.reply('已有批量签到在进行中，请稍后再试')
      return true
    }
    try {
      await e.reply('开始全部签到，请稍候…')
      const results = await signAllUsers({ config: cfg })
      await this._sendReport(buildReport({ results }), cfg)
      return true
    } finally {
      releaseBatch()
    }
  }

  /** 定时任务：拿不到批量锁就排队等（最多 10 分钟） */
  async autoSignin () {
    const cfg = this._cfg()
    if (cfg.enable === false) {
      logger?.info(`${LOG_PREFIX}[签到] 自动签到未启用`)
      return
    }
    if (!(await acquireBatchWaiting('cron'))) {
      logger?.warn(`${LOG_PREFIX}[签到] 等待批量锁超时，本次跳过`)
      return
    }
    try {
      if (batchBusy()) logger?.info(`${LOG_PREFIX}[签到] 自动签到开始`)
      const results = await signAllUsers({ config: cfg })
      await this._sendReport(buildReport({ results }), cfg)
    } catch (err) {
      logger?.error(`${LOG_PREFIX}[签到] 自动签到异常: ${err.message}`)
    } finally {
      releaseBatch()
    }
  }

  /**
   * 报告发送：master 私聊 + reportGroups
   * @param {string} text
   * @param {object} cfg signin 配置
   */
  async _sendReport (text, cfg = {}) {
    try {
      const masterQQ = (await import('../../../lib/config/config.js')).default?.masterQQ
      if (masterQQ?.length) {
        for (const qq of masterQQ) {
          try {
            await Bot.pickFriend(Number(qq)).sendMsg(text)
          } catch (err) {
            logger?.warn(`${LOG_PREFIX}[签到] 私聊报告失败 ${qq}: ${err.message}`)
          }
        }
      }
    } catch (err) {
      logger?.warn(`${LOG_PREFIX}[签到] 读取 master 失败: ${err.message}`)
    }

    const groups = String(cfg.reportGroups || '').split(/[,，\s]+/).filter(Boolean)
    for (const gid of groups) {
      try {
        await Bot.pickGroup(Number(gid)).sendMsg(text)
      } catch (err) {
        logger?.warn(`${LOG_PREFIX}[签到] 群报告失败 ${gid}: ${err.message}`)
      }
    }
  }
}
