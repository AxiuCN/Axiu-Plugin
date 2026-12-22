import assert from 'node:assert/strict'
import { account } from './_account.mjs'

export const meta = { name: '群里带前缀查看凭据只回复私聊提示' }

export default async function ({ peer }) {
  for (const text of ['&我的sk', '！查看ck']) {
    const reply = await account(peer, text, '请私聊查看')
    assert.equal(reply.text.trim(), '请私聊查看')
    assert.ok(reply.segments.every(s => ['text', 'reply', 'at'].includes(s.type)))
  }
}
