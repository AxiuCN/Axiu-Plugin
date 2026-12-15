/**
 * 扫码后 stoken 归档（model/qrUser.js 的 seachUid）
 *
 * 覆盖：三个游戏（含绝区零 nap_cn）都落盘、条目显式记 game、
 * 绝区零的 region 也是 prod_* 所以不能靠前缀判、纯绝区零账号也照样写文件、
 * uid 缺失时跳过该条不写空键、旧数据（没有 game 字段）仍按原判据。
 */
import fs from 'node:fs'
import path from 'node:path'
import { importMod, installFrameworkStubs, checker, tmpDir } from './_helper.mjs'

const stokenDir = path.join(tmpDir, 'seachuid-stoken')
fs.rmSync(stokenDir, { recursive: true, force: true })
fs.mkdirSync(stokenDir, { recursive: true })
process.env.AXIU_STOKEN_DIR = stokenDir

installFrameworkStubs()
const { check, finish } = checker()

/** 各 biz 返回的角色列表（按用例替换） */
let roles = {}
const rolesCalls = []
const reply = payload => ({ ok: true, status: 200, text: async () => JSON.stringify(payload) })
globalThis.fetch = async url => {
  const u = String(url)
  if (u.includes('getUserGameRolesByCookie')) {
    const biz = /game_biz=([a-z0-9_]+)/.exec(u)?.[1] || ''
    rolesCalls.push(biz)
    return reply({ retcode: 0, data: { list: roles[biz] || [] } })
  }
  return reply({ retcode: 0, data: {} })
}

const { default: QrUser } = await importMod('model/qrUser.js')
const { default: stokenStore } = await importMod('model/stokenStore.js')
const { listSkAccounts, gameOfRegion } = await importMod('model/mys/accountView.js')

/** 造一个「扫码成功」的 QrUser 事件 */
function mkUser (qq) {
  const replies = []
  const e = {
    user_id: qq,
    uid: '100000001',
    raw_message: 'stoken=v2_abc;',
    reply: async m => replies.push(String(m)),
    sk: new Map(Object.entries({
      stuid: '9479121',
      stoken: 'v2_abc',
      ltoken: 'lt_x',
      mid: 'MID'
    }))
  }
  return { e, replies }
}

console.log('=== 三个游戏都写进 stoken ===')
{
  roles = {
    hk4e_cn: [{ game_uid: '100000001', region: 'cn_gf01', region_name: '天空岛' }],
    hkrpg_cn: [{ game_uid: '200000001', region: 'prod_gf_cn', region_name: '星穹列车' }],
    nap_cn: [{ game_uid: '105000001', region: 'prod_gf_cn', region_name: '新艾利都' }]
  }
  rolesCalls.length = 0
  const { e, replies } = mkUser('71001')
  await new QrUser(e).seachUid({ data: { cookie_token: 'ct' } })

  const file = await stokenStore.getUserStoken('71001')
  check('查了三个 biz（含 nap_cn）',
    ['hk4e_cn', 'hkrpg_cn', 'nap_cn'].every(b => rolesCalls.includes(b)), rolesCalls.join(','))
  check('三条都落盘', Object.keys(file).length === 3, JSON.stringify(Object.keys(file)))
  check('原神条目带 game=gs', file['100000001']?.game === 'gs', String(file['100000001']?.game))
  check('星铁条目带 game=sr', file['200000001']?.game === 'sr', String(file['200000001']?.game))
  check('绝区零条目带 game=zzz（不靠 region 猜）', file['105000001']?.game === 'zzz', JSON.stringify(file['105000001']))
  check('回执列出三条 UID', replies.join(' ').includes('105000001'), replies.join(' '))
}

console.log('=== 归档后视图按游戏归类（绝区零不被当成星铁）===')
{
  const accs = await listSkAccounts('71001')
  check('一个账号聚合三条角色', accs.length === 1 && accs[0].uids.length === 3, JSON.stringify(accs.map(a => a.uids)))
  const zzz = accs[0].uids.find(u => u.uid === '105000001')
  check('绝区零条目的 game 是 zzz', zzz?.game === 'zzz', JSON.stringify(zzz))
  check('绝区零 region 也是 prod_*（所以不能靠前缀判）', /^prod_/.test(zzz?.region || ''), String(zzz?.region))
}

console.log('=== 纯绝区零账号也照样落盘 ===')
{
  roles = { hk4e_cn: [], hkrpg_cn: [], nap_cn: [{ game_uid: '105000002', region: 'prod_gf_cn', region_name: '新艾利都' }] }
  const { e, replies } = mkUser('71002')
  await new QrUser(e).seachUid({ data: { cookie_token: 'ct' } })
  const file = await stokenStore.getUserStoken('71002')
  check('纯绝区零账号也有 stoken 文件', Object.keys(file).join(',') === '105000002', JSON.stringify(Object.keys(file)))
  check('回执不再空手而归', replies.join(' ').includes('105000002'), replies.join(' '))
}

console.log('=== uid 缺失时跳过该条、不写空键 ===')
{
  roles = { hk4e_cn: [{ game_uid: '', region: 'cn_gf01', region_name: '天空岛' }], hkrpg_cn: [], nap_cn: [] }
  const { e, replies } = mkUser('71003')
  const stored = await new QrUser(e).seachUid({ data: { cookie_token: 'ct' } })
  check('角色全部无效时不回绑定成功', stored === false && replies.length === 0)
  const file = await stokenStore.getUserStoken('71003')
  check('不会写出空 uid 的条目', Object.keys(file).length === 0, JSON.stringify(Object.keys(file)))
}

console.log('=== uid 字段换名时走 pickUid 兜底 ===')
{
  // 米游社给过 `uid` 而不是 `game_uid`（也见过空串），直接读 game_uid 会把角色丢掉
  roles = { hk4e_cn: [{ uid: '106000001', region: 'cn_gf01', region_name: '天空岛' }], hkrpg_cn: [], nap_cn: [] }
  const { e, replies } = mkUser('71004')
  await new QrUser(e).seachUid({ data: { cookie_token: 'ct' } })
  const file = await stokenStore.getUserStoken('71004')
  check('只给 uid 字段也能归档', Object.keys(file).join(',') === '106000001', JSON.stringify(Object.keys(file)))
  check('回执列出该 UID', replies.join(' ').includes('106000001'), replies.join(' '))
}

console.log('=== 旧数据（没有 game 字段）仍按 region 判 ===')
{
  check('cn_gf01 → 原神', gameOfRegion('cn_gf01') === 'gs', '')
  check('prod_gf_cn → 星铁', gameOfRegion('prod_gf_cn') === 'sr', '')
  check('显式 game 优先于前缀', gameOfRegion('prod_gf_cn', 'zzz') === 'zzz', '')
}

{
  const file = path.join(stokenDir, '71005.yaml')
  const raw = 'broken: ['
  fs.writeFileSync(file, raw)
  let failed = false
  try {
    stokenStore.saveBingStoken('71005', { 101000001: { uid: '101000001' } })
  } catch { failed = true }
  check('旧 SK 文件损坏时中止合并并保留原文', failed && fs.readFileSync(file, 'utf8') === raw)
}

{
  const file = path.join(stokenDir, '71006.yaml')
  fs.writeFileSync(file, 'uid: "101000002"\nstoken: local-a\n')
  stokenStore.saveBingStoken('71006', { 101000003: { uid: '101000003', stoken: 'local-b' } })
  const records = await stokenStore.getUserStoken('71006')
  check('旧单账号文件追加另一角色后保留原账号', records['101000002']?.stoken === 'local-a' &&
    records['101000003']?.stoken === 'local-b')
}

finish()
