import { account } from './_account.mjs'

export const meta = { name: '按游戏拒绝超长或过短的 UID' }

export default async function ({ peer }) {
  for (const [text, hint] of [
    ['！绑定uid 1234567', '崩坏3 应为 8~10 位数字'],
    ['¥绑定uid 123456789', '崩坏学园2 应为 6~8 位数字'],
    ['&绑定uid 1234567890', '未定事件簿 应为 8~9 位数字'],
    [',绑定uid 12345678', '星布谷地 应为 9 位数字']
  ]) {
    await account(peer, text, 'UID 格式不对（' + hint)
  }
  await account(peer, '#星布uid', '当前没有绑定账号或 UID')
}
