/** 在第二次换票返回前完成重登或转移，验证写库条件和原请求的重试行为。 */
import fs from 'node:fs'
import path from 'node:path'
import { checker, importMod, installFrameworkStubs, tmpFile } from './_helper.mjs'

const { check, finish } = checker()
const root = fs.mkdtempSync(tmpFile('sk-refresh-'))
Object.assign(process.env, {
  AXIU_DB_STORAGE: path.join(root, 'users.db'),
  AXIU_STOKEN_DIR: root,
  AXIU_STOKEN_FALLBACK: path.join(root, 'external'),
  AXIU_CONFIG_DIR: root
})
installFrameworkStubs()
const uid = '123456789'
let onReturn
let exchanges = 0
let used
globalThis.fetch = async (url, options) => {
  if (String(url).includes('app/exchange')) {
    exchanges++
    const body = JSON.parse(options.body)
    used = body.src_token.token
    const dst = body.dst_token_type
    const reject = dst === 4 && await onReturn?.()
    const payload = reject ? { retcode: -100 } : { retcode: 0, data: { token: { token: 'token' + dst } } }
    return { ok: true, status: 200, text: async () => JSON.stringify(payload) }
  }
  const list = [{ game_biz: 'hk4e_cn', game_uid: uid }]
  return { ok: true, json: async () => ({ retcode: 0, data: { list } }) }
}
const { UserDB, MysUserDB, sequelize } = await importMod('model/db/index.js')
const { bindCk } = await importMod('model/mys/ckBind.js')
const { findStokenByLtuid, refreshCkByLtuid, refreshAndRetry } = await importMod('model/mys/ckRefresh.js')
const { default: store } = await importMod('model/stokenStore.js')

for (const [i, label] of ['签到刷新时重登', '查询刷新时重登', '同 CK 转移', '旧换票失败', '未传 CK 时重登'].entries()) {
  const qq = String(763000 + i)
  const owner = i === 2 ? '763100' : qq
  const id = String(95700000 + i)
  const first = `ltuid=${id};ltoken=one;cookie_token=old;`
  const second = i === 2 ? first : `ltuid=${id};ltoken=two;cookie_token=login;`
  const login = async (user_id, ck, stoken) => {
    const { user } = await bindCk({ user_id }, ck)
    store.saveBingStoken(user_id, { [uid]: { uid, game: 'gs', stuid: id, stoken, mid: 'fixture' } })
    return user
  }
  const previous = await login(qq, first, 'v2_first')
  let entered = false
  onReturn = async () => {
    if (owner !== qq) {
      await previous.delMysUser(id)
    }
    await login(owner, second, 'v2_second')
    entered = (await MysUserDB.find(id)).ck === second
    return i === 3
  }
  let retried = false
  const api = { cookie: first, getData: async () => { retried = true } }
  const late = i === 1 ? await refreshAndRetry(api, 'index', {}, false) :
    await refreshCkByLtuid(id, i === 4 ? {} : { ck: first })
  onReturn = null
  check(label + '：旧结果不写回、不重试', entered && !late && !retried && api.cookie === first &&
    (await MysUserDB.find(id)).ck === second)
  check(label + '：新 SK 和归属保留', store.getOwnStoken(owner)[uid]?.stoken === 'v2_second' &&
    (await UserDB.findByPk(owner)).ltuids === id)
  const before = exchanges
  if (first !== second) {
    check(label + '：过时的 CK 不能再启动换票', !await refreshCkByLtuid(id, { ck: first }) && exchanges === before)
  }
  const [a, b] = await Promise.all([refreshCkByLtuid(id, { ck: second }), refreshCkByLtuid(id, { ck: second })])
  check(label + '：新登录立即可刷新，并发只换一轮', !!a && a === b && exchanges === before + 2 &&
    used === 'v2_second' && a.includes('cookie_token=token4;') && (await MysUserDB.find(id)).ck === a)
}

// #删除ck 保留原 QQ 的 SK。即使旧文件先被扫描到，新绑定也只能使用自己名下的票。
const id = '95700200'
const ck = `ltuid=${id};cookie_token=test;`
const ticket = stoken => ({ [uid]: { uid, game: 'gs', stuid: id, stoken, mid: 'fixture' } })
const { user } = await bindCk({ user_id: '764001' }, ck)
store.saveBingStoken('764001', ticket('v2_old'))
await user.delMysUser(id)
await bindCk({ user_id: '764002' }, ck)
check('仅有旧 QQ 的票时不借用', !await findStokenByLtuid(id))
const count = exchanges
check('没有本人的票时不换票、不写库', !await refreshCkByLtuid(id, { ck }) &&
  exchanges === count && (await MysUserDB.find(id)).ck === ck)
const external = process.env.AXIU_STOKEN_FALLBACK
fs.mkdirSync(external, { recursive: true })
fs.writeFileSync(path.join(external, '764002.yaml'), JSON.stringify(ticket('v2_external')))
check('当前 QQ 的外部票优先于旧 QQ 的自有票', (await findStokenByLtuid(id))?.stoken.stoken === 'v2_external')
const api = { cookie: ck, getData: async () => ({ retcode: 0 }) }
const retried = await refreshAndRetry(api, 'index', {}, false)
check('补上本人外部票后可直接刷新并重试', retried?.retcode === 0 && used === 'v2_external' &&
  !api._ckRefreshing && api.cookie !== ck && (await MysUserDB.find(id)).ck === api.cookie)
UserDB.addHook('beforeFind', 'fail-owner', () => { throw new Error('read failed') })
try {
  check('归属读取失败时不使用全局旧票', !await findStokenByLtuid(id))
} finally {
  UserDB.removeHook('beforeFind', 'fail-owner')
}
await redis.set('Yz:NoteUser:mainId:764003', '764002')
store.saveBingStoken('764003', ticket('v2_alias'))
check('映射到主号的自有票仍可用', (await findStokenByLtuid(id))?.stoken.stoken === 'v2_alias')
await UserDB.upsert({ id: '764004', ltuids: id, games: {} })
check('多重归属时停止选票', !await findStokenByLtuid(id))
const ticketOnly = '95700201'
store.saveBingStoken('764005', { [uid]: { ...ticket('v2_once')[uid], stuid: ticketOnly } })
const once = await refreshCkByLtuid(ticketOnly, { persist: false })
check('仅本次使用的换票不新建账号行', once?.includes('cookie_token=token4;') && !(await MysUserDB.find(ticketOnly)))
await sequelize.close()
finish()
