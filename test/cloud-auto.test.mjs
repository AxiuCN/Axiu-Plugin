/**
 * 云游戏自动凭据（stoken 自扫码换 combo 信封）
 *
 * 口径与取证：2026-12-14 真机（stuid=335986593）三款游戏换票全 retcode 0、无实名、无 aigis。
 * 这里守的是**请求形状**与**失败边界**——真实接口不重试，全靠这些断言防止哪天改坏。
 * 不联网：fetch 打桩；落盘目录经 AXIU_CLOUD_DIR 重定向。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { checker, importMod, installFrameworkStubs, mod, tmpFile } from './_helper.mjs'

const { check, finish } = checker()
installFrameworkStubs()

const dir = tmpFile('cloud-auto/store')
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
    redirected: false,
    url: u,
    text: async () => JSON.stringify(payload),
    headers: { getSetCookie: () => setCookie, get: () => null }
  }
}

const { fetchAutoComboToken, signCloudGame, buildComboTokenFor } = await importMod('model/signin/cloudGame.js')
const { saveCloudToken, getCloudToken, removeCloudToken, saveCloudCookie, getCloudCookie } = await importMod('model/cloudStore.js')

const STUID = '335986593'
const SESSION = [
  'aliyungf_tc=waf; Path=/',
  'ltoken_v2=v2_ltoken; Path=/',
  'cookie_token_v2=v2_cookie; Path=/',
  'account_id_v2=' + STUID + '; Path=/'
]
const si = (openId, comboToken) => crypto.createHmac('sha256', 'd0d3a7342df2026a70f650b907800111')
  .update('app_id=4&channel_id=1&combo_token=' + comboToken + '&open_id=' + openId).digest('hex')

const happy = () => ({
  createQRLogin: { retcode: 0, data: { ticket: 'TK-1' } },
  scanQRLogin: { retcode: 0, data: {} },
  confirmQRLogin: { retcode: 0, data: {} },
  queryQRLoginStatus: { retcode: 0, data: { status: 'Confirmed' }, __setCookie: SESSION },
  webLogin: { retcode: 0, data: { open_id: STUID, combo_token: 'v2_combo' } }
})

console.log('=== 自动换票：五个请求的形状 ===')
{
  calls.length = 0
  routes = happy()
  const res = await fetchAutoComboToken({ stuid: STUID, stoken: 'v2_secret', mid: 'MID', deviceId: 'DEV-1' })
  check('返回可用信封', res.ok && res.token === 'ai=4;ci=1;oi=' + STUID + ';ct=v2_combo;si=' + si(STUID, 'v2_combo') + ';bi=hk4e_cn', JSON.stringify(res))
  check('五个请求，顺序固定', calls.map(c => c.url.split('/').pop()).join(',') ===
    'createQRLogin,scanQRLogin,confirmQRLogin,queryQRLoginStatus,webLogin', calls.map(c => c.url.split('/').pop()).join(','))

  const create = calls[0]
  check('建码带云原神 app_id 与 client_type 22',
    create.options.headers['x-rpc-app_id'] === 'c76ync6mutq8' && create.options.headers['x-rpc-client_type'] === '22',
    JSON.stringify(create.options.headers))
  check('建码 body 要 token_type=4', create.options.body === '{"token_type":4}', create.options.body)
  check('建码不带 cookie', create.options.headers.cookie === undefined, String(create.options.headers.cookie))

  for (const [index, stage] of [[1, 'scan'], [2, 'confirm']]) {
    const call = calls[index]
    check(stage + ' 用 App 身份（bll8iq97cem8 / client_type 2）',
      call.options.headers['x-rpc-app_id'] === 'bll8iq97cem8' && call.options.headers['x-rpc-client_type'] === '2',
      JSON.stringify(call.options.headers))
    check(stage + ' body 带 ticket 与 token_types',
      call.options.body === '{"ticket":"TK-1","token_types":[4]}', call.options.body)
    check(stage + ' cookie 用 stoken 冒充本人',
      call.options.headers.cookie === 'stuid=' + STUID + '; stoken=v2_secret; mid=MID',
      String(call.options.headers.cookie))
    check(stage + ' 带 DS 与 account_version',
      /^\d{10},\w+,[0-9a-f]{32}$/.test(call.options.headers.DS) && call.options.headers['x-rpc-account_version'] === '1.3.1.2',
      String(call.options.headers.DS))
  }

  const query = calls[3]
  check('查询 body 用 token_type=4', query.options.body === '{"ticket":"TK-1","token_type":4}', query.options.body)
  const login = calls[4]
  check('换票只带会话 cookie（不能把 stoken 带进去）',
    String(login.options.headers.cookie).includes('ltoken_v2=v2_ltoken') && !String(login.options.headers.cookie).includes('stoken'),
    String(login.options.headers.cookie))
  check('换票 body 是 app_id + channel_id', login.options.body === '{"app_id":4,"channel_id":1}', login.options.body)
  check('换票 client_type=22（与取证一致）', login.options.headers['x-rpc-client_type'] === '22', String(login.options.headers['x-rpc-client_type']))
}

console.log('=== 自动换票：失败边界（不该继续的一步都不多打） ===')
{
  calls.length = 0
  routes = { ...happy(), queryQRLoginStatus: { retcode: 0, data: { status: 'Confirmed', need_realperson: true }, __setCookie: SESSION } }
  const realname = await fetchAutoComboToken({ stuid: STUID, stoken: 'v2_s', mid: 'M', deviceId: 'D' })
  check('实名要求 → realname，不换票', !realname.ok && realname.reason === 'realname' && calls.length === 4, JSON.stringify({ realname, n: calls.length }))

  calls.length = 0
  routes = { ...happy(), queryQRLoginStatus: { retcode: 0, data: { status: 'Scanned' } } }
  const pending = await fetchAutoComboToken({ stuid: STUID, stoken: 'v2_s', mid: 'M', deviceId: 'D' })
  check('未确认 → response，不换票', !pending.ok && pending.reason === 'response' && calls.length === 4, JSON.stringify({ pending, n: calls.length }))

  calls.length = 0
  routes = { ...happy(), scanQRLogin: { retcode: -100, message: '登录状态失效' } }
  const expired = await fetchAutoComboToken({ stuid: STUID, stoken: 'v2_s', mid: 'M', deviceId: 'D' })
  check('stoken 失效 → 停在 scan，判 credentials', !expired.ok && expired.stage === 'scan' && expired.reason === 'credentials' && calls.length === 2,
    JSON.stringify({ expired, n: calls.length }))

  calls.length = 0
  routes = { ...happy(), confirmQRLogin: { retcode: -3503, message: '风控' } }
  const risk = await fetchAutoComboToken({ stuid: STUID, stoken: 'v2_s', mid: 'M', deviceId: 'D' })
  check('风控码 → risk', !risk.ok && risk.reason === 'risk' && risk.stage === 'confirm', JSON.stringify(risk))

  calls.length = 0
  const v1 = await fetchAutoComboToken({ stuid: STUID, stoken: 'v1_x', mid: 'M', deviceId: 'D' })
  check('非 v2 stoken 直接拒绝，不发请求', !v1.ok && calls.length === 0, JSON.stringify({ v1, n: calls.length }))

  const noMid = await fetchAutoComboToken({ stuid: STUID, stoken: 'v2_s', mid: '', deviceId: 'D' })
  check('缺 mid 直接拒绝，不发请求', !noMid.ok && calls.length === 0, JSON.stringify({ noMid, n: calls.length }))

  calls.length = 0
  routes = { ...happy(), queryQRLoginStatus: { retcode: 0, data: { status: 'Confirmed' }, __setCookie: ['account_id_v2=999; Path=/', 'ltoken_v2=v2_l; Path=/'] } }
  const foreign = await fetchAutoComboToken({ stuid: STUID, stoken: 'v2_s', mid: 'M', deviceId: 'D' })
  check('会话不属于本人 → credentials，不换票', !foreign.ok && foreign.reason === 'credentials' && calls.length === 4, JSON.stringify({ foreign, n: calls.length }))
}

console.log('=== 签到集成：自动凭据 / 缓存 / 回退 ===')
{
  const wallet = { retcode: 0, data: { free_time: { free_time: 100, send_freetime: 15 }, play_card: { short_msg: '' }, coin: { coin_num: 0 } } }
  calls.length = 0
  routes = { ...happy(), 'wallet/get': wallet, listNotifications: { retcode: 0, data: { list: [] } } }
  const auto = await signCloudGame({ auto: { stuid: STUID, stoken: 'v2_s', mid: 'M' }, deviceId: 'DEV-1', pace: false })
  check('只有 stoken 也能签（不再要求手工扫码）', auto.status === 'signed' && auto.credential === 'auto', JSON.stringify({ status: auto.status, credential: auto.credential }))
  check('回传信封供缓存', String(auto.token).startsWith('ai=4;ci=1;'), String(auto.token))

  calls.push({ url: 'reset', options: {} })
  calls.length = 0
  routes = { 'wallet/get': wallet, listNotifications: { retcode: 0, data: { list: [] } } }
  const cached = await signCloudGame({ cachedToken: auto.token, deviceId: 'DEV-1', pace: false })
  check('信封复用：不打建码/换票', cached.status === 'signed' && !calls.some(c => /QRLogin|webLogin/.test(c.url)),
    calls.map(c => c.url.split('/').pop()).join(','))
  check('复用路径记 credential=cache', cached.credential === 'cache', String(cached.credential))

  calls.length = 0
  let walletHits = 0
  routes = {
    ...happy(),
    'wallet/get': () => { walletHits++; return walletHits === 1 ? { retcode: -100, message: 'TOKEN_INVALID' } : wallet },
    listNotifications: { retcode: 0, data: { list: [] } }
  }
  const refreshed = await signCloudGame({ cachedToken: 'ai=4;ci=1;oi=1;ct=old;si=x;bi=hk4e_cn', auto: { stuid: STUID, stoken: 'v2_s', mid: 'M' }, deviceId: 'DEV-1', pace: false })
  check('缓存过期 → 重换一次并成功', refreshed.status === 'signed' && refreshed.credential === 'auto' && walletHits === 2, JSON.stringify({ status: refreshed.status, credential: refreshed.credential, walletHits }))
  check('重换打了完整五个请求', calls.filter(c => /QRLogin|webLogin/.test(c.url)).length === 5, String(calls.filter(c => /QRLogin|webLogin/.test(c.url)).length))

  calls.length = 0
  routes = { ...happy(), scanQRLogin: { retcode: -100, message: '登录状态失效' } }
  const dead = await signCloudGame({ auto: { stuid: STUID, stoken: 'v2_s', mid: 'M' }, deviceId: 'DEV-1', pace: false })
  check('自动链失效且没有旧会话 → ckExpired', dead.status === 'ckExpired' && dead.message.includes('登录状态失效'), JSON.stringify(dead))

  calls.length = 0
  routes = {
    scanQRLogin: { retcode: -100, message: '登录状态失效' },
    webVerifyForGame: { retcode: 0, data: {} },
    webLogin: { retcode: 0, data: { open_id: STUID, combo_token: 'v2_combo' } },
    'wallet/get': wallet,
    listNotifications: { retcode: 0, data: { list: [] } }
  }
  const fallback = await signCloudGame({ ck: 'ltuid=1;cookie_token=t', auto: { stuid: STUID, stoken: 'v2_s', mid: 'M' }, deviceId: 'DEV-1', pace: false })
  check('自动链失效但旧会话还活着 → 仍能签', fallback.status === 'signed' && fallback.credential === 'ck', JSON.stringify({ status: fallback.status, credential: fallback.credential }))
}

console.log('=== 云绝区零：信封与钱包 ===')
{
  const zzzRoutes = {
    createQRLogin: { retcode: 0, data: { ticket: 'TK-Z' } },
    scanQRLogin: { retcode: 0, data: {} },
    confirmQRLogin: { retcode: 0, data: {} },
    queryQRLoginStatus: { retcode: 0, data: { status: 'Confirmed' }, __setCookie: SESSION },
    webLogin: { retcode: 0, data: { open_id: STUID, combo_token: 'v2_zzz' } },
    'wallet/get': { retcode: 0, data: { free_time: { free_time: 300, send_freetime: 15 }, play_card: { short_msg: '' } } },
    listNotifications: { retcode: 0, data: { list: [] } }
  }
  calls.length = 0
  routes = zzzRoutes
  const res = await fetchAutoComboToken({ gameKey: 'zzz', stuid: STUID, stoken: 'v2_s', mid: 'M', deviceId: 'DEV-1' })
  const zsi = crypto.createHmac('sha256', '8844b676f3268c082a56021d9f47a206')
    .update('app_id=12&channel_id=1&combo_token=v2_zzz&open_id=' + STUID).digest('hex')
  check('信封 ai=12 / bi=nap_cn', res.ok && res.token === 'ai=12;ci=1;oi=' + STUID + ';ct=v2_zzz;si=' + zsi + ';bi=nap_cn', String(res.token))
  check('建码用绝区零 passport app_id', calls[0].options.headers['x-rpc-app_id'] === 'd47umitaylmo', String(calls[0].options.headers['x-rpc-app_id']))
  check('换票打 nap-sdk 域', calls.some(c => c.url.startsWith('https://nap-sdk.mihoyo.com/nap_cn/')), calls.map(c => c.url).join(','))

  calls.length = 0
  routes = zzzRoutes
  const signed = await signCloudGame({ gameKey: 'zzz', auto: { stuid: STUID, stoken: 'v2_s', mid: 'M' }, deviceId: 'DEV-1', pace: false })
  const wallet = calls.find(c => c.url.includes('wallet/get'))
  check('钱包走 cg-nap-api', String(wallet?.url).startsWith('https://cg-nap-api.mihoyo.com/nap_cn/cg/wallet/wallet/get'), String(wallet?.url))
  check('钱包头是 nap 那套', wallet?.options?.headers?.['x-rpc-cg_game_biz'] === 'nap_cn' && wallet?.options?.headers?.['x-rpc-op_biz'] === 'clgm_nap-cn', JSON.stringify(wallet?.options?.headers || {}))
  check('没有弹窗通知也判得出签到（send_freetime=15）', signed.status === 'signed' && signed.gainMinutes === 15, JSON.stringify({ status: signed.status, gain: signed.gainMinutes }))
  check('云绝区零不发通知请求', !calls.some(c => c.url.includes('listNotifications')), calls.map(c => c.url.split('/').pop()).join(','))
}

console.log('=== 信封落盘 ===')
{
  check('初始为空', getCloudToken('90001', STUID) === '')
  const token = buildComboTokenFor('genshin', { openId: STUID, comboToken: 'v2_ct' })
  check('保存成功', saveCloudToken('90001', STUID, 'genshin', token) === true)
  check('读回一致', getCloudToken('90001', STUID, 'genshin') === token)
  check('按游戏隔离', getCloudToken('90001', STUID, 'zzz') === '')
  check('按账号隔离', getCloudToken('90001', '1') === '')
  check('按 QQ 隔离', getCloudToken('90002', STUID) === '')
  check('空值不写', saveCloudToken('90001', STUID, 'genshin', '  ') === false)

  // 新老存档共存：同一份 YAML 里既存扫码会话（stuid 键）也存信封（tokens 键）
  saveCloudCookie('90001', STUID, 'ltoken_v2=v2_old')
  check('信封与旧会话互不覆盖', getCloudToken('90001', STUID, 'genshin') === token && getCloudCookie('90001', STUID) === 'ltoken_v2=v2_old',
    JSON.stringify({ token: getCloudToken('90001', STUID, 'genshin'), cookie: getCloudCookie('90001', STUID) }))
  check('删除信封后旧会话仍在', removeCloudToken('90001', STUID, 'genshin') === true && getCloudCookie('90001', STUID) === 'ltoken_v2=v2_old',
    JSON.stringify({ token: getCloudToken('90001', STUID, 'genshin'), cookie: getCloudCookie('90001', STUID) }))
  check('重复删除返回 false', removeCloudToken('90001', STUID, 'genshin') === false)
}

console.log('=== 模块自洽：签名与参数表 ===')
{
  // 按函数边界切，不用正则匹配换行：Windows 上 Git 会把 LF 转成 CRLF，`\n}\n` 那种写法会假阴
  const src = fs.readFileSync(mod('model/signin/cloudGame.js'), 'utf8')
  const start = src.indexOf('export async function fetchAutoComboToken')
  const next = start < 0 ? -1 : src.indexOf('export async function', start + 1)
  const autoFn = start < 0 ? '' : src.slice(start, next < 0 ? src.length : next)
  check('自动链不调用 webVerifyForGame（stoken 在那里一律 -100）', autoFn.length > 0 && !autoFn.includes('verifyForGame'),
    autoFn.length ? '' : '没找到函数')
  const auth = fs.readFileSync(mod('model/cloudAuth.js'), 'utf8')
  const authTable = /CLOUD_AUTH_GAMES = \{([\s\S]*?)\n\}/.exec(auth)?.[1] || ''
  check('自动链注册原神与绝区零、不注册星铁',
    authTable.includes("genshin: { appId: 'c76ync6mutq8'") && authTable.includes("zzz: { appId: 'd47umitaylmo'") &&
    !authTable.includes('starrail'), authTable)
  check('App 侧扫码身份与建码身份不同', auth.includes("const QR_APP_ID = 'bll8iq97cem8'") && auth.includes("'x-rpc-client_type': '22'"), '')
}

finish()
