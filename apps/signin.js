/** 米游社签到 —— 游戏（原神/星铁/绝区零）+ 社区 + 云原神
 *  判定门：用户在该游戏有 CK 才签，没有就跳过（不再有 profile / 注册步骤）
 */
import plugin from '../../../lib/plugins/plugin.js'
import NoteUser from '../model/mys/NoteUser.js'
import { getPluginConfig } from '../components/config.js'
import { signUser, signAllUsers, hasAnyCk } from '../modules/signin/runner.js'
import { getCloudCookie } from '../model/cloudStore.js'
import { buildReport, buildStatus, buildSummary } from '../modules/signin/report.js'
import { numericIds, chunkText } from '../components/targets.js'
import { buildCopyrightText } from '../components/pluginVersion.js'
import {
  tryAcquireBatch,
  releaseBatch,
  acquireBatchWaiting,
  tryAcquireUser,
  releaseUser
} from '../modules/signin/lock.js'
import { LOG_PREFIX } from '../components/constants.js'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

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
    await e.reply(buildStatus({ user, config: this._cfg(), cloudAuthorized }))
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
      await this._sendReport(buildSummary({ results }), cfg)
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
      // 随机延迟（分钟）：把签到摊开，避免整点同时打米游社
      const delayMin = Number(cfg.randomDelayMin) || 0
      if (delayMin > 0) {
        const delay = Math.floor(Math.random() * delayMin * 60000)
        logger?.info(`${LOG_PREFIX}[签到] 随机延迟 ${Math.round(delay / 1000)}s 后开始`)
        await sleep(delay)
      }
      logger?.info(`${LOG_PREFIX}[签到] 自动签到开始`)
      const results = await signAllUsers({ config: cfg })
      await this._sendReport(buildSummary({ results }), cfg)
    } catch (err) {
      logger?.error(`${LOG_PREFIX}[签到] 自动签到异常: ${err.message}`)
    } finally {
      releaseBatch()
    }
  }

  /**
   * 报告发送 —— master 私聊（统计 + 失败明细 + 成功明细 + 版权行）
   * 与 reportGroups 各群（统计 + 失败明细，失败用户能 @ 就 @，不带成功明细免得刷屏）
   * @param {{agg: object, header: string, failedUsers: object[], successUsers: object[]}} summary
   * @param {object} cfg signin 配置
   */
  async _sendReport (summary, cfg = {}) {
    const footer = `\n\n${buildCopyrightText()}`

    // master 私聊：全量明细
    let masterQQ = []
    try {
      masterQQ = numericIds((await import('../../../lib/config/config.js')).default?.masterQQ)
    } catch (err) {
      logger?.warn(`${LOG_PREFIX}[签到] 读取 master 失败: ${err.message}`)
    }
    if (!masterQQ.length) {
      logger?.info(`${LOG_PREFIX}[签到] masterQQ 里没有数字账号（当前为控制台模式），跳过私聊报告`)
    }

    const masterLines = [summary.header]
    if (summary.failedUsers.length) {
      masterLines.push('', '失败：')
      for (const user of summary.failedUsers) {
        masterLines.push(`用户 ${user.qq}`)
        for (const line of user.lines.slice(0, 20)) masterLines.push(`  ${line}`)
        if (user.lines.length > 20) masterLines.push(`  …另有 ${user.lines.length - 20} 条`)
      }
    }
    if (summary.successUsers.length) {
      masterLines.push('', '--- 成功明细 ---')
      for (const user of summary.successUsers) {
        masterLines.push(`用户 ${user.qq}`)
        for (const line of user.lines) masterLines.push(`  ${line}`)
      }
    }
    masterLines.push('', buildCopyrightText())

    for (const qq of masterQQ) {
      try {
        for (const chunk of chunkText(masterLines.join('\n'))) {
          await Bot.pickFriend(Number(qq)).sendMsg(chunk)
        }
      } catch (err) {
        logger?.warn(`${LOG_PREFIX}[签到] 私聊报告失败 ${qq}: ${err.message}`)
      }
    }

    // 群聊：统计 + 失败明细（@ 失败用户，非数字 ID / 非群成员用文本）
    if (cfg.notifyGroup === false) {
      logger?.info(`${LOG_PREFIX}[签到] 群通知已关闭（signin.notifyGroup=false）`)
      return
    }
    const groups = numericIds(String(cfg.reportGroups || '').split(/[,，\s]+/))
    for (const gid of groups) {
      try {
        const group = Bot.pickGroup(Number(gid))
        if (!group) continue
        for (const segments of await this._groupSegments(summary, group)) await group.sendMsg(segments)
      } catch (err) {
        logger?.warn(`${LOG_PREFIX}[签到] 群报告失败 ${gid}: ${err.message}`)
      }
    }
  }

  /**
   * 群报告消息段（按长度切条）：失败用户能 @ 就 @，否则写「用户 qq」
   *
   * @ 判据取旧实现：数字 QQ 且在群成员表里。成员表拿不到时退回文本——宁可少 @，不要 @ 错人。
   * @param {object} summary buildSummary 的返回值
   * @param {object} group 群对象
   * @returns {Promise<Array<Array>>} 每条消息一组消息段
   */
  async _groupSegments (summary, group) {
    let memberSet = null
    try {
      const members = await group.getMemberMap()
      memberSet = new Set([...members.keys()].map(String))
    } catch { /* 拿不到成员表：一律用文本 */ }
    const canAt = qq => /^\d+$/.test(qq) && !!memberSet && memberSet.has(qq)

    const bodies = [[{ type: 'text', text: summary.header }]]
    for (const user of summary.failedUsers) {
      const segments = bodies[bodies.length - 1]
      if (canAt(user.qq)) {
        segments.push({ type: 'text', text: '\n' })
        segments.push({ type: 'at', qq: Number(user.qq) })
        segments.push({ type: 'text', text: '\n' + user.lines.slice(0, 20).join('\n') })
      } else {
        segments.push({ type: 'text', text: `\n用户 ${user.qq}\n${user.lines.slice(0, 20).join('\n')}` })
      }
      if (user.lines.length > 20) segments.push({ type: 'text', text: `\n  …另有 ${user.lines.length - 20} 条` })
    }
    bodies[bodies.length - 1].push({ type: 'text', text: `\n\n${buildCopyrightText()}` })

    // 超长拆条：按消息段累计长度切
    const chunks = []
    let buf = []
    let size = 0
    for (const segment of bodies.flat()) {
      const text = segment.type === 'at' ? `@${segment.qq}` : segment.text
      if (buf.length && size + text.length > 1500) {
        chunks.push(buf)
        buf = []
        size = 0
      }
      buf.push(segment)
      size += text.length
    }
    if (buf.length) chunks.push(buf)
    return chunks
  }
}