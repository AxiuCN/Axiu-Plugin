import assert from 'node:assert/strict'
import fs from 'node:fs'
import { account, withSk } from './_account.mjs'

export const meta = { name: '顶层单条旧 SK 删除后文件消失' }

export default async function ({ peer, framework }) {
  const row = { game: 'bh3', uid: '123456789', stuid: '80021', stoken: 'v2_test_legacy' }
  await withSk(framework, row, async file => {
    await account(peer, '!删除sk1', 'image')
    assert.equal(fs.existsSync(file), false, '旧 SK 文件未删除')
    await account(peer, '#崩三uid', '当前没有绑定账号或 UID')
  })
}
