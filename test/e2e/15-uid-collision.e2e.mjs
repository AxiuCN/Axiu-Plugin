import { account } from './_account.mjs'

export const meta = { name: '同号跨游戏切换和删除互不影响' }

export default async function ({ peer }) {
  await account(peer, '!绑定uid 123456789', '已登记崩坏3 UID 123456789')
  await account(peer, '&绑定uid 123456789', '已登记未定事件簿 UID 123456789')
  await account(peer, '#崩三uid1', 'image')
  await account(peer, '！删除uid1', 'image')
  await account(peer, '#崩坏3uid1', '崩坏3分区没有第 1 个 UID')
  await account(peer, '#未定uid1', 'image')
  await account(peer, '&解绑uid1', 'image')
  await account(peer, '#未定事件簿uid', '当前没有绑定账号或 UID')
}
