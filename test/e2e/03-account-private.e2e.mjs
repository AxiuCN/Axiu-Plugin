/** 03 · #我的ck / #我的sk（私聊，未绑定）
 *
 * 空库时的提示文案与引导（#扫码登录）必须一致；这条同时走通私聊消息链路。
 */
import { MEMBER, assertText } from './_helper.mjs'

export const meta = { name: '我的ck与sk-私聊空态' }

export default async function ({ peer }) {
  await peer.sendPrivateMessage({ user: MEMBER, text: '#我的ck' })
  const ck = await peer.expectPrivateReply({ user: MEMBER })
  assertText(ck, '当前未绑定 CK', '私聊空态应当提示未绑定 CK')

  await peer.sendPrivateMessage({ user: MEMBER, text: '#我的sk' })
  const sk = await peer.expectPrivateReply({ user: MEMBER })
  assertText(sk, '当前未绑定 sk', '私聊空态应当提示未绑定 sk')
}
