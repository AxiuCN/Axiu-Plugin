import fs from 'node:fs'
import path from 'node:path'
import { GROUP, MEMBER, assertText, assertImage } from './_helper.mjs'

export async function account (peer, text, expected) {
  await peer.sendGroupMessage({ group: GROUP, user: MEMBER, text })
  const reply = await peer.expectGroupReply({ group: GROUP })
  if (expected === 'image') assertImage(reply, text)
  else assertText(reply, expected, text)
  return reply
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
