/** 01 · #签到状态 —— 默认配置下的文本口径
 *
 * 覆盖：纯本地读取（不联网、不读凭据），以及 2.10.3 之后的云游戏口径
 * （cloud.genshin 默认 false → 「云游戏：关闭」）。
 */
import { GROUP, MEMBER, assertText } from './_helper.mjs'

export const meta = { name: '签到状态-默认配置' }

export default async function ({ peer }) {
  await peer.sendGroupMessage({ group: GROUP, user: MEMBER, text: '#签到状态' })
  const reply = await peer.expectGroupReply({ group: GROUP, match: '签到状态' })

  assertText(reply, '云游戏：关闭', '默认配置（signin.cloud.genshin=false）应当显示云游戏关闭')
  assertText(reply, '社区签到：', '#签到状态 必须报社区签到开关')
  assertText(reply, '定时：', '#签到状态 必须报定时表达式')
}
