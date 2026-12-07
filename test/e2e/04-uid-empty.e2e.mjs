/** 04 · #uid（空库）—— 文本引导，不是空图
 *
 * 没有绑定账号时不能去渲染账号图（那样会得到一张空图或报错）。
 */
import { GROUP, MEMBER, assertText } from './_helper.mjs'

export const meta = { name: 'uid-空库引导' }

export default async function ({ peer }) {
  await peer.sendGroupMessage({ group: GROUP, user: MEMBER, text: '#uid' })
  const reply = await peer.expectGroupReply({ group: GROUP })
  assertText(reply, '当前没有绑定账号或 UID', '空库时 #uid 必须给出文本引导')
}
