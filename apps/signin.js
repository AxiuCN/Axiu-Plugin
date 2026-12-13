/** 米游社签到 —— 游戏（原神/星铁/绝区零）+ 社区 + 云原神
 *  判定门：用户在该游戏有 CK 才签，没有就跳过（不再有 profile / 注册步骤）
 *
 *  报告口径（受众分层）：
 *  - 群：本群成员统计 + 云游戏提示 + 「需重新扫码」人名（只 @ 因 sk/CK 失效的人）
 *  - master 私聊：全局汇总，不逐人；逐条明细写日志
 *  - 个人 #签到：只说自己，不带 retcode
 *  私聊通知普通用户这条路不走（很多人没加机器人好友）。
 *
 *  批量这条链（锁 → 延迟 → 通知 → 报告）在 `modules/signin/batch.js`，
 *  定时 / `#全部签到` / 启动补跑共用，本文件只负责命令层。
 */
import plugin from '../../../lib/plugins/plugin.js'
import NoteUser from '../model/mys/NoteUser.js'
import { getPluginConfig } from '../components/config.js'
import { signUser, hasAnyCk } from '../modules/signin/runner.js'
import { getCloudCookie } from '../model/cloudStore.js'
import { buildStatus, buildPersonalReport, anyCloudEnabled } from '../modules/signin/report.js'
import { runBatchSignin, logResults, today } from '../modules/signin/batch.js'
import { tryAcquireUser, releaseUser } from '../modules/signin/lock.js'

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
      await e.reply('正在签到，请稍候…')
      const result = await signUser({ qq, user, config: cfg })
      logResults([result])
      await e.reply(buildPersonalReport(result, { date: today(), cloudEnabled: anyCloudEnabled(cfg) }))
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
    await e.reply(buildStatus({ user, config: this._cfg(), cloudAuthorized }))
    return true
  }

  /** `#全部签到` */
  async signAll (e) {
    const res = await runBatchSignin({
      config: this._cfg(),
      reason: 'manual',
      lock: 'try',
      onStart: async count => {
        await e.reply(`开始今日签到（${count} 个账号）...`)
      }
    })
    if (res.skipped === 'busy') {
      await e.reply('已有批量签到在进行中，请稍后再试')
      return true
    }
    if (res.skipped === 'disabled') return true
    if (!res.count) await e.reply('没有可签到的账号，请「#扫码登录」')
    return true
  }

  /** 定时任务：拿不到批量锁就排队等（最多 10 分钟） */
  async autoSignin () {
    await runBatchSignin({ config: this._cfg(), reason: 'cron', lock: 'wait' })
  }
}
