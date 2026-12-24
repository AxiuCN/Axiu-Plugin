import fs from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import path from 'node:path'
import { GROUP, MEMBER, assertText, assertImage } from './_helper.mjs'

export async function account (peer, text, expected) {
  await peer.sendGroupMessage({ group: GROUP, user: MEMBER, text })
  const reply = await peer.expectGroupReply({ group: GROUP })
  if (expected === 'image') assertImage(reply, text)
  else assertText(reply, expected, text)
  return reply
}

// 绕开机器人内的 NoteUser 缓存，确认指令返回后主 UID 已写入公共 CI 的 SQLite 库。
export function savedGames (framework) {
  const db = new DatabaseSync(path.join(framework.root, 'data/db/data.db'), { readOnly: true })
  try {
    const row = db.prepare('SELECT games FROM Users WHERE id = ?').get(MEMBER)
    return JSON.parse(row.games)
  } finally {
    db.close()
  }
}

// 只允许在隔离框架的合成成员名下新建文件。已有文件时拒绝覆盖。
export async function withSk (framework, data, run) {
  const dir = path.join(framework.root, 'plugins', 'Axiu-Plugin', 'data', 'stoken')
  const file = path.join(dir, MEMBER + '.yaml')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(file, JSON.stringify(data), { flag: 'wx' })
  try {
    await run(file)
  } finally {
    fs.rmSync(file, { force: true })
  }
}
