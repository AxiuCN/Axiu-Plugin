import assert from 'node:assert/strict'
import fs from 'node:fs'
import { account, withSk } from './_account.mjs'

export const meta = { name: '删除同号复合键保留另一账号的纯键' }

export default async function ({ peer, framework }) {
  const uid = '12345678'
  const bh2 = { game: 'bh2', uid, stuid: '80022', stoken: 'v2_test_bh2' }
  const wd = { game: 'wd', uid, stuid: '80023', stoken: 'v2_test_wd' }
  await withSk(framework, { [uid]: bh2, ['wd:' + uid]: wd }, async file => {
    await account(peer, '#未定删除stoken1', 'image')
    await account(peer, '#未定事件簿uid1', '未定事件簿分区没有第 1 个 UID')
    await account(peer, '#崩二uid1', '该角色仅有 SK')
    await account(peer, '#崩二删除sk1', 'image')
    assert.equal(fs.existsSync(file), false, '删完两个账号后仍有 SK 残留')
  })
}
