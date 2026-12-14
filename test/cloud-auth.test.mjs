/**
 * 云原神授权（model/cloudAuth.js + model/cloudStore.js + apps/cloudQr.js）
 *
 * 会话 cookie 的组装优先级、webVerifyForGame 逐份试、落盘往返，以及指令与 runner 的接线。
 * 不联网：fetch 打桩；落盘目录经 AXIU_CLOUD_DIR 重定向。
 */
import fs from 'node:fs'
import path from 'node:path'
import { checker, importMod, installFrameworkStubs, mod, tmpFile } from './_helper.mjs'

const { check, finish } = checker()
installFrameworkStubs()

const dir = tmpFile('cloud-auth/store')
process.env.AXIU_CLOUD_DIR = path.dirname(dir) + '/'
try { fs.rmSync(process.env.AXIU_CLOUD_DIR, { recursive: true, force: true }) } catch {}

let routes = {}
const calls = []
globalThis.fetch = async (url, options = {}) => {
  const u = String(url)
  calls.push({ url: u, options })
  const hit = Object.keys(routes).find(key => u.includes(key))
  const body = hit ? routes[hit] : { retcode: -404, message: 'no stub' }
  const payload = typeof body === 'function' ? body(u, options) : body
  const setCookie = payload?.__setCookie || []
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify(payload),
    headers: { getSetCookie: () => setCookie }
  }
}

const {
  cookieFromSetCookie,
  cookieFromTokens,
  cookieCandidates,
  mergeCookies,
  createCloudQr,
  queryCloudQr,
  verifyCloudCookie,
  probeCloudCandidates,
  cloudDeviceId
} = await importMod('model/cloudAuth.js')
const { saveCloudCookie, getCloudCookie, getAllCloudAuth, removeCloudCookie } = await importMod('model/cloudStore.js')

console.log('=== Set-Cookie 组装 ===')
{
  const ck = cookieFromSetCookie(['ltoken_v2=v2_a; Path=/; Domain=.mihoyo.com', 'account_id_v2=123; Path=/', ''])
  check('只取 name=value', ck === 'ltoken_v2=v2_a; account_id_v2=123', ck)
  check('空输入返回空串', cookieFromSetCookie([]) === '')
  const dedup = cookieFromSetCookie(['ltoken_v2=old; Path=/', 'ltoken_v2=new; Path=/', 'ltoken=; Path=/', 'aliyungf_tc=x'])
  check('同名去重（后者覆盖）', dedup.includes('ltoken_v2=new') && !dedup.includes('old'), dedup)
  check('空值被丢掉', !dedup.includes('ltoken='), dedup)
}

console.log('=== tokens 组装 ===')
{
  const ck = cookieFromTokens([
    { name: 'stoken_v2', token: 'v2_stoken' },
    { name: 'ltoken_v2', token: 'v2_ltoken' },
    { name: 'cookie_token_v2', token: 'v2_ck' },
    { name: 'unknown_field', token: 'x' }
  ])
  check('只认白名单字段', !ck.includes('stoken'), ck)
  check('输出带 ltoken_v2 与 cookie_token_v2', ck.includes('ltoken_v2=v2_ltoken') && ck.includes('cookie_token_v2=v2_ck'), ck)
  check('空数组返回空串', cookieFromTokens([]) === '')
}

console.log('=== mergeCookies：同名去重、后者覆盖、丢空值 ===')
{
  const merged = mergeCookies('a=1; b=2', 'b=3; c=', 'a=4')
  check('同名只留一份', merged === 'a=4; b=3', merged)
  check('空值被丢掉', !merged.includes('c='), merged)
  check('空输入返回空串', mergeCookies('', null, undefined) === '')
}

console.log('=== 候选顺序与去重 ===')
{
  const list = cookieCandidates({
    setCookies: ['ltoken_v2=v2_a; Path=/'],
    tokens: [{ name: 'account_id_v2', token: '99' }]
  })
  check('三份候选（set / tokens / 拼接）', list.length === 3, JSON.stringify(list))
  check('拼接份包含两边的字段', list[2].includes('ltoken_v2=v2_a') && list[2].includes('account_id_v2=99'), list[2])
  const names = list[2].split(';').map(p => p.split('=')[0].trim())
  check('拼接份没有同名重复', new Set(names).size === names.length, list[2])
  const dup = cookieCandidates({ setCookies: ['a=1'], tokens: [{ name: 'a', token: '1' }] })
  check('相同内容去重', dup.length === 1, JSON.stringify(dup))
  check('都没有时为空', cookieCandidates({}).length === 0)
}

console.log('=== 建码请求 ===')
{
  calls.length = 0
  routes = { createQRLogin: { retcode: 0, data: { url: 'https://user.mihoyo.com/x?tk=abc', ticket: 'TK-1' } } }
  const r = await createCloudQr({ deviceId: 'DEV-1' })
  const call = calls[0]
  check('返回 url 与 ticket', r.ok && r.ticket === 'TK-1', JSON.stringify(r))
  check('带云原神 app_id', call?.options?.headers?.['x-rpc-app_id'] === 'c76ync6mutq8', String(call?.options?.headers?.['x-rpc-app_id']))
  check('带 client_type=24', call?.options?.headers?.['x-rpc-client_type'] === '24')
  check('body 是空对象', call?.options?.body === '{}', String(call?.options?.body))
}

console.log('=== 轮询请求 ===')
{
  calls.length = 0
  routes = { queryQRLoginStatus: { retcode: 0, data: { status: 'Confirmed', user_info: { aid: '335986593', mid: 'M' }, tokens: [{ name: 'ltoken_v2', token: 'v2_l' }] }, __setCookie: ['ltoken_v2=v2_l; Path=/'] } }
  const r = await queryCloudQr({ ticket: 'TK-1', deviceId: 'DEV-1' })
  check('返回 status 与 tokens', r.status === 'Confirmed' && r.tokens.length === 1, JSON.stringify(r))
  check('透出 user_info（账号归属）', r.userInfo?.aid === '335986593', JSON.stringify(r.userInfo))
  check('body 带 ticket', String(calls[0]?.options?.body).includes('TK-1'), String(calls[0]?.options?.body))
  check('带上 Set-Cookie', r.setCookie.length === 1, JSON.stringify(r.setCookie))
}

console.log('=== 会话校验 ===')
{
  calls.length = 0
  routes = { webVerifyForGame: { retcode: 0, data: { user_info: { aid: '335986593' } }, __setCookie: ['ltoken_v2=fresh; Path=/', 'ltoken_v2=fresh; Path=/', 'aliyungf_tc=t2; Path=/'] } }
  const okRes = await verifyCloudCookie({ cookie: 'ltoken_v2=old; aliyungf_tc=t1', deviceId: 'DEV-1' })
  check('retcode 0 判通过', okRes.ok, JSON.stringify(okRes))
  check('透出校验响应里的 user_info', okRes.userInfo?.aid === '335986593', JSON.stringify(okRes.userInfo))
  check('合并下发的 set-cookie', okRes.cookie.includes('ltoken_v2=fresh'), okRes.cookie)
  const mergedNames = okRes.cookie.split(';').map(p => p.split('=')[0].trim())
  check('合并后没有同名重复（服务端重复下发）', new Set(mergedNames).size === mergedNames.length, okRes.cookie)
  check('同名取最后的值', okRes.cookie.includes('aliyungf_tc=t2') && !okRes.cookie.includes('aliyungf_tc=t1'), okRes.cookie)
  check('请求头带 cookie 与 game_biz', String(calls[0]?.options?.headers?.cookie).includes('ltoken_v2=old') && calls[0]?.options?.headers?.['x-rpc-game_biz'] === 'hk4e_cn', JSON.stringify(calls[0]?.options?.headers || {}))

  routes = { webVerifyForGame: { retcode: -100, message: '登录状态失效' } }
  const bad = await verifyCloudCookie({ cookie: 'ltoken_v2=old', deviceId: 'DEV-1' })
  check('-100 判未通过并透出 message', !bad.ok && bad.message.includes('登录状态失效'), JSON.stringify(bad))
}

console.log('=== 候选逐份试 ===')
{
  calls.length = 0
  let hits = 0
  routes = {
    webVerifyForGame: () => {
      hits++
      return hits === 1 ? { retcode: -100, message: '登录状态失效' } : { retcode: 0, data: {} }
    }
  }
  const r = await probeCloudCandidates({ candidates: ['a=1', 'b=2'], deviceId: 'DEV-1' })
  check('第一份失败、第二份通过', r.ok && r.tried === 2, JSON.stringify(r))
  check('返回通过的那一份', r.cookie.includes('b=2'), r.cookie)

  calls.length = 0
  hits = 0
  routes = { webVerifyForGame: { retcode: -100, message: '登录状态失效' } }
  const none = await probeCloudCandidates({ candidates: ['a=1', 'b=2'], deviceId: 'DEV-1' })
  check('全部失败时 ok=false', !none.ok && none.tried === 2, JSON.stringify(none))
}

console.log('=== 落盘 ===')
{
  check('初始为空', getCloudCookie('10001', '335986593') === '')
  check('保存成功', saveCloudCookie('10001', '335986593', 'ltoken_v2=x') === true)
  check('读回一致', getCloudCookie('10001', '335986593') === 'ltoken_v2=x')
  check('按账号隔离', getCloudCookie('10001', '999999999') === '')
  check('按 QQ 隔离', getCloudCookie('10002', '335986593') === '')
  check('带 updatedAt', !!getAllCloudAuth('10001')['335986593'].updatedAt)
  check('删除后为空', removeCloudCookie('10001', '335986593') === true && getCloudCookie('10001', '335986593') === '')
  check('缺参数不写', saveCloudCookie('10001', '', 'x') === false)
  saveCloudCookie('10003', '1', 'a=1; b=2; a=3; c=; d=')
  const cleaned = getCloudCookie('10003', '1')
  check('落盘前清洗：同名取后者、丢空值', cleaned === 'a=3; b=2', cleaned)
}

console.log('=== 落盘权限：目录 0700 / 文件 0600 ===')
{
  const old = process.env.AXIU_CLOUD_DIR
  const permDir = path.dirname(tmpFile('cloud-perm/store.yaml'))
  try { fs.rmSync(permDir, { recursive: true, force: true }) } catch {}
  process.env.AXIU_CLOUD_DIR = permDir + '/'
  saveCloudCookie('80001', '335986593', 'ltoken_v2=x')
  // 静态兜底：Windows 上看不到 POSIX 权限位，改坏了也得有人拦
  const storeSrc = fs.readFileSync(mod('model/cloudStore.js'), 'utf8')
  check('建目录显式 0700', storeSrc.includes('mkdirSync(dir, { recursive: true, mode: 0o700 })'), '')
  // cookie 与信封各有保存/删除两处写盘，四处都必须显式 0600
  check('四处写文件都显式 0600', (storeSrc.match(/mode: 0o600/g) || []).length === 4, '')
  if (process.platform === 'win32') {
    check('Windows 不校验 POSIX 权限位（跳过）', true, '')
  } else {
    const dirMode = fs.statSync(permDir).mode & 0o777
    const fileMode = fs.statSync(path.join(permDir, '80001.yaml')).mode & 0o777
    check('目录 0700（仅本人可读）', dirMode === 0o700, dirMode.toString(8))
    check('文件 0600（仅本人可读写）', fileMode === 0o600, fileMode.toString(8))
  }
  process.env.AXIU_CLOUD_DIR = old
}

console.log('=== 设备号稳定 ===')
{
  check('同账号两次一致', cloudDeviceId('123') === cloudDeviceId('123'))
  check('不同账号不同', cloudDeviceId('123') !== cloudDeviceId('456'))
  check('UUID 形态', /^[0-9a-f]{8}-[0-9a-f]{4}-3[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(cloudDeviceId('123')), cloudDeviceId('123'))
}

console.log('=== 授权链与签到链的设备号刻意不同 ===')
{
  const { signinDeviceId } = await importMod('model/signin/cloudGame.js')
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-3[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
  const auth = cloudDeviceId('10000003')
  check('授权链按 QQ 派生且是 UUID', uuid.test(auth) && auth === cloudDeviceId('10000003'), auth)
  // 授权发生在扫码之前，那时还拿不到 stuid，只能用 QQ；两边设备号不同已被实测证明不影响签到。
  // 谁要「统一」这两处，先去掉这条断言并在真机上确认没有回归——它会连同 docs/模块-签到.md 一起提醒。
  check('同一入参两链也不同（前缀 -web- 与 - 不同，别顺手统一）',
    uuid.test(signinDeviceId('10000003')) && auth !== signinDeviceId('10000003'),
    auth + ' / ' + signinDeviceId('10000003'))
}

console.log('=== 接线 ===')
{
  const app = fs.readFileSync(mod('apps/cloudQr.js'), 'utf8')
  check('指令正则覆盖云游戏通用写法', app.includes('云(?:游戏|原神|星铁|崩铁|绝区零)') && app.includes('登(?:录|陆|入)'), '')
  check('优先级 -10000', /priority: -10000/.test(app), '')
  check('扫码后保存会话', app.includes('saveCloudCookie') && app.includes('probeCloudCandidates'), '')
  check('账号 ID 取自 user_info', app.includes('confirmed.userInfo || probed.userInfo'), '')
  check('cookie 正则可用于回退解析', app.includes('(?:account_id_v2|ltuid_v2|account_id|ltuid)'), '')
  check('未开启云游戏签到时给出提示', app.includes('云游戏签到还没开启'), '')

  const runner = fs.readFileSync(mod('modules/signin/runner.js'), 'utf8')
  check('签到读已授权会话（兜底）', runner.includes('getCloudCookie(result.qq, stuid)'), '')
  check('签到优先自动凭据', runner.includes('stokenStore.getUserStoken(result.qq)') && runner.includes('auto,'), '')
  check('签到复用并保存信封（按游戏分开）', runner.includes('getCloudToken(result.qq, stuid, key)') && runner.includes('saveCloudToken(result.qq, stuid, key'), '')
  check('未授权 = 未参与（不是失败）', runner.includes("status: 'skipped', reason: 'no-token'"), '')
  check('过期只记失败状态，行动提示交给报告', runner.includes("message: gameName + '授权已过期'") && !runner.includes('请重发 #云游戏扫码登陆'), '')
  const report = fs.readFileSync(mod('modules/signin/report.js'), 'utf8')
  const { CLOUD_TIP } = await importMod('modules/signin/report.js')
  check('报告末尾带云游戏提示（文案取 CLOUD_TIP 常量）', report.includes('CLOUD_TIP') && typeof CLOUD_TIP === 'string' && CLOUD_TIP.length > 0, CLOUD_TIP)
}

finish()