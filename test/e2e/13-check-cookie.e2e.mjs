import assert from 'node:assert/strict'
import { account } from './_account.mjs'

export const meta = { name: '未登录时检查 CK 给出绑定引导' }

export default async function ({ peer }) {
  const reply = await account(peer, '#星布检查ck状态', '当前未绑定 CK')
  assert.match(reply.text, /扫码登录/)
}
