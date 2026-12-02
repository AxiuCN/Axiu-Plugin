/**
 * 扫码互通入口：接住生态里广播（或用户粘贴）的 stoken / cookie
 *
 * 广播由 TRSS-Plugin 等插件按「伪造一条私聊消息」的约定发出（见 components/broadcast.js），
 * 用户手动粘贴也走同一条路。两件事都**静默**：不回执，失败只记日志。
 *
 * 回环防护：Axiu 自己发的广播带 `axiuBroadcast` 标记，这里直接放行（返回 false），
 * 让 xiaoyao / genshin 等插件按它们自己的规则去绑；别人的广播由 Axiu 接管（返回 true），
 * 避免同一份凭据被多个插件重复绑定并各回一条消息。
 */
import plugin from '../../../lib/plugins/plugin.js'
import { isAxiuBroadcast } from '../components/broadcast.js'
import { bindFromStoken, bindFromCookie } from '../model/mys/qrInterop.js'
import { LOG_PREFIX } from '../components/constants.js'

export class BindInteropApp extends plugin {
  constructor () {
    super({
      name: '[Axiu-Plugin] 扫码互通',
      dsc: '接住广播或粘贴的 stoken / cookie（静默绑定）',
      event: 'message',
      priority: 400,
      rule: [
        {
          reg: '^[\\s\\S]*?stoken=[^;\\s]+',
          fnc: 'onStoken',
          permission: 'all',
          log: true
        },
        {
          reg: '^[\\s\\S]*?(ltuid|account_id)(_v2)?=\\d+',
          fnc: 'onCookie',
          permission: 'all',
          log: false
        }
      ]
    })
  }

  /** `stoken=…` 串（TRSS 广播 / 用户粘贴） */
  async onStoken (e) {
    return this._bind(e, 'stoken', bindFromStoken)
  }

  /** cookie 串（可能只有 `*_v2` 字段） */
  async onCookie (e) {
    return this._bind(e, 'cookie', bindFromCookie)
  }

  /**
   * 静默绑定
   * @param {object} e 事件对象
   * @param {string} kind 凭据类型（仅用于日志）
   * @param {(e: object, raw: string) => Promise<boolean>} bind 绑定实现
   * @returns {Promise<boolean>} true 已处理（阻止低优先级插件重复绑定）
   */
  async _bind (e, kind, bind) {
    // 自己的广播：放行，交给其它插件按各自规则处理
    if (isAxiuBroadcast(e)) return false
    // 群聊不收凭据：串号风险高，也让用户明确该私聊发
    if (!e.isPrivate) return false

    const raw = e.msg || e.raw_message || ''
    const origReply = e.reply
    e.reply = () => {}
    try {
      const ok = await bind(e, raw)
      if (ok) {
        logger?.info(`${LOG_PREFIX} [interop] 已静默绑定 ${kind}: QQ=${e.user_id}`)
      } else {
        logger?.info(`${LOG_PREFIX} [interop] ${kind} 未绑定（内容不完整或换票失败）: QQ=${e.user_id}`)
      }
    } catch (err) {
      logger?.warn(`${LOG_PREFIX} [interop] ${kind} 绑定失败: QQ=${e.user_id} ${err.message}`)
    } finally {
      e.reply = origReply
    }
    return true
  }
}
