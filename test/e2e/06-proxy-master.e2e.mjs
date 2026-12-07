/** 06 · #代（主人）—— 真实框架下的 master 权限放行
 *
 * 这条同时验证：只写 #代 不给目标时走用法提示，而不是静默或抛错。
 * 非主人发送时框架直接拦掉、不会回话，那种「无回复」不适合做断言（超时即失败，无法与卡死区分）。
 */
import { GROUP, MASTER, assertText } from './_helper.mjs'

export const meta = { name: '代发言-主人用法提示' }

export default async function ({ peer }) {
  await peer.sendGroupMessage({ group: GROUP, user: MASTER, text: '#代' })
  const reply = await peer.expectGroupReply({ group: GROUP })
  assertText(reply, '用法：#代', '只写 #代 应当给出用法提示')
}
