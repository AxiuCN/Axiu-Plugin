import path from 'node:path'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { GROUP, assertImage, assertText } from './_helper.mjs'

export const meta = { name: '三游戏账号查询和解绑' }

export default async function ({ peer, framework }) {
  const user = '10000004'
  const db = new DatabaseSync(path.join(framework.root, 'data/db/data.db'), { open: true })
  const ask = async text => {
    await peer.sendGroupMessage({ group: GROUP, user, text })
    return peer.expectGroupReply({ group: GROUP })
  }
  try {
    // 预置未在前序场景发过消息的测试用户，避免复用老的空账号缓存。
    const uids = { gs: ['100000001'], sr: ['200000001'], zzz: ['300000001'] }
    const games = Object.fromEntries(Object.entries(uids).map(([game, [uid]]) => [game, { uid, data: {} }]))
    db.prepare('INSERT INTO MysUsers(ltuid,ck,device,uids,createdAt,updatedAt) VALUES(?,?,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)')
      .run(90000001, 'ltuid=90000001;cookie_token=test;', 'fixture', JSON.stringify(uids))
    db.prepare('INSERT INTO Users(id,ltuids,games,createdAt,updatedAt) VALUES(?,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)')
      .run(user, '90000001', JSON.stringify(games))
    assertImage(await ask('#uid'), '#uid')
    assertImage(await ask('#删除ck'), '#删除ck')
    assert.equal(db.prepare('SELECT ltuids FROM Users WHERE id=?').get(user).ltuids, '')
    assertText(await ask('#原神uid'), '当前没有绑定账号或 UID', '解绑后不应命中旧缓存')
  } finally {
    db.close()
  }
}
