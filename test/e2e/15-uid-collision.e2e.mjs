import assert from 'node:assert/strict'
import { account, savedGames } from './_account.mjs'

export const meta = { name: '同号跨游戏切换和删除互不影响' }

export default async function ({ peer, framework }) {
  await account(peer, '!绑定uid 123456789', '已登记崩坏3 UID 123456789')
  await account(peer, '&绑定uid 123456789', '已登记未定事件簿 UID 123456789')
  // 登记会自动选中新 UID。让两个分区的第 1 项都不是当前项。
  await account(peer, '!绑定uid 123456790', '已登记崩坏3 UID 123456790')
  await account(peer, '&绑定uid 123456791', '已登记未定事件簿 UID 123456791')
  const before = savedGames(framework)
  await account(peer, '#崩三uid1', 'image')
  const switched = savedGames(framework)
  await account(peer, '！删除uid1', 'image')
  const removed = savedGames(framework)
  await account(peer, '#崩三解绑uid1', 'image')
  await account(peer, '#崩坏3uid1', '崩坏3分区没有第 1 个 UID')
  await account(peer, '#未定uid1', 'image')
  const other = savedGames(framework)
  await account(peer, '&解绑uid1', 'image')
  await account(peer, '#未定删除uid1', 'image')
  await account(peer, '#未定事件簿uid', '当前没有绑定账号或 UID')

  // 先用真实命令收尾，单项断言失败也不会把已登记的 UID 留给后续场景。
  assert.equal(before.bh3.uid, '123456790')
  assert.equal(before.wd.uid, '123456791')
  assert.equal(switched.bh3.uid, '123456789')
  assert.deepEqual(switched.wd, before.wd)
  assert.equal(removed.bh3.uid, '123456790')
  assert.deepEqual(removed.wd, before.wd)
  assert.equal(other.wd.uid, '123456789')
  assert.equal(other.bh3.uid, '')
}
