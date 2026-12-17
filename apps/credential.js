/** 凭证体检与离群清理 —— 只给 master 用
 *
 * 离群 = 名下有 SK / CK，但 QQ 既不在机器人任何群、也不是 Bot 好友。
 * 定时签到每跑一次顺手体检（结果写进主人报告），清理永远手动：
 *   #凭证体检 / #清理离群凭证 [qq] / #保留凭证 <qq> / #取消保留凭证 <qq> / #保留凭证列表
 * 清理只删凭据（SK 文件 + CK 账号），Users 行与手动绑定的 UID 保留。
 */
import { isDeepStrictEqual } from 'node:util'
import plugin from '../../../lib/plugins/plugin.js'
import { collectScope } from '../modules/signin/scope.js'
import {
  scanOrphans,
  purgeOrphans,
  readKeep,
  addKeep,
  removeKeep
} from '../modules/signin/credentialAudit.js'

const KEEP_UNAVAILABLE = '保留名单读取失败，请先修复 credential-keep.json。'

/** 体检、预览和确认都必须取得完整名单，指定 QQ 时只核对该人的凭据。 */
async function inspectCredentials (e, target = '') {
  const scope = await collectScope()
  if (!scope?.complete) {
    await e.reply('群成员或好友列表不完整，暂时无法体检或清理。')
    return null
  }
  const result = await scanOrphans(scope.reachable)
  if (!result.ok) {
    await e.reply(KEEP_UNAVAILABLE)
    return null
  }
  const items = target ? result.list.filter(item => item.qq === target) : result.list
  return { scope, result, items }
}

/** 待确认的清理任务，按主人 QQ 保存预览范围与账号标识。 */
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
    const audit = await inspectCredentials(e)
    if (!audit) return true
    const { scope, result } = audit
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
    const key = String(e.user_id)
    clearPending(key)
    const target = (String(e.msg || '').match(/(\d{5,12})/) || [])[1] || ''
    const audit = await inspectCredentials(e, target)
    if (!audit) return true
    const { items } = audit
    if (!items.length) {
      await e.reply(target ? `${target} 不在离群名单里，无需清理。` : '凭证体检：没有离群凭证。')
      return true
    }
    const accounts = items.reduce((n, item) => n + item.accounts, 0)
    setPending(key, { target, items })
    await e.reply(target
      ? `将清理 ${target} 的凭据（${accounts} 个账号），用户记录与手动绑定的 UID 保留。回复「确认清理」执行，60 秒内有效。`
      : `将清理 ${items.length} 人 / ${accounts} 个账号的凭据（SK 与 CK），用户记录与手动绑定的 UID 保留。回复「确认清理」执行，60 秒内有效。`)
    return true
  }

  /** `确认清理` */
  async confirm (e) {
    const key = String(e.user_id)
    const task = PENDING.get(key)
    if (!task) return false
    clearPending(key)
    const audit = await inspectCredentials(e, task.target)
    if (!audit) return true
    if (!isDeepStrictEqual(audit.items, task.items)) {
      await e.reply('离群名单或账号已变化，本次未清理。请重新发送 #清理离群凭证 查看预览。')
      return true
    }
    const res = await purgeOrphans(audit.items.map(item => item.qq))
    await e.reply(task.target
      ? `已清理 ${task.target} 的凭据（${res.accounts} 个账号）。`
      : `已清理 ${res.users} 人 / ${res.accounts} 个账号的凭据。`)
    return true
  }

  /** `#保留凭证 <qq>` */
  async keep (e) {
    const qq = (String(e.msg || '').match(/(\d{5,12})/) || [])[1]
    const map = addKeep(qq)
    await e.reply(map ? `已保留 ${qq}，清理时不再处理。当前保留名单 ${Object.keys(map).length} 人。` : KEEP_UNAVAILABLE)
    return true
  }

  /** `#取消保留凭证 <qq>` */
  async unkeep (e) {
    const qq = (String(e.msg || '').match(/(\d{5,12})/) || [])[1]
    const map = removeKeep(qq)
    await e.reply(map ? `已取消保留 ${qq}。当前保留名单 ${Object.keys(map).length} 人。` : KEEP_UNAVAILABLE)
    return true
  }

  /** `#保留凭证列表` */
  async keepList (e) {
    const map = readKeep()
    if (!map) {
      await e.reply(KEEP_UNAVAILABLE)
      return true
    }
    const qqs = Object.keys(map)
    if (!qqs.length) {
      await e.reply('保留名单为空。')
      return true
    }
    await e.reply(`保留名单（${qqs.length} 人）：${qqs.join('、')}`)
    return true
  }
}
