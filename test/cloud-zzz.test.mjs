/**
 * 云绝区零（通用云游戏链路 model/signin/cloudGame.js 的 zzz 分支）
 *
 * 参数来自客户端 APK 取证（app_id 12 / channel_id 1 / appKey 8844b676…），
 * 这里守参数、si 算法、换票请求与签到判定。不联网：fetch 打桩。
 */
import fs from 'node:fs'
import crypto from 'node:crypto'
import { checker, importMod, installFrameworkStubs, mod } from './_helper.mjs'

const { check, finish } = checker()
installFrameworkStubs()

let routes = {}
const calls = []
globalThis.fetch = async (url, options = {}) => {
  const u = String(url)
  calls.push({ url: u, options })
  const hit = Object.keys(routes).find(key => u.includes(key))
  const body = hit ? routes[hit] : { retcode: -404, message: 'no stub' }
  const payload = typeof body === 'function' ? body(u, options) : body
  return { ok: true, status: 200, text: async () => JSON.stringify(payload), headers: { getSetCookie: () => [] } }
}

const { CLOUD_GAMES, buildComboTokenFor, signCloudGame, webLogin } = await importMod('model/signin/cloudGame.js')

console.log('=== 云绝区零参数（APK 取证值）===')
{
  check('app_id = 12', CLOUD_GAMES.zzz.comboAppId === 12, String(CLOUD_GAMES.zzz.comboAppId))
  check('channel_id = 1', CLOUD_GAMES.zzz.comboChannelId === 1)
  check('game_biz = nap_cn', CLOUD_GAMES.zzz.gameBiz === 'nap_cn')
  check('SDK 域是 nap-sdk', CLOUD_GAMES.zzz.sdkHost === 'https://nap-sdk.mihoyo.com', CLOUD_GAMES.zzz.sdkHost)
  check('appKey 取自 server_env_config', CLOUD_GAMES.zzz.comboKey === '8844b676f3268c082a56021d9f47a206', CLOUD_GAMES.zzz.comboKey)
  check('钱包在 cg-nap-api', CLOUD_GAMES.zzz.walletUrl.startsWith('https://cg-nap-api.mihoyo.com/nap_cn/cg/wallet/wallet/get'), CLOUD_GAMES.zzz.walletUrl)
}

console.log('=== combo 组装与 si 算法 ===')
{
  const token = buildComboTokenFor('zzz', { openId: '123456', comboToken: 'v2_ct' })
  check('格式 ai=12;ci=1;oi=…;si=64hex;bi=nap_cn', /^ai=12;ci=1;oi=123456;ct=v2_ct;si=[0-9a-f]{64};bi=nap_cn$/.test(token), token)
  const si = token.split('si=')[1].split(';')[0]
  const expect = crypto.createHmac('sha256', '8844b676f3268c082a56021d9f47a206')
    .update('app_id=12&channel_id=1&combo_token=v2_ct&open_id=123456').digest('hex')
  check('si = HmacSHA256(字母序 k=v 拼接、去尾 &)', si === expect, si)
  check('云原神仍是 ai=4;ci=1', buildComboTokenFor('genshin', { openId: '1', comboToken: 'a' }).startsWith('ai=4;ci=1;'))
  check('两个游戏的 si 互不相同', buildComboTokenFor('zzz', { openId: '1', comboToken: 'a' }) !==
    buildComboTokenFor('genshin', { openId: '1', comboToken: 'a' }))
}

console.log('=== 换票请求 ===')
{
  calls.length = 0
  routes = { webLogin: { retcode: 0, data: { open_id: 'OI', combo_token: 'CT' } } }
  const r = await webLogin({ ck: 'ltuid=1', deviceId: 'DEV', gameKey: 'zzz' })
  check('走 nap-sdk 的 webLogin', String(calls[0]?.url) === 'https://nap-sdk.mihoyo.com/nap_cn/combo/granter/login/webLogin', String(calls[0]?.url))
  check('body 是 {app_id:12,channel_id:1}', String(calls[0]?.options?.body) === JSON.stringify({ app_id: 12, channel_id: 1 }), String(calls[0]?.options?.body))
  check('game_biz 头是 nap_cn', calls[0]?.options?.headers?.['x-rpc-game_biz'] === 'nap_cn')
  check('返回 open_id 与 combo_token', r.ok && r.openId === 'OI' && r.comboToken === 'CT', JSON.stringify(r))
}

console.log('=== 签到链路（zzz）===')
{
  calls.length = 0
  routes = {
    'webVerifyForGame': { retcode: 0, data: {} },
    'webLogin': { retcode: 0, data: { open_id: 'OI', combo_token: 'CT' } },
    'wallet/get': { retcode: 0, data: { free_time: { free_time: 74, send_freetime: 0 }, play_card: { short_msg: '未开通' } } },
    'listNotifications': { retcode: 0, data: { list: [{ msg: '{"num":15,"over_num":0,"msg":"每日登陆奖励","func_type":9}' }] } }
  }
  const r = await signCloudGame({ gameKey: 'zzz', ck: 'ltoken_v2=x', pace: false })
  check('弹窗命中 → signed 15 分钟', r.status === 'signed' && r.message.includes('15 分钟'), JSON.stringify(r))
  check('会话校验带 nap_cn', calls.find(c => c.url.includes('webVerifyForGame'))?.options?.headers?.['x-rpc-game_biz'] === 'nap_cn')
  check('钱包走 cg-nap-api 的 nap_cn 路径', calls.some(c => c.url.includes('cg-nap-api.mihoyo.com/nap_cn/cg/wallet/wallet/get')))
  check('钱包头带 combo_token', String(calls.find(c => c.url.includes('wallet/get'))?.options?.headers?.['x-rpc-combo_token']).startsWith('ai=12;ci=1;'), '')
}

console.log('=== 失败分支 ===')
{
  routes = { 'webVerifyForGame': { retcode: -100, message: '登录状态失效' } }
  check('-100 → ckExpired', (await signCloudGame({ gameKey: 'zzz', ck: 'x', pace: false })).status === 'ckExpired')

  routes = { 'webVerifyForGame': { retcode: 0, data: {} }, 'webLogin': { retcode: -101, message: '系统请求失败' } }
  const failed = await signCloudGame({ gameKey: 'zzz', ck: 'x', pace: false })
  check('换票失败 → failed 且带码', failed.status === 'failed' && failed.message.includes('-101'), JSON.stringify(failed))

  routes = { 'webVerifyForGame': { retcode: 0, data: {} }, 'webLogin': { retcode: 0, data: { open_id: 'OI', combo_token: 'CT' } }, 'wallet/get': { retcode: 500, message: 'boom' } }
  const walletFail = await signCloudGame({ gameKey: 'zzz', ck: 'x', pace: false })
  check('钱包失败 → failed', walletFail.status === 'failed' && walletFail.message.includes('500'), JSON.stringify(walletFail))
}

console.log('=== 二次读 ===')
{
  let hits = 0
  routes = {
    'webVerifyForGame': { retcode: 0, data: {} },
    'webLogin': { retcode: 0, data: { open_id: 'OI', combo_token: 'CT' } },
    'wallet/get': () => {
      hits++
      return { retcode: 0, data: { free_time: { free_time: hits === 1 ? 74 : 89, send_freetime: 0 }, play_card: {} } }
    },
    'listNotifications': { retcode: 0, data: { list: [] } }
  }
  const r = await signCloudGame({ gameKey: 'zzz', ck: 'x', pace: false })
  check('增量 15 → signed', r.status === 'signed' && r.message.includes('15 分钟'), JSON.stringify(r))
}

console.log('=== 手填 token 路径已下线 ===')
{
  check('apps/cloudZzz.js 已删除', !fs.existsSync(mod('apps/cloudZzz.js')))
  check('model/signin/cloudZzz.js 已删除', !fs.existsSync(mod('model/signin/cloudZzz.js')))
  const app = fs.readFileSync(mod('apps/cloudQr.js'), 'utf8')
  check('授权指令是云游戏通用', app.includes('云(?:游戏|原神|星铁|崩铁|绝区零)'), '')
  const runner = fs.readFileSync(mod('modules/signin/runner.js'), 'utf8')
  check('runner 用通用链路签 zzz', runner.includes("signCloudGame({ gameKey: 'zzz'"), '')
  check('未授权提示指向扫码指令', runner.includes('云绝区零未授权，请发 #云游戏扫码登陆'), '')
}

finish()