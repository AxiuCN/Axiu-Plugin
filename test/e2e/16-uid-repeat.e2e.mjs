import assert from 'node:assert/strict'
import { account, savedGames } from './_account.mjs'

export const meta = { name: '短 UID 重复登记只保留一行' }

export default async function ({ peer, framework }) {
  await account(peer, '#崩二绑定uid 1234567', '已登记崩坏学园2 UID 1234567')
  await account(peer, '￥绑定 1234567', '已登记崩坏学园2 UID 1234567')
  await account(peer, '#崩二uid2', '崩坏学园2分区没有第 2 个 UID')
  await account(peer, '#崩二绑定uid 1234568', '已登记崩坏学园2 UID 1234568')
  const before = savedGames(framework)
  await account(peer, '¥uid1', 'image')
  const after = savedGames(framework)
  await account(peer, '#崩二删除uid2', 'image')
  await account(peer, '#崩二解绑uid 1', 'image')
  await account(peer, '#崩坏学园2uid', '当前没有绑定账号或 UID')
  assert.equal(before.bh2.uid, '1234568')
  assert.equal(after.bh2.uid, '1234567')
}
