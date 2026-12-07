/**
 * 米游社 uid 字段的兜底（components/mysFields.js + 三处读点）
 *
 * 现象：接口这几个版本开始返回 `uid` 字段，而 `game_uid` 可能是空串；
 * 直接读 `game_uid` 的代码会把 uid 丢成空，签到/体力/#uid 全跟着空。
 * 这里钉住三件事：兜底取值、绑定写库、CK 状态里都不再丢 uid。
 */
import fs from 'node:fs'
import { checker, importMod, installFrameworkStubs, tmpFile } from './_helper.mjs'

const dbFile = tmpFile('mys-uid-fallback.db')
fs.rmSync(dbFile, { force: true })
process.env.AXIU_DB_STORAGE = dbFile

/** fetch 桩：roles 可按用例切换 */
let roles = []
let noteRetcode = 0
globalThis.fetch = async (url) => {
  const u = String(url)
  if (u.includes('getUserGameRolesByCookie')) {
    return { ok: true, json: async () => ({ retcode: 0, data: { list: roles } }) }
  }
  if (u.includes('dailyNote')) {
    return { ok: true, json: async () => ({ retcode: noteRetcode, message: noteRetcode ? 'err' : '', data: noteRetcode ? null : { current_resin: 1, max_resin: 200 } }) }
  }
  return { ok: true, json: async () => ({ retcode: 0, data: {} }) }
}

const warns = []
const store = installFrameworkStubs()
globalThis.logger.warn = (msg) => { warns.push(String(msg)) }

const { pickUid, pickNickname } = await importMod('components/mysFields.js')
const MysUser = (await importMod('model/mys/MysUser.js')).default
const { checkCkStatus } = await importMod('model/mys/checkCkStatus.js')
const { check, finish } = checker()

console.log('=== pickUid：字段名与形态兜底 ===')
{
  check('game_uid 正常值', pickUid({ game_uid: '210057692' }) === '210057692')
  check('game_uid 为空时取 uid', pickUid({ game_uid: '', uid: '210057692' }) === '210057692')
  check('数字形态转字符串', pickUid({ game_uid: 210057692 }) === '210057692')
  check('全空返回空串', pickUid({ game_uid: '', uid: '' }) === '')
  check('非法形态不认', pickUid({ game_uid: 'abc', uid: '12' }) === '')
  check('空对象/ null 不抛', pickUid({}) === '' && pickUid(null) === '')
  check('昵称兼容 nick_name', pickNickname({ nick_name: '开拓者' }) === '开拓者')
}

console.log('=== reqMysUid：game_uid 空串时仍写入 uid ===')
{
  roles = [
    { game_biz: 'hk4e_cn', game_uid: '183967466' },
    { game_biz: 'hkrpg_cn', game_uid: '', uid: '210057692' }
  ]
  warns.length = 0
  const mys = await MysUser.create('284466036')
  mys.setCkData({ ck: 'ltuid=284466036;ltoken=x;' })
  const ret = await mys.reqMysUid()
  check('接口成功', ret.status === 0, JSON.stringify(ret))
  check('原神 uid 正常写入', (mys.uids.gs || []).includes('183967466'), JSON.stringify(mys.uids))
  check('星铁 uid 走 uid 兜底写入', (mys.uids.sr || []).includes('210057692'), JSON.stringify(mys.uids))
  check('有兜底时不告警缺 uid', warns.length === 0, JSON.stringify(warns))
}

console.log('=== reqMysUid：两个字段都空时跳过并告警 ===')
{
  roles = [{ game_biz: 'hkrpg_cn', game_uid: '', uid: '' }]
  warns.length = 0
  const mys = await MysUser.create('284466037')
  mys.setCkData({ ck: 'ltuid=284466037;ltoken=y;' })
  const ret = await mys.reqMysUid()
  check('没有可用 uid 时不写入', !(mys.uids.sr || []).length, JSON.stringify(mys.uids))
  check('缺 uid 会告警（不静默）', warns.some(w => w.includes('缺 uid')), JSON.stringify(warns))
  check('函数本身不报错', ret.status === 0 || ret.status === 1, JSON.stringify(ret))
}

console.log('=== checkCkStatus：uids 不再含空串 ===')
{
  roles = [
    { game_biz: 'hkrpg_cn', game_uid: '', uid: '210057692' },
    { game_biz: 'hk4e_cn', game_uid: '', uid: '' }
  ]
  noteRetcode = 0
  const ret = await checkCkStatus('ltuid=284466036;ltoken=x;')
  check('uids 只留合法值', JSON.stringify(ret.uids) === JSON.stringify(['210057692']), JSON.stringify(ret.uids))
  check('状态正常（dailyNote 返回 0）', ret.status === 0, JSON.stringify(ret))
}

console.log('=== noteRetcode 非 0 时 uids 仍保留兜底值 ===')
{
  roles = [{ game_biz: 'hkrpg_cn', game_uid: '', uid: '210057692' }]
  noteRetcode = -100
  const ret = await checkCkStatus('ltuid=284466036;ltoken=x;')
  check('失败回执里仍带上 uid', JSON.stringify(ret.uids) === JSON.stringify(['210057692']), JSON.stringify(ret.uids))
}

finish()
