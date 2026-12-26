import assert from 'node:assert/strict'
import fs from 'node:fs'
import { account, withSk } from './_account.mjs'

export const meta = { name: '游戏归属不明时拒绝删除，同号旧票原样保留' }

export default async function ({ peer, framework }) {
  const uid = '123456789'
  const legacy = { uid, stuid: '80024', stoken: 'v2_fixture' }
  const gs = { uid, stuid: '80025', stoken: 'v2_other', game: 'gs' }
  await withSk(framework, { [uid]: legacy, ['gs:' + uid]: gs }, async file => {
    const before = fs.readFileSync(file, 'utf8')
    await account(peer, '#原神删除sk1', '无法确认')
    assert.equal(fs.readFileSync(file, 'utf8'), before)
  })
}
