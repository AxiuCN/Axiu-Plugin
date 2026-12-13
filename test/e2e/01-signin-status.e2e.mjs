/** 01 · #签到状态 —— 默认配置下的文本口径
 *
 * 覆盖：纯本地读取（不联网、不读凭据），以及云游戏默认开启后的口径
 * （cloud.genshin / cloud.zzz 默认 true → 「云游戏：云原神、云绝区零 开启（未授权，发 #云游戏扫码登陆）」）。
 */
import { GROUP, MEMBER, assertText } from './_helper.mjs'

export const meta = { name: '签到状态-默认配置' }

export default async function ({ peer }) {
  await peer.sendGroupMessage({ group: GROUP, user: MEMBER, text: '#签到状态' })
  const reply = await peer.expectGroupReply({ group: GROUP, match: '签到状态' })

  assertText(reply, '云游戏：云原神、云绝区零 开启', '默认配置（cloud.genshin / cloud.zzz 均为 true）应当显示两款云游戏已开启')
  assertText(reply, '#云游戏扫码登陆', '未授权时要告诉用户去发 #云游戏扫码登陆')
  assertText(reply, '社区签到：', '#签到状态 必须报社区签到开关')
  assertText(reply, '定时：', '#签到状态 必须报定时表达式')
}
