/**
 * 查询池兜底（model/mys/MysUser.js #getByQueryUid / #findCkByDb）
 *
 * 背景：查询池（哪条 CK 查过哪个 UID）落在**按日过期**的 Redis 键里，只有扫码登录 /
 * 刷新 CK 时才会写。跨日、重启、缓存被清之后池子是空的，只信池子会把「账号明明还在」
 * 误判成「没有 CK」——真机现象是 #体力 / #探索 / #原石 一起回「未获取到数据」。
 *
 * 覆盖：
 * - 池空 + 账号表有归属 → 仍取到 CK（2026-12-09 之前的实现这里返回 false）
 * - 命中后回填池子，后续查询不再扫账号表
 * - 账号表没有归属 / 账号 CK 为空 → 不凑数
 * - onlySelfCk=false 的分配语义不变（池空仍返回 false，不扫表）
 * - 归属按游戏判定：sr 的 UID 不能当 gs 的 CK
 */
import path from 'node:path'
import { importMod, installFrameworkStubs, checker, tmpDir } from './_helper.mjs'

const dbFile = path.join(tmpDir, 'mys-user-pool.db')
process.env.AXIU_DB_STORAGE = dbFile

const store = installFrameworkStubs()
const { check, finish } = checker()

const { MysUserDB } = await importMod('model/db/index.js')
const { default: MysUser } = await importMod('model/mys/MysUser.js')
const { default: DailyCache } = await importMod('model/mys/DailyCache.js')

const GS_UID = '210057692'
const SR_UID = '100027197'
const OWNER = {
  ltuid: 305071844,
  ck: 'ltuid=305071844; cookie_token=stub',
  type: 'mys',
  device: 'stub-device',
  uids: { gs: [GS_UID], sr: [], zzz: [] }
}
const SR_ONLY = {
  ltuid: 305071845,
  ck: 'ltuid=305071845; cookie_token=stub',
  type: 'mys',
  device: 'stub-device',
  uids: { gs: [], sr: [SR_UID], zzz: [] }
}
const NO_CK = {
  ltuid: 305071846,
  ck: '',
  type: 'mys',
  device: 'stub-device',
  uids: { gs: ['299999998'], sr: [], zzz: [] }
}

let rows = [OWNER, SR_ONLY, NO_CK]
let findAllCalls = 0
MysUserDB.findAll = async () => { findAllCalls++; return rows }
MysUserDB.find = async ltuid => rows.find(r => String(r.ltuid) === String(ltuid)) || false

/** 当日池子里的 UID → ltuid 映射 */
const poolKey = () => DailyCache.create(GS_UID, 'gs').getTableKey('query-detail')

// 1. 池子为空（跨日/重启）时，按账号表兜底
const hit = await MysUser.getByQueryUid(GS_UID, 'gs', true)
check('池空时仍能取到本人 CK', !!hit && hit.ck === OWNER.ck, String(hit && hit.ck))
check('兜底会扫一次账号表', findAllCalls === 1, String(findAllCalls))

// 2. 兜底命中后把映射写回当日池子（下次走快路径）
const backfilled = store.zsets.get(poolKey())
check('兜底命中后回填查询池', backfilled?.get(GS_UID) === OWNER.ltuid,
  String(backfilled?.get(GS_UID)))

// 3. 池子已有映射 → 不再扫账号表
const hit2 = await MysUser.getByQueryUid(GS_UID, 'gs', true)
check('池子命中直接返回', !!hit2 && hit2.ck === OWNER.ck)
check('池子命中不再扫账号表', findAllCalls === 1, String(findAllCalls))

// 4. 账号表里没人认领这个 UID → false（不能随便塞一条 CK）
const unknown = await MysUser.getByQueryUid('299999997', 'gs', true)
check('无归属时不凑数', unknown === false, String(unknown))

// 5. 账号 CK 为空不参与兜底
const emptyCk = await MysUser.getByQueryUid('299999998', 'gs', true)
check('CK 为空的账号不算命中', emptyCk === false, String(emptyCk))

// 6. onlySelfCk=false 保持原分配语义：池空即 false，不扫账号表
//    用 zzz 这条从没写过的池子，避免受前面回填时写入的 count 表影响
const callsBefore = findAllCalls
const shared = await MysUser.getByQueryUid('299999996', 'zzz', false)
check('分配路径池空返回 false', shared === false, String(shared))
check('分配路径不扫账号表', findAllCalls === callsBefore, String(findAllCalls))

// 7. 归属按游戏判定：sr 的 UID 不能当 gs 用
const wrongGame = await MysUser.getByQueryUid(SR_UID, 'gs', true)
check('跨游戏 UID 不认作本人 CK', wrongGame === false, String(wrongGame))
const rightGame = await MysUser.getByQueryUid(SR_UID, 'sr', true)
check('同游戏 UID 命中正确账号', rightGame?.ltuid === SR_ONLY.ltuid, String(rightGame?.ltuid))

// 清理中断时计数表可能还指向已删除的账号。应在同一次分配继续找可用 CK。
const daily = DailyCache.create(GS_UID, 'gs')
const count = daily.getTableKey('query-detail', 'count')
await redis.zAdd(count, { score: 0, value: '305071840' })
await redis.zAdd(count, { score: 1, value: String(OWNER.ltuid) })
const available = await MysUser.getByQueryUid('299999991', 'gs', false)
check('残留分配项不遮住下一个可用账号', available?.ck === OWNER.ck)

finish()
