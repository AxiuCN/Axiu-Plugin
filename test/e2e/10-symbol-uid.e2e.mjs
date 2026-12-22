import { account } from './_account.mjs'

export const meta = { name: '四游符号前缀命中对应 UID 分区' }

export default async function ({ peer }) {
  for (const [prefix, game] of [['!', '崩坏3'], ['￥', '崩坏学园2'], ['&', '未定事件簿'], ['，', '星布谷地']]) {
    await account(peer, prefix + 'UID1', game + '分区没有第 1 个 UID')
  }
}
