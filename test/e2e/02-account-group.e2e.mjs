/** 02 · #我的ck（群聊）—— 凭据不外泄
 *
 * 群聊里必须只回「请私聊查看」，不能把 CK / stoken 渲染进群。
 */
import { GROUP, MEMBER, assertText } from './_helper.mjs'

export const meta = { name: '我的ck-群聊不外泄' }

export default async function ({ peer }) {
  await peer.sendGroupMessage({ group: GROUP, user: MEMBER, text: '#我的ck' })
  const reply = await peer.expectGroupReply({ group: GROUP })
  assertText(reply, '请私聊查看', '群聊里的 #我的ck 必须要求私聊')
}
