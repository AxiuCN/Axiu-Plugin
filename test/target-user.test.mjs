/**
 * 查询目标解析（components/targetUser.js）
 *
 * 覆盖：
 * - `@` 他人时目标是对方（不是发送者），且拿的是对方的绑定
 * - `@` 自己等同于本人查询
 * - 失败文案按「谁的问题」分流：本人没绑才让他扫码，@ 他人只说对方
 * - 文案不出现 UID（内部标识不进群消息）
 */
import fs from 'node:fs'
import { importMod, installFrameworkStubs, checker, tmpFile } from './_helper.mjs'

const dbFile = tmpFile('target-user.db')
fs.rmSync(dbFile, { force: true })
process.env.AXIU_DB_STORAGE = dbFile

globalThis.fetch = async () => ({
  ok: true,
  json: async () => ({
    retcode: 0,
    data: { list: [{ game_biz: 'hk4e_cn', game_uid: '100000002' }, { game_biz: 'hkrpg_cn', game_uid: '200000001' }] }
  })
})

installFrameworkStubs()
const { check, finish } = checker()

const { resolveTarget, noDataTip } = await importMod('components/targetUser.js')
const { bindCk } = await importMod('model/mys/ckBind.js')

console.log('=== 失败文案：按「谁的问题」分流 ===')
{
  const selfNoCk = noDataTip({ isSelf: true, game: 'sr', hasCk: false })
  check('本人没绑定 → 引导扫码', selfNoCk.includes('#扫码登录'), selfNoCk)
  const otherNoCk = noDataTip({ isSelf: false, game: 'sr', hasCk: false })
  check('@ 他人没绑定 → 说的是对方', otherNoCk.includes('对方') && !otherNoCk.includes('#扫码登录'), otherNoCk)
  const selfNoRole = noDataTip({ isSelf: true, game: 'gs', hasCk: true })
  check('本人有账号但没该游戏角色 → 提登录游戏 / 刷新 CK', selfNoRole.includes('原神') && selfNoRole.includes('#刷新ck'), selfNoRole)
  const otherNoRole = noDataTip({ isSelf: false, game: 'gs', hasCk: true })
  check('@ 他人有账号但没角色 → 只说对方', otherNoRole.includes('对方') && !otherNoRole.includes('#刷新ck'), otherNoRole)
  check('文案里不出现任何 UID 形态的数字', ![selfNoCk, otherNoCk, selfNoRole, otherNoRole].some(s => /\d{8,}/.test(s)))
}

console.log('=== 目标解析 ===')
{
  await bindCk({ user_id: '40001' }, 'ltuid=90000040;account_id=90000040;cookie_token=z;')
  const self = await resolveTarget({ user_id: '40001', msg: '#星琼' })
  check('没有 at 时目标是发送者', self.qq === '40001' && self.isSelf === true, JSON.stringify({ qq: self.qq, isSelf: self.isSelf }))
  check('本人取到自己的绑定 UID', self.user.getUid('sr') === '200000001', self.user.getUid('sr'))

  const at = await resolveTarget({ user_id: '40002', at: '40001', msg: '#星琼' })
  check('@ 他人时目标是对方', at.qq === '40001' && at.isSelf === false, JSON.stringify({ qq: at.qq, isSelf: at.isSelf }))
  check('@ 他人时拿到的是对方的绑定 UID', at.user.getUid('gs') === '100000002', at.user.getUid('gs'))

  const atSelf = await resolveTarget({ user_id: '40001', at: '40001', msg: '#星琼' })
  check('@ 自己等同本人查询', atSelf.isSelf === true && atSelf.qq === '40001')

  const stranger = await resolveTarget({ user_id: '40003', at: '49999', msg: '#星琼' })
  check('@ 一个没绑定的陌生人也能解析出对方 QQ', stranger.qq === '49999' && stranger.isSelf === false, stranger.qq)
  check('陌生人没有任何绑定', stranger.user.hasCk === false, String(stranger.user.hasCk))
}

finish()
