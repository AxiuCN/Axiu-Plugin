/** 08 · #记录帮助 —— 第二套模板（help/record）出图
 *
 * 注意：genshin 的 gcLog 也注册了这个命令（本插件 priority 5 先答），
 * 两边都出图，所以这条只能证明「有人答了且是图」；优先级归属由
 * test/command-conflict.test.mjs 在单测里钉死。
 */
import { GROUP, MEMBER, assertImage } from './_helper.mjs'

export const meta = { name: '记录帮助-出图', timeout: 120000 }

export default async function ({ peer }) {
  await peer.sendGroupMessage({ group: GROUP, user: MEMBER, text: '#记录帮助' })
  const reply = await peer.expectGroupReply({ group: GROUP, timeout: 60000 })
  assertImage(reply, '#记录帮助')
}