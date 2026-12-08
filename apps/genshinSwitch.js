/** Genshin-Plugin 版本切换（master）
 *
 *  - `#切换genshin`：把 `plugins/genshin` 备份成 `plugins/genshin.bak/genshin`，
 *    再浅克隆 AxiuCN/Genshin-Plugin（main）；完成后提示重启
 *  - `#关闭genshin切换提示`：写标记，之后启动不再提示
 */
import plugin from '../../../lib/plugins/plugin.js'
import { switchToOurRepo, writeMarker } from '../model/genshinRepo.js'
import { LOG_PREFIX } from '../components/constants.js'

/** 切换结果的回执（文案固定，不夹带技术细节） */
const REPLIES = {
  'backup-exists': '已有旧备份，请先改名或删除',
  busy: '目录被占用，请停 bot 后再试'
}

export class genshinSwitch extends plugin {
  constructor () {
    super({
      name: '[Axiu-Plugin] genshin 版本切换',
      dsc: '切换 Genshin-Plugin 到阿修特化版',
      event: 'message',
      priority: 5,
      rule: [
        { reg: /^#切换genshin$/i, fnc: 'switchGenshin', permission: 'master', log: true },
        { reg: /^#关闭genshin切换提示$/, fnc: 'muteNotice', permission: 'master', log: true }
      ]
    })
  }

  /** `#切换genshin` */
  async switchGenshin (e) {
    let res
    try {
      res = await switchToOurRepo()
    } catch (err) {
      logger?.error(`${LOG_PREFIX}[genshin] 切换异常: ${err.message}`)
      await e.reply(`切换失败（${err.message}），原目录未改动`)
      return true
    }

    if (res.code === 'already') {
      this._mark('detected')
      await e.reply('你已切换')
      return true
    }
    if (REPLIES[res.code]) {
      await e.reply(REPLIES[res.code])
      return true
    }
    if (!res.ok) {
      await e.reply(`${res.code === 'clone-failed' ? '拉取失败' : '替换失败'}（${res.message}），已还原原目录`)
      return true
    }

    this._mark('switched')
    await e.reply([
      `已切换到 AxiuCN/Genshin-Plugin（main，${res.head || '-'}）`,
      '原目录已备份到 plugins/genshin.bak/genshin',
      '请重启 bot 生效'
    ].join('\n'))
    return true
  }

  /** `#关闭genshin切换提示` */
  async muteNotice (e) {
    this._mark('muted')
    await e.reply('已关闭 genshin 切换提示')
    return true
  }

  /** 写标记（失败只告警：不影响切换本身已经完成的事实） */
  _mark (reason) {
    try {
      writeMarker(reason)
    } catch (err) {
      logger?.warn(`${LOG_PREFIX}[genshin] 写标记失败（${reason}）: ${err.message}`)
    }
  }
}
