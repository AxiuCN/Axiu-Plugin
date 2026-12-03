/**
 * 扫码广播互通（2.9.0）
 *
 * 覆盖：
 * - 广播事件形状：伪造的 `message.private.friend`、带 `axiuBroadcast` 标记、stoken 在前 cookie 在后
 * - 回环防护：Axiu 自己发的广播必须放行（返回 false），不重复绑定
 * - 静默：绑定期间 e.reply 被吞掉，绑完成/失败都不给用户回执
 * - 凭据解析：TRSS 的 `*_v2`-only cookie 没有 `ltuid=`，仍要能取到账号
 * - stoken 读取优先级：自有目录永远第一，外部目录只作回退
 *
 * 不联网（fetch 打桩）、不碰真实 data/（stoken 目录指向临时目录）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { checker, importMod, installFrameworkStubs, pluginRoot, tmpDir } from './_helper.mjs'

const { check, finish } = checker()
installFrameworkStubs()

const dataRoot = path.join(tmpDir, 'interop')
fs.rmSync(dataRoot, { recursive: true, force: true })
const ownDir = path.join(dataRoot, 'own')
const extDir = path.join(dataRoot, 'external')
fs.mkdirSync(ownDir, { recursive: true })
fs.mkdirSync(extDir, { recursive: true })
process.env.AXIU_STOKEN_DIR = ownDir
process.env.AXIU_STOKEN_FALLBACK = extDir

/* ==================== 【1】广播事件形状 ==================== */

console.log('【1】广播事件形状')
const { broadcastLogin, isAxiuBroadcast, BROADCAST_FLAG } = await importMod('components/broadcast.js')

const emitted = []
globalThis.Bot.em = (name, data) => { emitted.push({ name, data }) }

const fakeE = {
  self_id: '10000',
  message_id: 'm-1',
  user_id: '10086',
  sender: { user_id: 10086, nickname: '测试' },
  friend: { sendMsg: async () => {} },
  reply: () => { throw new Error('广播不应直接回复') }
}
const STOKEN = 'stoken=v2_abc;stuid=100000001;ltoken=v2_lt;mid=mid001'
const COOKIE = 'account_id_v2=100000001;cookie_token_v2=v2_ct;ltoken_v2=v2_lt;ltuid_v2=100000001;ltuid=100000001'

const n = broadcastLogin(fakeE, { stoken: STOKEN, cookie: COOKIE })
check('返回发出的条数 1', n === 1)
check('事件名是 message.private.friend', emitted.length === 1 && emitted[0].name === 'message.private.friend')
check('广播内容是 stoken 串', emitted[0].data.raw_message === STOKEN)
check('cookie 串不进广播（避免绑定外放）', !emitted.some(x => x.data.raw_message.includes('cookie_token')))
check('带广播标记', emitted.every(x => x.data[BROADCAST_FLAG] === true))
check('伪造为私聊好友消息', emitted.every(x => x.data.message_type === 'private' && x.data.sub_type === 'friend' && x.data.post_type === 'message'))
check('文本段与 raw_message 一致', emitted.every(x => x.data.message[0]?.type === 'text' && x.data.message[0].text === x.data.raw_message))
check('沿用原事件的 user_id / self_id', emitted.every(x => x.data.user_id === '10086' && x.data.self_id === '10000'))
check('isAxiuBroadcast 认标记', isAxiuBroadcast(emitted[0].data) === true && isAxiuBroadcast({}) === false)

emitted.length = 0
check('空数据不发事件', broadcastLogin(fakeE, {}) === 0 && emitted.length === 0)
check('只给 cookie 时不出广播', broadcastLogin(fakeE, { cookie: COOKIE }) === 0 && emitted.length === 0)

const savedBot = globalThis.Bot
globalThis.Bot = {}
check('Bot.em 缺失时返回 0 且不抛错', broadcastLogin(fakeE, { stoken: STOKEN }) === 0)
globalThis.Bot = savedBot
emitted.length = 0

/* ==================== 【2】回环防护与静默 ==================== */

console.log('【2】回环防护与静默')
const { BindInteropApp } = await importMod('apps/bindInterop.js')
const app = new BindInteropApp()

const mkE = (over = {}) => ({
  isPrivate: true,
  user_id: '10086',
  msg: STOKEN,
  raw_message: STOKEN,
  reply: () => { throw new Error('互操作绑定不应回复') },
  ...over
})

let bindCalls = 0
const okBind = async () => { bindCalls++; return true }

check('自己的广播放行（返回 false）', (await app._bind(mkE({ [BROADCAST_FLAG]: true }), 'stoken', okBind)) === false && bindCalls === 0)
check('群聊不接凭据（返回 false）', (await app._bind(mkE({ isPrivate: false }), 'stoken', okBind)) === false && bindCalls === 0)

const privE = mkE()
const ret = await app._bind(privE, 'stoken', okBind)
check('私聊广播由 Axiu 接管（返回 true 阻止重复绑定）', ret === true && bindCalls === 1)
check('绑定后 e.reply 已还原', typeof privE.reply === 'function' && privE.reply.toString().includes('互操作绑定不应回复'))

let replySeen = null
await app._bind(mkE(), 'stoken', async (e) => { replySeen = e.reply('x'); return true })
check('绑定期间 e.reply 被吞成 undefined', replySeen === undefined)

let threw = false
const retOnErr = await app._bind(mkE(), 'stoken', async () => { throw new Error('boom') })
check('绑定抛错不冒泡、仍返回 true', retOnErr === true)

/* ==================== 【3】凭据解析 ==================== */

console.log('【3】凭据解析（*_v2 字段优先）')
const { parseCredential } = await importMod('model/mys/qrInterop.js')

const c1 = parseCredential('ltoken_v2=v2_lt;ltuid_v2=123456789;cookie_token_v2=v2_ct;account_id_v2=123456789')
check('TRSS 的 v2-only cookie 仍取到 stuid', c1.kind === 'cookie' && c1.stuid === '123456789')
check('v2-only cookie 取到 token', c1.ltoken === 'v2_lt' && c1.cookieToken === 'v2_ct')

const c2 = parseCredential(STOKEN)
check('stoken 串识别为 stoken', c2.kind === 'stoken' && c2.stoken === 'v2_abc' && c2.stuid === '100000001' && c2.mid === 'mid001')

const c3 = parseCredential('ltuid=100000002;cookie_token=ct2')
check('旧式 cookie 兼容', c3.kind === 'cookie' && c3.stuid === '100000002' && c3.cookieToken === 'ct2')

const c4 = parseCredential('今天天气不错')
check('无关文本不是凭据', c4.kind === null && c4.stuid === '')

const c5 = parseCredential('cookie_token=ct3')
check('缺账号的 cookie 不认', c5.kind === null)

/* ==================== 【4】stoken 读取优先级 ==================== */

console.log('【4】stoken 读取优先级（自有 > 外部）')
const store = (await importMod('model/stokenStore.js')).default

const writeYaml = (dir, qq, body) => fs.writeFileSync(path.join(dir, `${qq}.yaml`), body, 'utf8')
writeYaml(ownDir, '111', '100000001:\n  uid: "100000001"\n  stoken: v2_own\n')
writeYaml(extDir, '111', '100000002:\n  uid: "100000002"\n  stoken: v2_ext\n')
writeYaml(extDir, '222', '100000003:\n  uid: "100000003"\n  stoken: v2_ext\n')

const hit1 = await store.getUserStokenWithSource('111')
check('自有目录优先命中', hit1?.source === 'axiu' && hit1.data['100000001']?.stoken === 'v2_own')
check('自有命中时不混入外部账号', !hit1.data['100000002'])

const hit2 = await store.getUserStokenWithSource('222')
check('自有缺失时回退外部', hit2?.source === 'external' && hit2.data['100000003']?.stoken === 'v2_ext')

const hit3 = await store.getUserStokenWithSource('333')
check('两处都没有时返回 null', hit3 === null)
check('getUserStoken 未命中给空对象', Object.keys(await store.getUserStoken('333')).length === 0)

delete process.env.AXIU_STOKEN_FALLBACK
const hit4 = await store.getUserStokenWithSource('222')
check('测试重定向下不回退（防读到机器上真实数据）', hit4 === null)

/* ==================== 【5】入口优先级 ==================== */

console.log('【5】stoken 体系入口优先级（必须压过 xhh -666 / TRSS 10 / xiaoyao 50）')
const qrSrc = fs.readFileSync(path.join(pluginRoot, 'apps/qrLogin.js'), 'utf8')
const accSrc = fs.readFileSync(path.join(pluginRoot, 'apps/account.js'), 'utf8')
const interopSrc = fs.readFileSync(path.join(pluginRoot, 'apps/bindInterop.js'), 'utf8')
const numOf = (src) => Number(src.match(/priority:\s*(-?\d+)/)?.[1])

const qrP = numOf(qrSrc)
const accP = numOf(accSrc)
const interopP = numOf(interopSrc)
check('扫码入口 priority = -10000', qrP === -10000)
check('账号入口 priority = -10000', accP === -10000)
check('两者都压过 xhh(-666) / TRSS(10) / xiaoyao(50)', qrP < -666 && accP < -666 && qrP < 10 && accP < 50)
check('监听端留在 xiaoyao(50) 之后（xiaoyao 先绑）', interopP > 50 && interopP === 400)

process.env.AXIU_STOKEN_FALLBACK = extDir
const external = await store.getExternalStokens()
check('外部目录也能整批读（CK 刷新按 stuid 找 sk 用）', external.length >= 2, String(external.length))
delete process.env.AXIU_STOKEN_FALLBACK

finish()
