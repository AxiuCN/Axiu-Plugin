/**
 * CK 续期链：`#获取ck` / `#刷新ck` 与自动刷新的取数口径
 *
 * 覆盖：
 * - `#获取ck` 按 stuid 聚合：同一账号下的多个角色只换一次票（2 次 dst 换票，不是每 uid 2 次）
 * - 换票失败后的冷却对 `refreshAndRetry`（MysApi 查询路径）同样生效，冷却期内不再打换票接口
 * - 一个坏掉的 stoken YAML 不再让全局查找抛错（`getBingStoken` 逐文件兜底）
 */
import fs from 'node:fs'
import path from 'node:path'
import { importMod, installFrameworkStubs, checker, tmpDir } from './_helper.mjs'

const stokenDir = path.join(tmpDir, 'refresh-ck-stoken')
fs.rmSync(stokenDir, { recursive: true, force: true })
fs.mkdirSync(stokenDir, { recursive: true })
process.env.AXIU_STOKEN_DIR = stokenDir
process.env.AXIU_DB_STORAGE = path.join(tmpDir, 'refresh-ck.db')

installFrameworkStubs()
const { check, finish } = checker()

/** 换票请求记录（body 里带 dst_token_type / mid / src_token） */
const exchangeCalls = []
let exchangeOk = true
/** passportApi 走 `response.text()` 再 JSON.parse，桩要按这个形状给 */
const reply = payload => ({ ok: true, status: 200, text: async () => JSON.stringify(payload) })

globalThis.fetch = async (url, options = {}) => {
  const u = String(url)
  if (u.includes('app/exchange')) {
    const body = JSON.parse(options.body || '{}')
    exchangeCalls.push(body)
    if (!exchangeOk) return reply({ retcode: -100, message: '登录失效' })
    return reply({ retcode: 0, data: { token: { token: 'tok' + body.dst_token_type } } })
  }
  return reply({ retcode: 0, data: {} })
}

/** 写一份 stoken YAML（JSON 就是合法 YAML，省掉序列化依赖） */
function writeStoken (qq, data) {
  fs.writeFileSync(path.join(stokenDir, `${qq}.yaml`), JSON.stringify(data))
}

const STUID_A = '123456789'
const STUID_B = '987654321'
const entry = (stuid, uid) => ({ stuid, stoken: 'v2_abc', mid: 'MID' + stuid, uid, userId: '70001', is_sign: true })

// 一个账号两个角色（原神 + 星铁），另一个账号一个角色
writeStoken('70001', {
  100000001: entry(STUID_A, '100000001'),
  200000002: entry(STUID_A, '200000002'),
  300000003: entry(STUID_B, '300000003')
})

console.log('=== #获取ck：按 stuid 聚合 ===')
{
  const { QrLoginApp } = await importMod('apps/qrLogin.js')
  const app = new QrLoginApp()

  const replies = []
  const e = {
    user_id: '70001',
    msg: '#获取ck',
    isPrivate: true,
    isGroup: false,
    reply: async msg => { replies.push(msg) },
    friend: { makeForwardMsg: async list => ({ nodes: list }) }
  }
  await app.updCookie(e)

  check('两个账号各换一次票（2 × dst=2/4 = 4 次，不是每个 uid 都换）', exchangeCalls.length === 4, String(exchangeCalls.length))
  check('同一账号的两次换票用的是同一个 stoken',
    exchangeCalls.every(c => c.src_token?.token === 'v2_abc') && exchangeCalls.every(c => /^MID\d+$/.test(c.mid || '')),
    JSON.stringify(exchangeCalls.map(c => c.mid)))
  check('dst 类型成对出现', exchangeCalls.filter(c => c.dst_token_type === 2).length === 2 &&
    exchangeCalls.filter(c => c.dst_token_type === 4).length === 2,
    JSON.stringify(exchangeCalls.map(c => c.dst_token_type)))

  const nodes = replies[0]?.nodes || []
  check('转发消息按账号给块（2 账号 × 2 段）', nodes.length === 4, String(nodes.length))
  check('标签里带该账号的全部角色 UID',
    String(nodes[0]?.message || '').includes('账号 ' + STUID_A) &&
    String(nodes[0]?.message || '').includes('100000001, 200000002'),
    String(nodes[0]?.message))
  check('cookie 是 v2 全字段且 stuid 对得上',
    String(nodes[1]?.message || '').includes('ltuid_v2=' + STUID_A) &&
    String(nodes[1]?.message || '').includes('cookie_token_v2=tok4'),
    String(nodes[1]?.message).slice(0, 120))
  check('第二个账号单独一块', String(nodes[2]?.message || '').includes('账号 ' + STUID_B), String(nodes[2]?.message))
}

console.log('=== 坏掉的 stoken 文件不再拖垮全局查找 ===')
{
  fs.writeFileSync(path.join(stokenDir, '70999.yaml'), 'a: [1, 2')
  const { default: stokenStore } = await importMod('model/stokenStore.js')
  let all = null
  let err = null
  try {
    all = await stokenStore.getBingStoken()
  } catch (e) {
    err = e
  }
  check('一个坏文件不再让整轮读取抛错', !err, String(err?.message || ''))
  check('坏文件被跳过，好文件照常读出', all?.length === 1, JSON.stringify(all?.length))

  const { findStokenByLtuid } = await importMod('model/mys/ckRefresh.js')
  const found = await findStokenByLtuid(STUID_A)
  check('按 ltuid 仍能找到 stoken', found?.userId === '70001' && found?.stoken?.stuid === STUID_A,
    JSON.stringify({ userId: found?.userId, stuid: found?.stoken?.stuid }))
}

console.log('=== 换票失败冷却覆盖 MysApi 路径 ===')
{
  const { refreshAndRetry } = await importMod('model/mys/ckRefresh.js')
  const api = {
    cookie: `ltuid=${STUID_A};account_id=${STUID_A};cookie_token=x;`,
    getData: async () => ({ retcode: 0, data: {} })
  }
  const { ready, MysUserDB, sequelize } = await importMod('model/db/index.js')
  await ready()
  await MysUserDB.upsert({ ltuid: STUID_A, ck: api.cookie, device: 'fixture' })

  exchangeOk = false
  const before = exchangeCalls.length
  const first = await refreshAndRetry(api, 'index', {}, false)
  check('换票失败时返回 false', first === false, JSON.stringify(first))
  check('失败那次确实打了换票接口（2 次）', exchangeCalls.length === before + 2, String(exchangeCalls.length - before))

  const afterFail = exchangeCalls.length
  const second = await refreshAndRetry(api, 'index', {}, false)
  check('冷却期内不再换票', exchangeCalls.length === afterFail, String(exchangeCalls.length - afterFail))
  check('冷却期内仍返回 false', second === false, JSON.stringify(second))
  await sequelize.close()
}

finish()
