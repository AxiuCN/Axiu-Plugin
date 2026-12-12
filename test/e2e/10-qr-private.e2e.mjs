import { GROUP, MEMBER, assertText } from './_helper.mjs'

export const meta = { name: '群聊扫码只给私聊指引' }

export default async function ({ peer }) {
  for (const text of ['#扫码登录', '#云游戏扫码登陆']) {
    await peer.sendGroupMessage({ group: GROUP, user: MEMBER, text })
    const reply = await peer.expectGroupReply({ group: GROUP })
    assertText(reply, '私聊', '扫码命令仅在私聊生效')
    if (reply.segments.some(s => s.type === 'image')) throw new Error('群聊不应出现二维码')
  }
}
