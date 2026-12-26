/** 账号列表去重不能抹掉归属冲突，换票要从同一条记录取齐凭据。 */
import fs from 'node:fs'
import path from 'node:path'
import { checker, importMod, installFrameworkStubs, tmpFile } from './_helper.mjs'

installFrameworkStubs()
process.env.AXIU_DB_STORAGE = ':memory:'
process.env.AXIU_STOKEN_DIR = tmpFile('sk-view-identity')
fs.mkdirSync(process.env.AXIU_STOKEN_DIR, { recursive: true })
const { check, finish } = checker()
const { default: NoteUser } = await importMod('model/mys/NoteUser.js')
const { default: MysUser } = await importMod('model/mys/MysUser.js')
const { listSkAccounts, resolveRow, resolveCurrentRow } = await importMod('model/mys/accountView.js')

const qq = '73601'
const uid = '123456789'
const first = { uid, stuid: '91400001', stoken: 'v2_first' }
const second = { uid, stuid: '91400002', stoken: 'v2_second', game: 'gs' }
const save = (...entries) => fs.writeFileSync(path.join(process.env.AXIU_STOKEN_DIR, qq + '.yaml'),
  JSON.stringify(Object.fromEntries(entries.map((entry, i) => ['role' + i, entry]))))
const user = await NoteUser.create(qq)
const row = async (game = 'gs') => (await resolveRow(user, 1, game))?.row

save(first)
check('缺游戏和区服只能推断列表分区', (await row())?.ambiguous)
save({ ...first, region: 'prod_gf_cn' })
check('共享 prod 区服不能确认星铁账号', (await row('sr'))?.ambiguous)
save({ ...first, region: 'cn_gf01' })
check('无冲突的原神区服旧记录仍可用', (await row())?.ambiguous === false)
save({ ...first, region: 'cn_gf01' }, { ...first, game: 'wd' })
check('同一账号有其他游戏同号角色时区服不足以确认', (await row())?.ambiguous)
for (const reverse of [false, true]) {
  const entries = [{ ...first, game: 'gs' }, second]
  save(...(reverse ? entries.reverse() : entries))
  check('同游戏同 UID 的不同账号去重后仍有冲突，逆序=' + reverse, (await row())?.ambiguous)
  const duplicates = [first, { ...first, game: 'gs' }]
  save(...(reverse ? duplicates.reverse() : duplicates))
  check('同一账号的明确游戏记录能确认重复旧票，逆序=' + reverse, (await row())?.ambiguous === false)
  save(...(reverse ? [second, first, first] : [first, first, second]))
  check('重复旧票不影响不同账号冲突的判断，逆序=' + reverse, (await row())?.ambiguous)
}
save({ ...first, game: 'sr' }, second)
check('不同游戏明确标记时同号可区分', (await row())?.ambiguous === false && (await row('sr'))?.ambiguous === false)

save({ ...first, region: 'cn_qd01' })
const owner = new MysUser(first.stuid, { cache: false })
owner.uids = { gs: ['123456788'] }
user.mysUsers[first.stuid] = owner
check('已知 CK 账号的角色列表不包含旧票角色', (await resolveRow(user, 2, 'gs'))?.row.ambiguous)
owner.uids = { wd: [uid] }
check('旧票与其他游戏 CK 同号', (await row())?.ambiguous)
delete user.mysUsers[first.stuid]
user.addRegUid(uid, 'gs', false)
check('原神手动登记不能证明旧票的游戏', (await resolveCurrentRow(user, 'gs'))?.row.ambiguous)
save(second)
check('明确游戏的 SK 不受手动登记影响', (await resolveCurrentRow(user, 'gs'))?.row.ambiguous === false)
for (const { stuid } of [first, second]) {
  const mys = new MysUser(stuid, { cache: false })
  mys.uids = { gs: [uid] }
  user.mysUsers[stuid] = mys
  check('明确 CK 优先，多份同号 CK 拒绝，账号=' + stuid, (await row())?.ambiguous === (stuid === second.stuid))
}

const valid = { ...first, game: 'sr', mid: 'm1', ltoken: 'l1' }
const partial = { ...first, uid: '123456788', game: 'gs', stoken: 'v2_partial', ltoken: 'l2', mid: ' ' }
for (const reverse of [false, true]) {
  const entries = [partial, valid]
  save(...(reverse ? entries.reverse() : entries), second)
  const [a, b] = await listSkAccounts(qq)
  check('取同一条完整记录的票和 mid，逆序=' + reverse,
    a.canExchange && a.stoken === valid.stoken && a.mid === valid.mid && a.ltoken === valid.ltoken && a.uids.length === 2)
  check('不同账号不共享 mid，逆序=' + reverse, !b.canExchange && b.stoken === second.stoken)
}
save(partial, { ...valid, stoken: '' })
check('不能把空白 mid 和另一条无票记录拼成完整凭据', !(await listSkAccounts(qq))[0].canExchange)
finish()
