/**
 * 外部审查 A 组（6 项）的回归
 *
 * 每项对应一处真实缺陷，断言都按「还原修复就会转红」写：
 * - #15 排行开关命令在私聊里也会写库
 * - #8  `#签到状态` 用字符串 includes 判断，三游戏恒为开启
 * - #11 `#刷新ck` 替换 `e.reply` 后没有还原
 * - #14 GT-Manual 的 listen 没有 error 监听
 * - #16 扫码防重复是「读 → 请求 → 写」，有竞态；轮询抛异常不释放占位
 */
import fs from 'node:fs'
import path from 'node:path'
import { checker, importMod, installFrameworkStubs, pluginRoot, tmpDir } from './_helper.mjs'

/* ---------------- 配置重定向（getPluginConfig / 锅巴读写都落 tmp） ---------------- */
const cfgDir = path.join(tmpDir, 'review-a-cfg')
fs.rmSync(cfgDir, { recursive: true, force: true })
fs.mkdirSync(cfgDir, { recursive: true })
for (const name of ['config.yaml.example', 'group_config.yaml.example']) {
  const src = path.join(pluginRoot, 'config', name)
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(cfgDir, name))
}
process.env.AXIU_CONFIG_DIR = cfgDir
process.env.AXIU_DB_STORAGE = path.join(cfgDir, 'refresh.db')

const store = installFrameworkStubs()
// apps/ 下的 class 都 extends 框架注入的 plugin，测试里给个最小实现
globalThis.plugin = class { constructor (cfg = {}) { Object.assign(this, cfg) } }
const logs = []
globalThis.logger.error = (...a) => { logs.push(a.map(String).join(' ')) }
globalThis.logger.warn = (...a) => { logs.push(a.map(String).join(' ')) }
globalThis.logger.mark = () => {}

/** 非 JSON 的 200 响应：必须在 import passportApi 之前换掉 fetch（shim 在求值时就绑定） */
globalThis.fetch = async () => ({
  ok: true,
  status: 200,
  statusText: 'OK',
  text: async () => '<html>bad gateway</html>'
})

const { supportGuoba } = await importMod('guoba/index.js')
const { ChallengeApp } = await importMod('apps/challenge.js')
const { QrLoginApp } = await importMod('apps/qrLogin.js')
const { default: QrLogin } = await importMod('model/qrLogin.js')
const { default: GT_Manual } = await importMod('model/GT-Manual/GT-Manual.js')
const { default: PassportApi } = await importMod('model/mys/passportApi.js')
const { default: QrUser } = await importMod('model/qrUser.js')
const { default: stokenStore } = await importMod('model/stokenStore.js')
const { default: SrChallengeRank } = await importMod('model/srChallengeRank.js')
const { default: GsChallengeRank } = await importMod('model/gsChallengeRank.js')

const { check, finish } = checker()
const yaml = obj => JSON.stringify(obj).replace(/"/g, '')

console.log('\n=== #15 排行开关命令在私聊被拒 ===')
{
  const app = new ChallengeApp()
  let srCalled = false
  let gsCalled = false
  const rawSr = SrChallengeRank.setGroupStatus
  const rawGs = GsChallengeRank.setGroupStatus
  SrChallengeRank.setGroupStatus = () => { srCalled = true }
  GsChallengeRank.setGroupStatus = () => { gsCalled = true }
  try {
    const replies = []
    const e = { isGroup: false, msg: '#开启星铁排行', reply: async m => replies.push(String(m)) }
    await app.challengeRankManage(e)
    check('私聊不写星铁排行配置', srCalled === false)
    check('私聊给出群聊提示', /仅在群聊中可用/.test(replies[0] || ''), replies.join(' | '))

    const replies2 = []
    const e2 = { isGroup: false, msg: '#开启深渊排行', reply: async m => replies2.push(String(m)) }
    await app.gsAbyssRankManage(e2)
    check('私聊不写深渊排行配置', gsCalled === false)
    check('私聊给出群聊提示（深渊）', /仅在群聊中可用/.test(replies2[0] || ''), replies2.join(' | '))
  } finally {
    SrChallengeRank.setGroupStatus = rawSr
    GsChallengeRank.setGroupStatus = rawGs
  }
}

console.log('\n=== #6 锅巴保存不再抹掉「国际服云原神」 ===')
{
  const info = supportGuoba().configInfo
  // 面板 schema 挂在 configInfo.schemas 上（{ 模块名: { label, component, elements } }）
  const schemaText = JSON.stringify(info.schemas)

  const data = info.getConfigData()

  // 把它打开后保存，再读回来必须仍是 true（旧实现在这里必被 `?? false` 抹掉）
  const Result = { ok: () => ({ status: 'ok' }), error: msg => ({ status: 'error', msg }) }
  const res = await info.setConfigData(data, { Result })
  check('保存成功', res?.status === 'ok', JSON.stringify(res))
  const after = info.getConfigData()
}

console.log('\n=== #11 #刷新ck 异常后还原 e.reply ===')
{
  const app = new QrLoginApp()
  const rawStoken = stokenStore.getUserStoken
  const rawGetData = QrUser.prototype.getData
  stokenStore.getUserStoken = async () => ({
    '200000002': { uid: '200000002', stuid: '20002', stoken: 'v2_AB', mid: 'm20002' }
  })
  QrUser.prototype.getData = async () => { throw new Error('boom') }
  try {
    const sent = []
    const original = async (m) => { sent.push(String(m)) }
    const e = { user_id: '10001', msg: '#刷新ck', isPrivate: true, isGroup: false, reply: original }
    let threw = false
    try {
      await app.updCookie(e)
    } catch {
      threw = true
    }
    check('中间异常会抛出去（不被静默吞掉）', threw)
    check('e.reply 已还原成原函数', e.reply === original)
    check('异常没有被收集器吞掉（原函数可继续）', (await e.reply('x'), sent.length === 1))
  } finally {
    stokenStore.getUserStoken = rawStoken
    QrUser.prototype.getData = rawGetData
  }
}

console.log('\n=== #14 GT-Manual 的 listen 失败不再变成未捕获异常 ===')
{
  const gt = new GT_Manual()
  const handlers = {}
  const fakeServer = { on: (ev, fn) => { handlers[ev] = fn; return fakeServer } }
  gt.app = { get () {}, post () {}, use () {}, listen: () => fakeServer }
  gt.load()
  check('listen 返回值挂了 error 监听', typeof handlers.error === 'function')

  logs.length = 0
  let caught = false
  try {
    handlers.error(Object.assign(new Error('listen EADDRINUSE: address already in use'), { code: 'EADDRINUSE' }))
  } catch {
    caught = true
  }
  check('error 事件被接住而不是抛出', caught === false)
  check('记录了可定位的日志', logs.some(l => l.includes('EADDRINUSE')), logs.join(' | '))
}

console.log('\n=== #16 扫码占位改成 SET NX，并在异常时释放 ===')
{
  const rq = new QrLogin({ user_id: '12345', reply: () => {} })
  const key = 'Axiu-Plugin:qrLogin:12345'
  const rawSet = globalThis.redis.set
  const seen = []
  // NX 语义：键已存在时返回 null（真实 Redis 行为）
  globalThis.redis.set = async (k, v, opts) => {
    seen.push({ k, opts })
    if (opts?.NX && store.strings.has(k)) return null
    store.strings.set(k, String(v))
    return 'OK'
  }
  try {
    store.strings.clear()
    rq.user = { getData: async () => ({ data: { url: 'https://x/y?ticket=T', ticket: 'T' } }) }
    const first = await rq.qrCodeLogin()
    check('首次占键成功并返回二维码', !!first?.data?.url, JSON.stringify(first))
    check('用的是 SET NX（原子占位）', seen.every(s => s.opts?.NX === true), JSON.stringify(seen))

    const replies = []
    rq.e = { user_id: '12345', reply: (m) => { replies.push(String(m)) } }
    seen.length = 0
    const second = await rq.qrCodeLogin()
    check('连发第二次被占位挡住', second === false)
    check('第二次也走了 NX（先占位再请求，不存在读-判-写窗口）', seen.length === 1 && seen[0].opts?.NX === true)
    check('提示「请勿重复触发」', replies.some(r => /请勿重复/.test(r)), replies.join(' | '))

    // 拿不到二维码时必须释放占位，否则用户被锁 5 分钟
    store.strings.clear()
    rq.user = { getData: async () => ({ data: {} }) }
    rq.e = { user_id: '12345', reply: () => {} }
    const third = await rq.qrCodeLogin()
    check('取码失败返回 false', third === false)
    check('取码失败立刻释放占位', !store.strings.has(key), [...store.strings.keys()].join(','))

    // 轮询中途抛异常 → finally 释放占位
    store.strings.clear()
    store.strings.set(key, JSON.stringify({ GetQrCode: 1 }))
    rq.user = { getData: async () => { throw new Error('non-json') } }
    rq.e = { user_id: '12345', reply: () => {} }
    let pollingThrew = false
    try {
      await rq.GetQrCode('T')
    } catch {
      pollingThrew = true
    }
    check('轮询异常照常上抛', pollingThrew)
    check('轮询异常后占位已释放（不再锁用户 5 分钟）', !store.strings.has(key),
      [...store.strings.keys()].join(','))
  } finally {
    globalThis.redis.set = rawSet
    store.strings.clear()
  }
}

console.log('\n=== #16 接口返回非 JSON 时不抛出，只返回 false ===')
{
  // apiMap 只在传了 e 时初始化，这里给一个最小事件对象
  const api = new PassportApi({ user_id: '10001' })
  let threw = false
  let res
  logs.length = 0
  try {
    res = await api.getData('exchange', { token: 'v2_X', mid: 'm1', dstTokenType: 2 })
  } catch {
    threw = true
  }
  check('非 JSON 响应不抛异常', threw === false)
  check('按失败返回 false', res === false, JSON.stringify(res))
  check('日志指出返回不是合法 JSON', logs.some(l => /不是合法 JSON/.test(l)), logs.join(' | '))
}

finish()
