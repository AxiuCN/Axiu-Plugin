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
import path from 'node:path'
import { importMod, installFrameworkStubs, checker, tmpFile, mod } from './_helper.mjs'

const dbFile = tmpFile('target-user.db')
fs.rmSync(dbFile, { force: true })
process.env.AXIU_DB_STORAGE = dbFile

const requests = []
globalThis.fetch = async (url, options) => {
  if (String(url).endsWith('/genAuthKey')) {
    requests.push({ uid: String(JSON.parse(options.body).game_uid), cookie: options.headers.Cookie })
    return { ok: true, text: async () => JSON.stringify({ retcode: 0, data: { authkey: 'offline' } }) }
  }
  return {
    ok: true,
    json: async () => ({
      retcode: 0,
      data: { list: [{ game_biz: 'hk4e_cn', game_uid: '100000002' }, { game_biz: 'hkrpg_cn', game_uid: '200000001' }] }
    })
  }
}

installFrameworkStubs()
const { check, finish } = checker()

const { resolveTarget, noDataTip, rebindTargetEvent } = await importMod('components/targetUser.js')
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

console.log('=== 事件身份重绑（更新抽卡记录等按目标账号读写的命令用） ===')
{
  const replies = []
  const selfEvent = { user_id: '40001', msg: '#更新抽卡记录', uid: '100000002', reply: async m => replies.push(String(m)) }
  const self = await rebindTargetEvent(selfEvent, 'gs')
  check('本人：event 就是原事件（不做副本）', self.event === selfEvent && self.isSelf === true)
  check('本人：uid 沿用事件里的值', self.uid === '100000002', self.uid)

  const atEvent = { user_id: '40002', at: '40001', msg: '#更新抽卡记录', group_id: '90001', reply: async m => replies.push(String(m)) }
  const other = await rebindTargetEvent(atEvent, 'gs')
  check('@ 他人：目标是对方', other.isSelf === false && other.target.qq === '40001', JSON.stringify(other.target))
  check('@ 他人：事件身份换成目标', other.event.user_id === '40001' && other.event.user === other.target.user, String(other.event.user_id))
  check('@ 他人：取目标自己的 UID', other.uid === '100000002', other.uid)
  check('@ 他人：发送者的命令参数 UID 不串进来', other.event.uid === '', String(other.event.uid))
  check('@ 他人：msg / group_id 沿用原事件', other.event.msg === '#更新抽卡记录' && other.event.group_id === '90001', JSON.stringify({ msg: other.event.msg, gid: other.event.group_id }))
  check('@ 他人：回执仍走原会话方法', typeof other.event.reply === 'function' && other.event.reply === atEvent.reply, typeof other.event.reply)
  check('原事件没被改动（发送者身份不变）', atEvent.user_id === '40002' && atEvent.uid === undefined, String(atEvent.user_id))

  const stranger = await rebindTargetEvent({ user_id: '40003', at: '49999', msg: '*更新星铁抽卡记录' }, 'sr')
  check('@ 陌生人：uid 为空（调用方据此回「对方没绑定」）', stranger.uid === '' && stranger.isSelf === false, JSON.stringify({ uid: stranger.uid, isSelf: stranger.isSelf }))
}

console.log('=== 接线：两个「更新抽卡记录」都按目标账号读写 ===')
{
  for (const [file, game] of [['apps/gsGachaLog.js', 'gs'], ['apps/srGachaLog.js', 'sr']]) {
    const src = fs.readFileSync(mod(file), 'utf8')
    check(`${file} 走 rebindTargetEvent('${game}')`, src.includes(`rebindTargetEvent(e, '${game}')`), '')
    check(`${file} @ 时用目标 UID（不回退发送者的 e.uid）`, /isSelf[\s\S]{0,40}uid/.test(src), '')
    check(`${file} 上锁按目标 QQ`, src.includes('e.user_id}`') && src.includes('const lockKey'), '')
  }
}

console.log('=== 更新抽卡命令：主 UID、凭据和异常回执 ===')
{
  const { gsGachaLog } = await importMod('apps/gsGachaLog.js')
  const { srGachaLog } = await importMod('apps/srGachaLog.js')
  const { default: GachaStore } = await importMod('model/mys/gachaStore.js')
  const { StarRailGachaService } = await importMod('model/srGacha.js')
  const { user } = await resolveTarget({ user_id: '40001' })
  const manual = '100000003'
  const bound = '100000002'
  const replies = []
  const reply = msg => replies.push(String(msg))
  const owner = { user_id: '40001', user, msg: '#更新抽卡记录', reply }
  const other = { user_id: '40002', at: '40001', uid: '100000099', group_id: '90001', msg: '#更新抽卡记录', reply }
  const app = new gsGachaLog()
  const cwd = process.cwd()
  const sandbox = fs.mkdtempSync(tmpFile('gacha-target-'))
  const skDir = path.join(sandbox, 'plugins/Axiu-Plugin/data/stoken')
  fs.mkdirSync(skDir, { recursive: true })
  process.env.AXIU_STOKEN_DIR = skDir
  const saveSk = entries => fs.writeFileSync(path.join(skDir, '40001.yaml'), JSON.stringify(entries))
  const rawLog = GachaStore.prototype.logUrl
  const rawSync = StarRailGachaService.prototype.updateByCookie
  try {
    // 客户端从框架工作目录读取 SK。只替换最终存储操作，真实构造请求并让两条命令走异常回执。
    process.chdir(sandbox)
    GachaStore.prototype.logUrl = async function () {
      throw new Error(`EBUSY data/gachaJson/${this.userId}/${this.uid}/301.json`)
    }
    StarRailGachaService.prototype.updateByCookie = async ({ qq, uid }) => {
      throw new Error(`EISDIR data/srJson/${qq}/${uid}/11.json`)
    }
    const secondary = { stuid: '90000040', stoken: 'secondary' }
    await user.addRegUid(manual, 'gs')
    saveSk({ [bound]: secondary })
    await app.gachaLog({ ...other })
    check('@ 手动主 UID：没有匹配的登录信息，不借用另一个 UID 的凭据发请求', !requests.length)
    check('@ 无凭据：只提示对方，隐藏 UID', /对方/.test(replies.at(-1)) && !/\d{8,}/.test(replies.at(-1)))
    requests.length = 0
    await app.gachaLog({ ...owner })
    check('本人手动主 UID 也不借用别的账号', !requests.length)

    saveSk({ [bound]: secondary, [manual]: { stuid: '90000041', stoken: 'exact' } })
    await app.gachaLog({ ...other })
    check('手动主 UID 有独立 SK 时仍可取数', requests.at(-1)?.uid === manual && requests.at(-1).cookie.includes('stoken=exact'))
    const safeFailure = text => /对方.*更新失败/.test(text) && !/40001|\d{8,}|EBUSY|EISDIR|data\/|\.json/.test(text)
    check('@ 原神异常回执隐藏目标账号与文件路径', safeFailure(replies.at(-1)))
    replies.length = 0
    await new srGachaLog().srGachaLog({ ...other, msg: '*更新星铁抽卡记录 100000099' })
    check('@ 星铁异常回执隐藏目标账号与文件路径', safeFailure(replies.at(-1)))

    for (const [name, fn] of [
      ['原神', () => app.gachaLog({ ...owner, group_id: '90001' })],
      ['星铁', () => new srGachaLog().srGachaLog({ ...owner, group_id: '90001', msg: '*更新星铁抽卡记录' })]
    ]) {
      replies.length = 0
      await fn()
      const text = replies.at(-1)
      check(name + '本人群内更新失败时也不回显文件路径', /更新失败|更新抽卡记录失败/.test(text) && !/40001|\d{8,}|EBUSY|EISDIR|data\/|\.json/.test(text))
    }

    saveSk({ uid: manual, stuid: '90000041', stoken: 'legacy' })
    await app.gachaLog({ ...other })
    check('旧版单账号 SK 仍按 UID 匹配', requests.at(-1)?.uid === manual && requests.at(-1).cookie.includes('stoken=legacy'))
    user.setMainUid(bound, 'gs', false)
    await user.save()
    saveSk({ '200000001': secondary })
    await app.gachaLog({ ...other })
    check('同账号的另一角色仍可提供 SK', requests.at(-1)?.uid === bound && requests.at(-1).cookie.includes('stoken=secondary'))
    saveSk({ [bound]: { stuid: '90000041', stoken: 'stale' } })
    await app.gachaLog({ ...other })
    check('UID 键下的 SK 归属冲突时只使用已绑定账号的 CK', requests.at(-1)?.uid === bound && requests.at(-1).cookie.includes('cookie_token=z'))
    requests.length = 0
    saveSk({})
    await app.gachaLog({ ...owner })
    check('本人绑定的 UID 仍可使用自己的 CK', requests.at(-1)?.uid === bound && requests.at(-1).cookie.includes('ltuid=90000040'))
  } finally {
    GachaStore.prototype.logUrl = rawLog
    StarRailGachaService.prototype.updateByCookie = rawSync
    process.chdir(cwd)
    fs.rmSync(sandbox, { recursive: true, force: true })
  }
}

finish()
