/** 凭证体检与离群清理 —— 只给 master 用
 *
 * 离群 = 名下有 SK / CK，但 QQ 既不在机器人任何群、也不是 Bot 好友。
 * 定时签到每跑一次顺手体检（结果写进主人报告），清理永远手动：
 *   #凭证体检 / #清理离群凭证 [qq] / #保留凭证 <qq> / #取消保留凭证 <qq> / #保留凭证列表
 * 清理只删凭据（SK 文件 + CK 账号），Users 行与手动绑定的 UID 保留。
 */
import plugin from '../../../lib/plugins/plugin.js'
import { collectScope } from '../modules/signin/scope.js'
import {
  scanOrphans,
  purgeOrphans,
  readKeep,
  addKeep,
  removeKeep
} from '../modules/signin/credentialAudit.js'

/** 待确认的清理任务：`{ [master qq]: { qqs, target, accounts, timer } }` */
const PENDING = new Map()
/** 确认有效期（毫秒） */
const CONFIRM_TTL = 60 * 1000

/** 记一份待确认任务（同一个人再来一次就覆盖旧的） */
function setPending (qq, task) {
  clearPending(qq)
  const timer = setTimeout(() => PENDING.delete(qq), CONFIRM_TTL)
  timer.unref?.()
  PENDING.set(qq, { ...task, timer })
}

/** 清掉待确认任务与计时器 */
function clearPending (qq) {
  const item = PENDING.get(qq)
  if (item?.timer) clearTimeout(item.timer)
  PENDING.delete(qq)
}

export class CredentialApp extends plugin {
  constructor () {
    super({
      name: '[Axiu-Plugin] 凭证体检',
      dsc: '离群凭证体检与清理（SK / CK）',
      event: 'message',
      priority: 5,
      rule: [
        { reg: '^#凭证体检$', fnc: 'audit', permission: 'master', log: true },
        { reg: '^#清理离群凭证\\s*(\\d{5,12})?$', fnc: 'clean', permission: 'master', log: true },
        { reg: '^确认清理$', fnc: 'confirm', permission: 'master', log: true },
        { reg: '^#保留凭证列表$', fnc: 'keepList', permission: 'master', log: true },
        { reg: '^#保留凭证\\s*(\\d{5,12})$', fnc: 'keep', permission: 'master', log: true },
        { reg: '^#取消保留凭证\\s*(\\d{5,12})$', fnc: 'unkeep', permission: 'master', log: true }
      ]
    })
  }

  /** `#凭证体检` */
  async audit (e) {
    const scope = await collectScope()
    if (!scope) {
      await e.reply('取不到机器人所在的群成员与好友列表，暂时无法体检。')
      return true
    }
    const result = await scanOrphans(scope.reachable)
    if (!result.users) {
      await e.reply('凭证体检：没有离群凭证。')
      return true
    }
    if (!e.isPrivate) {
      await e.reply(`凭证体检：离群凭证 ${result.users} 人（${result.accounts} 个账号），私聊可看明细。`)
      return true
    }
    const lines = result.list.map(item => `${item.qq}  SK${item.sk} CK${item.ck}`)
    await e.reply([
      `凭证体检：${scope.groups} 个群 + ${scope.friends} 位好友；有凭据的 ${result.withCredentials} 人中，` +
        `${result.users} 人既不在群也不是好友（${result.accounts} 个账号）。`,
      ...lines,
      '发 #清理离群凭证 全部清理，或 #清理离群凭证 123456789 只清一个。'
    ].join('\n'))
    return true
  }

  /** `#清理离群凭证 [qq]` —— 先回预览，等「确认清理」 */
  async clean (e) {
    const target = (String(e.msg || '').match(/(\d{5,12})/) || [])[1] || ''
    const scope = await collectScope()
    if (!scope) {
      await e.reply('取不到机器人所在的群成员与好友列表，暂时无法清理。')
      return true
    }
    const result = await scanOrphans(scope.reachable)
    if (!result.ok) {
      await e.reply('取不到机器人所在的群成员与好友列表，暂时无法清理。')
      return true
    }
    let qqs = result.list.map(item => item.qq)
    if (target) {
      if (!qqs.includes(target)) {
        await e.reply(`${target} 不在离群名单里，无需清理。`)
        return true
      }
      qqs = [target]
    }
    if (!qqs.length) {
      await e.reply('凭证体检：没有离群凭证。')
      return true
    }
    const accounts = result.list
      .filter(item => qqs.includes(item.qq))
      .reduce((n, item) => n + item.accounts, 0)
    setPending(String(e.user_id), { qqs, target, accounts })
    await e.reply(target
      ? `将清理 ${target} 的凭据（${accounts} 个账号），用户记录与手动绑定的 UID 保留。回复「确认清理」执行，60 秒内有效。`
      : `将清理 ${qqs.length} 人 / ${accounts} 个账号的凭据（SK 与 CK），用户记录与手动绑定的 UID 保留。回复「确认清理」执行，60 秒内有效。`)
    return true
  }

  /** `确认清理` */
  async confirm (e) {
    const key = String(e.user_id)
    const task = PENDING.get(key)
    if (!task) return false
    clearPending(key)
    const res = await purgeOrphans(task.qqs)
    await e.reply(task.target
      ? `已清理 ${task.target} 的凭据（${res.accounts} 个账号）。`
      : `已清理 ${res.users} 人 / ${res.accounts} 个账号的凭据。`)
    return true
  }

  /** `#保留凭证 <qq>` */
  async keep (e) {
    const qq = (String(e.msg || '').match(/(\d{5,12})/) || [])[1]
    const map = addKeep(qq)
    await e.reply(`已保留 ${qq}，清理时不再处理。当前保留名单 ${Object.keys(map).length} 人。`)
    return true
  }

  /** `#取消保留凭证 <qq>` */
  async unkeep (e) {
    const qq = (String(e.msg || '').match(/(\d{5,12})/) || [])[1]
    const map = removeKeep(qq)
    await e.reply(`已取消保留 ${qq}。当前保留名单 ${Object.keys(map).length} 人。`)
    return true
  }

  /** `#保留凭证列表` */
  async keepList (e) {
    const qqs = Object.keys(readKeep())
    if (!qqs.length) {
      await e.reply('保留名单为空。')
      return true
    }
    await e.reply(`保留名单（${qqs.length} 人）：${qqs.join('、')}`)
    return true
  }
}