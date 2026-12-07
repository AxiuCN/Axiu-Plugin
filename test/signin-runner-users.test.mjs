/**
 * 批量签到的取数入口（modules/signin/runner.js 的 signAllUsers）
 *
 * 覆盖：
 * - 空用户表：返回空数组、**不产生 logger.error**（曾因 `{ default: UserDB }` 取到 undefined，
 *   定时签到永远「用户 0 人」，且只留一行 error 日志）
 * - 有 CK 的用户：从框架用户库读出来并进入编排（游戏全关、社区与云游戏关闭时不发请求）
 */
import fs from 'node:fs'
import { importMod, installFrameworkStubs, checker, tmpFile } from './_helper.mjs'

const dbFile = tmpFile('signin-runner.db')
fs.rmSync(dbFile, { force: true })
process.env.AXIU_DB_STORAGE = dbFile

installFrameworkStubs()
const { check, finish } = checker()

/** 记录 error 级日志（默认桩是 noop，这里要断言「没有报错」） */
const errors = []
globalThis.logger.error = (...args) => errors.push(args.join(' '))
globalThis.fetch = async () => ({ ok: true, json: async () => ({ retcode: 0, data: {} }) })

const { signAllUsers } = await importMod('modules/signin/runner.js')
const { UserDB } = await importMod('model/db/index.js')
const { default: NoteUser } = await importMod('model/mys/NoteUser.js')
const { default: MysUser } = await importMod('model/mys/MysUser.js')

/** 关掉所有会发请求的链路 */
const quietConfig = {
  games: { gs: false, sr: false, zzz: false },
  bbs: { enable: false },
  cloud: { genshin: false },
  pace: false
}

console.log('=== 空用户表 ===')
{
  errors.length = 0
  const list = await signAllUsers({ config: quietConfig, delayMs: 0 })
  check('返回空数组而不是抛错', Array.isArray(list) && list.length === 0, JSON.stringify(list))
  check('不产生 error 日志（UserDB 取到 undefined 时会打「读取用户表失败」）', errors.length === 0, errors.join(' | '))
}

console.log('=== 有 CK 的用户 ===')
{
  const COOKIE = 'ltuid=97000001;account_id=97000001;cookie_token=z;'
  const user = await NoteUser.create('30001')
  const mys = await MysUser.create('97000001')
  mys.setCkData({ ck: COOKIE })
  mys.addUid('100000001', 'gs')
  await mys.save()
  await user.addMysUser(mys)
  const stored = await NoteUser.create('30001')
  check('用户已落库并带 CK', stored.getMysUser('gs')?.ck === COOKIE, String(stored.getMysUser('gs')?.ck))
  check('Users 表里能按 qq 查到', (await UserDB.findAll({ where: { type: 'qq' } })).some(row => row.id === '30001'))

  errors.length = 0
  const list = await signAllUsers({ config: quietConfig, delayMs: 0 })
  check('批量签到读到该用户', list.length === 1 && list[0].qq === '30001', JSON.stringify(list.map(r => r.qq)))
  check('没有可取数的链路时不算失败', list[0] && Object.keys(list[0].games).length === 0, JSON.stringify(list[0]))
  check('读取用户表全程无错误', errors.length === 0, errors.join(' | '))
}

finish()