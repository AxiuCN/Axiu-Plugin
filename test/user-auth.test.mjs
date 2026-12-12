/**
 * 查询鉴权（model/mys/userAuth.js）—— 取 UID 与按 UID 找 CK
 *
 * 覆盖：
 * - 事件带 UID（新用户自动登记、老用户不改主 UID、matchMsgUid=false 时不采信）/ 消息内 UID / 群名片 UID / @目标用户
 * - 无任何 UID 时返回 false 且不回复（回执由调用方给，避免一条命令回两条「请绑定」）
 * - 取到的新 UID 会登记进用户库（autoRegUid）
 * - checkUidBing 只认 UID 本人绑定的 CK，游戏之间不串
 */
import fs from 'node:fs'
import { importMod, installFrameworkStubs, checker, tmpFile } from './_helper.mjs'

const dbFile = tmpFile('user-auth.db')
fs.rmSync(dbFile, { force: true })
process.env.AXIU_DB_STORAGE = dbFile

globalThis.fetch = async () => ({
  ok: true,
  json: async () => ({
    retcode: 0,
    data: {
      list: [
        { game_biz: 'hk4e_cn', game_uid: '100000002' },
        { game_biz: 'hkrpg_cn', game_uid: '200000001' },
        { game_biz: 'nap_cn', game_uid: '300000001' }
      ]
    }
  })
})

installFrameworkStubs()
const { check, finish } = checker()

const { default: NoteUser } = await importMod('model/mys/NoteUser.js')
const { bindCk } = await importMod('model/mys/ckBind.js')
const { getUid, checkUidBing } = await importMod('model/mys/userAuth.js')
const { UserDB } = await importMod('model/db/index.js')
const { default: MysUser } = await importMod('model/mys/MysUser.js')

console.log('=== 绑定后的 CK 检索 ===')
const COOKIE = 'ltuid=90000010;account_id=90000010;cookie_token=z;'
{
  await bindCk({ user_id: '30001' }, COOKIE)
  const gs = await checkUidBing('100000002', 'gs')
  check('按 UID 取到本人 CK', !!gs?.ck, gs?.ck)
  check('星铁 UID 用 gs 查不到', (await checkUidBing('100000002', 'sr')) === false)
  check('未绑定 UID 返回 false', (await checkUidBing('999999999', 'gs')) === false)
  const sr = await checkUidBing('200000001', 'sr')
  check('星铁 UID 按 sr 取到 CK', !!sr?.ck)
}

console.log('=== 取 UID 的四条路径 ===')
{
  let replied = 0
  const e = { user_id: '30002', msg: '帮我查 987654321 的深渊', reply: () => replied++ }
  const uid = await getUid(e, true)
  check('消息内 UID 被取到', uid === '987654321', String(uid))
  check('取 UID 过程不回复', replied === 0)

  const row = await UserDB.find('30002')
  check('新 UID 已登记进用户库', row.games.gs.data['987654321']?.type === 'reg', JSON.stringify(row.games.gs))
  check('新 UID 成为主 UID', row.games.gs.uid === '987654321', row.games.gs.uid)

  const again = await getUid({ user_id: '30002', msg: '没有数字的消息' }, true)
  check('无 UID 时回落到已绑定主 UID', again === '987654321', String(again))

  const atUid = await getUid({ user_id: '30003', at: '30002', msg: 'x' }, true)
  check('@ 目标用户取其绑定 UID', atUid === '987654321', String(atUid))

  const cardUid = await getUid({ user_id: '30004', msg: 'hello', sender: { card: '昵称 555666777' } }, true)
  check('群名片内 UID 兜底', cardUid === '555666777', String(cardUid))
}

console.log('=== 事件自带 UID（命令参数） ===')
{
  // 新用户：e.uid 直接登记为主 UID
  const fresh = await getUid({ user_id: '30006', uid: '444555666' }, true)
  check('新用户按事件 UID 登记', fresh === '444555666', String(fresh))
  const freshRow = await UserDB.find('30006')
  check('事件 UID 成为主 UID', freshRow.games.gs.uid === '444555666', freshRow.games.gs.uid)
  check('事件 UID 写入注册表', freshRow.games.gs.data['444555666']?.type === 'reg', JSON.stringify(freshRow.games.gs))

  // 已绑定用户：e.uid 只作为本次查询目标，不抢主 UID、也不登记
  const bound = await getUid({ user_id: '30001', uid: '555666777' }, true)
  check('老用户按事件 UID 查询', bound === '555666777', String(bound))
  const boundRow = await UserDB.find('30001')
  check('老用户主 UID 不被切换', boundRow.games.gs.uid === '100000002', boundRow.games.gs.uid)
  const boundUser = await NoteUser.create('30001')
  check('事件 UID 不被登记进注册表', !boundUser.getUidData('555666777', 'gs'), JSON.stringify(boundUser.getUidData('555666777', 'gs')))

  // matchMsgUid=false：不采信事件 UID，回落当前绑定
  const ignored = await getUid({ user_id: '30006', uid: '999888777' }, false)
  check('matchMsgUid=false 时不采信事件 UID', ignored === '444555666', String(ignored))
}

console.log('=== 边界 ===')
{
  const none = await getUid({ user_id: '30005', msg: 'hello' }, true)
  check('完全取不到 UID 时返回 false', none === false, String(none))

  const e = { user_id: '30001', isSr: true, msg: '200000001' }
  const srUid = await getUid(e, true)
  check('星铁事件按 sr 游戏取 UID', srUid === '200000001', String(srUid))

  const row = await UserDB.find('30001')
  check('已绑定用户不会被消息 UID 抢主 UID', row.games.gs.uid === '100000002', row.games.gs.uid)

  const user = await NoteUser.create('30005')
  check('无 UID 用户不产生空绑定', !user.hasUid('', 'gs'))
}

console.log('=== uids 缺记时的兜底（只认唯一账号，且不串号） ===')
{
  // 兜底只在「该账号这个游戏下一条 UID 记录都没有」时生效；
  // 正例依赖查询池/实例缓存的时序，这里只断言「不串号」的三条负例
  check('不传 qq 时不兜底（保持旧的「只认 uids」语义）', (await checkUidBing('200000099', 'sr')) === false)
  check('账号在该游戏下已有记录但不含此 UID → 拒绝，不串号', (await checkUidBing('299999999', 'sr', '30001')) === false)
  check('账号根本不存在的 QQ 也不兜底', (await checkUidBing('200000099', 'sr', '39999')) === false)
}

finish()
