/** 07 · #Axiu帮助 —— 出图（Chrome 冷启动）
 *
 * 只断言「有 image 段」，不断言像素与字体：三平台 Chrome 与中文字体本来就有差异，
 * ubuntu runner 缺中文字体会渲染成方块，但出图链路仍然是通的。
 */
import { GROUP, MEMBER, assertImage } from './_helper.mjs'

export const meta = { name: '帮助图-出图', timeout: 120000 }

export default async function ({ peer }) {
  await peer.sendGroupMessage({ group: GROUP, user: MEMBER, text: '#Axiu帮助' })
  const reply = await peer.expectGroupReply({ group: GROUP, timeout: 60000 })
  assertImage(reply, '#Axiu帮助')
}