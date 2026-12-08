/** 09 · 带游戏前缀的账号命令（`*uid` / `*我的ck`）
 *
 * 框架派发前会把 `*` / `%` / `星铁` / `绝区零` 改写成 `#星铁` / `#绝区零` 并设好 `e.game`，
 * 规则里漏了可选游戏组就一条都匹配不上——命令「没反应」且不留日志（2026-12 现场问题）。
 * 这里在真实框架下验一遍：改写后的命令必须仍被账号管理接住。
 */
import { GROUP, MEMBER, assertText } from './_helper.mjs'

export const meta = { name: '账号命令-游戏前缀' }

export default async function ({ peer }) {
  await peer.sendGroupMessage({ group: GROUP, user: MEMBER, text: '*uid' })
  const sr = await peer.expectGroupReply({ group: GROUP })
  assertText(sr, '当前没有绑定账号或 UID', '*uid 必须被账号命令接住（空库给文本引导）')

  await peer.sendGroupMessage({ group: GROUP, user: MEMBER, text: '*我的ck' })
  const ck = await peer.expectGroupReply({ group: GROUP })
  assertText(ck, '请私聊查看', '*我的ck 必须被账号命令接住')
}
