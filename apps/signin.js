/** 米游社签到 —— 游戏（原神/星铁/绝区零）+ 社区 + 云原神
 *  判定门：用户在该游戏有 CK 才签，没有就跳过（不再有 profile / 注册步骤）
 *
 *  报告口径（受众分层）：
 *  - 群：本群成员统计 + 云游戏提示 + 「需重新扫码」人名（只 @ 因 sk/CK 失效的人）
 *  - master 私聊：全局汇总，不逐人；逐条明细写日志
 *  - 个人 #签到：只说自己，不带 retcode
 *  私聊通知普通用户这条路不走（很多人没加机器人好友）。
 */
import plugin from '../../../lib/plugins/plugin.js'
import NoteUser from '../model/mys/NoteUser.js'
import { getPluginConfig } from '../components/config.js'
import { signUser, signAllUsers, hasAnyCk } from '../modules/signin/runner.js'
import { getCloudCookie } from '../model/cloudStore.js'
import {
  buildStatus,
  buildPersonalReport,
  buildGroupReport,
  buildMasterReport,
  summarize,
  RESCAN_TEXT
} from '../modules/signin/report.js'
import { numericIds, sleepRandom } from '../components/targets.js'
import { buildCopyrightText } from '../components/pluginVersion.js'
import {
  tryAcquireBatch,
  releaseBatch,
  acquireBatchWaiting,
  tryAcquireUser,
  releaseUser
} from '../modules/signin/lock.js'
import { LOG_PREFIX } from '../components/constants.js'
import { cstParts } from '../components/cst.js'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const pad2 = v => String(v).padStart(2, '0')
/** 报告日期（东八区，与日志口径一致） */
function today () {
  const p = cstParts()
  return `${p.y}-${pad2(p.m)}-${pad2(p.d)}`
}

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
      this._logResults([result])
      await e.reply(buildPersonalReport(result, { date: today(), cloudEnabled: cfg.cloud?.genshin === true }))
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
      let announced = false
      const results = await signAllUsers({
        config: cfg,
        onStart: async count => {
          announced = true
          if (!count) return
          await e.reply(`开始今日签到（${count} 个账号）...`)
        }
      })
      if (!announced) await e.reply('没有可签到的账号，请「#扫码登录」')
      if (results.length) await this._sendReport(results, cfg)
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
      const delayMin = Number(cfg.randomDelayMin) || 0
      if (delayMin > 0) {
        const delay = Math.floor(Math.random() * delayMin * 60000)
        logger?.info(`${LOG_PREFIX}[签到] 随机延迟 ${Math.round(delay / 1000)}s 后开始`)
        await sleep(delay)
      }
      logger?.info(`${LOG_PREFIX}[签到] 自动签到开始`)
      let count = 0
      let warned = false
      const results = await signAllUsers({
        config: cfg,
        onStart: async total => {
          count = total
          if (!total) return
          warned = await this._notifyStart(total, cfg)
        }
      })
      if (!count) logger?.info(`${LOG_PREFIX}[签到] 没有可签到的账号（无 CK），本次结束`)
      else if (!warned) logger?.warn(`${LOG_PREFIX}[签到] 开始通知未发出（目标不可用）`)
      if (results.length) await this._sendReport(results, cfg)
    } catch (err) {
      logger?.error(`${LOG_PREFIX}[签到] 自动签到异常: ${err.message}`)
    } finally {
      releaseBatch()
    }
  }

  /**
   * 开始通知：master 私聊 + 各配置群（定时任务用；不带 @、不带明细）
   *
   * 只发一句「开始今日签到（N 个账号）...」：群里凌晨看到的是「今天在跑」，不是结果。
   * @param {number} count 参与账号数
   * @param {object} cfg signin 配置
   * @returns {Promise<boolean>} 是否至少发出一条
   */
  async _notifyStart (count, cfg = {}) {
    const text = `开始今日签到（${count} 个账号）...`
    let sent = false
    let masterTargets = []
    try {
      masterTargets = numericIds((await import('../../../lib/config/config.js')).default?.masterQQ)
    } catch (err) {
      logger?.warn(`${LOG_PREFIX}[签到] 读取 master 失败: ${err.message}`)
    }
    for (const qq of masterTargets) {
      try {
        await Bot.pickFriend(Number(qq)).sendMsg(text)
        sent = true
      } catch (err) {
        logger?.warn(`${LOG_PREFIX}[签到] 开始通知私聊失败 ${qq}: ${err.message}`)
      }
    }
    if (cfg.notifyGroup !== false) {
      for (const gid of numericIds(String(cfg.reportGroups || '').split(/[,，\s]+/))) {
        try {
          const group = Bot.pickGroup(Number(gid))
          if (!group) continue
          await group.sendMsg(text)
          sent = true
        } catch (err) {
          logger?.warn(`${LOG_PREFIX}[签到] 开始通知群失败 ${gid}: ${err.message}`)
        }
      }
    }
    return sent
  }

  /**
   * 逐条明细写日志（报告的明细载体）
   * @param {object[]} results signUser 的返回值数组
   */
  _logResults (results = []) {
    const agg = summarize(results)
    for (const item of agg.failures) {
      const where = item.uid ? `${item.chain} uid=${item.uid}` : item.chain
      logger?.info(`${LOG_PREFIX}[签到][失败] qq=${item.qq} ${where} kind=${item.needsRescan ? 'skInvalid' : 'failed'} retcode=${item.retcode ?? '-'} message=${String(item.message || '').slice(0, 120)}`)
    }
    let cloudSkipped = 0
    for (const r of results) if (r.cloud?.status === 'skipped') cloudSkipped++
    logger?.info(`${LOG_PREFIX}[签到][汇总] users=${agg.users} complete=${agg.complete} partial=${agg.partial} failed=${agg.failed} needRescan=${agg.rescanUsers.length} cloudSkipped=${cloudSkipped}`)
  }

  /**
   * 报告发送：先 master 汇总，再各配置群；每两个目标之间随机 3-7 秒
   * @param {object[]} results
   * @param {object} cfg signin 配置
   */
  async _sendReport (results, cfg = {}) {
    const cloudEnabled = cfg.cloud?.genshin === true
    const date = today()
    this._logResults(results)

    // 1) master 汇总（不逐人）
    const agg = summarize(results)
    const masterText = `${buildMasterReport(agg, { date, logHint: this._logHint(), cloudEnabled })}\n\n${buildCopyrightText()}`
    let masterTargets = []
    try {
      masterTargets = numericIds((await import('../../../lib/config/config.js')).default?.masterQQ)
    } catch (err) {
      logger?.warn(`${LOG_PREFIX}[签到] 读取 master 失败: ${err.message}`)
    }
    if (!masterTargets.length) {
      logger?.info(`${LOG_PREFIX}[签到] masterQQ 里没有数字账号（控制台模式），跳过私聊汇总`)
    }
    let first = true
    for (const qq of masterTargets) {
      if (!first) await sleepRandom()
      first = false
      try {
        await Bot.pickFriend(Number(qq)).sendMsg(masterText)
      } catch (err) {
        logger?.warn(`${LOG_PREFIX}[签到] 私聊汇总失败 ${qq}: ${err.message}`)
      }
    }

    // 2) 各配置群（本群成员切片，只 @ 本群需重扫码的人）
    if (cfg.notifyGroup === false) {
      logger?.info(`${LOG_PREFIX}[签到] 群通知已关闭（signin.notifyGroup=false）`)
      return
    }
    const groups = numericIds(String(cfg.reportGroups || '').split(/[,，\s]+/))
    for (const gid of groups) {
      if (!first) await sleepRandom()
      first = false
      try {
        const group = Bot.pickGroup(Number(gid))
        if (!group) continue
        let memberSet = null
        try {
          const members = await group.getMemberMap()
          memberSet = new Set([...members.keys()].map(String))
        } catch { /* 拿不到成员表：跳过该群，避免把别群的人写出来 */ }
        if (!memberSet) {
          logger?.warn(`${LOG_PREFIX}[签到] 群 ${gid} 取不到成员表，跳过群报告`)
          continue
        }
        const slice = results.filter(r => memberSet.has(String(r.qq)))
        if (!slice.length) {
          logger?.info(`${LOG_PREFIX}[签到] 群 ${gid} 没有参与签到的成员，跳过`)
          continue
        }
        const groupAgg = summarize(slice)
        const { text, rescan } = buildGroupReport(groupAgg, { date, cloudEnabled })
        const segments = [{ type: 'text', text }]
        if (rescan.length) {
          segments.push({ type: 'text', text: `\n\n需重新扫码 ${rescan.length} 人：${RESCAN_TEXT}\n` })
          for (const qq of rescan) segments.push({ type: 'at', qq: Number(qq) })
        }
        segments.push({ type: 'text', text: `\n\n${buildCopyrightText()}` })
        await group.sendMsg(segments)
      } catch (err) {
        logger?.warn(`${LOG_PREFIX}[签到] 群报告失败 ${gid}: ${err.message}`)
      }
    }
  }

  /** 日志文件提示（明细去哪个文件看；日志按东八区日期切文件） */
  _logHint () {
    const p = cstParts()
    return `logs/command.${p.y}-${pad2(p.m)}-${pad2(p.d)}.log`
  }
}