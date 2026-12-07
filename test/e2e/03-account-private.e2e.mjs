/** 03 · #我的sk / #我的cookie（私聊，未绑定）
 *
 * 空库时的提示文案与引导（#扫码登录）必须一致；这条同时走通私聊消息链路。
 *
 * ⚠️ 这里**故意不用 `#我的ck`**：TRSS 的 `PluginsLoader.checkLimit()` 在 `dealEvent()` 之前执行，
 * 此刻 `e.isPrivate` 还没被赋值，于是私聊也走了「同一用户 1 秒内同文本丢弃」那一支。
 * 02 场景刚在群里发过 `#我的ck`，同秒再私聊同一串会被静默丢弃（不是本插件的问题，`#状态` 同样被丢）。
 * `#我的cookie` 是 `#我的ck` 的别名、**raw_message 不同**，因此不受影响；也比 sleep 更稳。
 */
import { MEMBER, assertText } from './_helper.mjs'

export const meta = { name: '我的ck与sk-私聊空态' }

export default async function ({ peer }) {
  await peer.sendPrivateMessage({ user: MEMBER, text: '#我的sk' })
  const sk = await peer.expectPrivateReply({ user: MEMBER })
  assertText(sk, '当前未绑定 sk', '私聊空态应当提示未绑定 sk')

  await peer.sendPrivateMessage({ user: MEMBER, text: '#我的cookie' })
  const ck = await peer.expectPrivateReply({ user: MEMBER })
  assertText(ck, '当前未绑定 CK', '私聊空态应当提示未绑定 CK')
}
