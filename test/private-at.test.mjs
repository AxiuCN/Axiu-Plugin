/**
 * 私聊不能带 `@` 段（issue #8）
 *
 * OneBot v11 私聊发 at 会整条发送失败（retcode 1400），扫码登录 / 云游戏授权 / 重复触发提示
 * 都可能在私聊触发，统一走 `components/atSegment.js` 的 `withAt()`：私聊只发内容、群聊保留 at。
 */
import fs from 'node:fs'
import { checker, importMod, installFrameworkStubs, mod } from './_helper.mjs'

installFrameworkStubs()
const { check, finish } = checker()
const { withAt } = await importMod('components/atSegment.js')

console.log('=== 私聊不带 at、群聊保留 at ===')
{
  const at = qq => ({ type: 'at', data: { qq } })
  globalThis.segment = { ...(globalThis.segment || {}), at }
  const priv = withAt({ user_id: '123', isPrivate: true }, '扫码', 'IMG')
  check('私聊：只有内容', priv.length === 2 && priv[0] === '扫码' && priv[1] === 'IMG', JSON.stringify(priv))
  const priv2 = withAt({ user_id: '123', message_type: 'private' }, '扫码')
  check('私聊：message_type=private 也认', priv2.length === 1 && priv2[0] === '扫码', JSON.stringify(priv2))
  const group = withAt({ user_id: '123', message_type: 'group' }, '扫码')
  check('群聊：at 段在最前', group.length === 2 && group[0]?.type === 'at' && group[0]?.data?.qq === '123' && group[1] === '扫码', JSON.stringify(group))
  const old = globalThis.segment
  globalThis.segment = undefined
  let noSeg
  try { noSeg = withAt({ user_id: '1' }, 'x') } finally { globalThis.segment = old }
  check('没有 segment 时退化为纯内容', noSeg.length === 1 && noSeg[0] === 'x', JSON.stringify(noSeg))
}

console.log('=== 接线：扫码相关回复都走 withAt ===')
{
  for (const file of ['apps/qrLogin.js', 'apps/cloudQr.js', 'model/qrLogin.js']) {
    const src = fs.readFileSync(mod(file), 'utf8')
    check(`${file} 不再直接 segment.at`, !/segment\.at\(/.test(src), '')
    check(`${file} 引入并使用了 withAt`, src.includes("from '../components/atSegment.js'") && src.includes('withAt('), '')
  }
}

finish()
