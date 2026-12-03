/**
 * 云原神链路（model/signin/cloudGenshin.js）
 *
 * 重点守 combo_token 的 si 算法（文档里有抓包 fixture）、以及 -100 时的重新换票。
 */
import { checker, importMod, installFrameworkStubs } from './_helper.mjs'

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
  const setCookie = payload?.__setCookie || []
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify(payload),
    headers: { getSetCookie: () => setCookie }
  }
}

const { buildComboToken, signCloudGenshin, parseDailyReward } = await importMod('model/signin/cloudGenshin.js')

console.log('=== combo_token 组装（对齐抓包 fixture） ===')
{
  const header = buildComboToken({
    openId: '100000001',
    comboToken: 'v2_0123456789abcdef0123456789abcdef01234567'
  })
  check('格式 ai/ci/oi/ct/si/bi', /^ai=4;ci=1;oi=100000001;ct=v2_[0-9a-f]+;si=[0-9a-f]{64};bi=hk4e_cn$/.test(header), header)
  const si = header.split('si=')[1].split(';')[0]
  check('si 与文档 fixture 一致', si === 'c3cfb041cd387fde2a35c075b8689d6cb8c0f33ef01cf11d95767ae7afc585c0', si)
}

console.log('=== 每日奖励解析（纯函数） ===')
{
  check('数字字段的弹窗', parseDailyReward([{ msg: '{"num":15,"over_num":0,"msg":"每日登录奖励"}' }]).num === 15)
  check('对象字段的弹窗', parseDailyReward([{ msg: { num: 15, over_num: 2, msg: '每日登录奖励' } }]).kind === 'capped')
  check('无关弹窗忽略', parseDailyReward([{ msg: '{"msg":"版本更新"}' }]).kind === 'none')
  check('坏 JSON 不抛', parseDailyReward([{ msg: '{oops' }]).kind === 'none')
}

console.log('=== 签到：换票 → 钱包 → 发放时长 ===')
{
  calls.length = 0
  routes = {
    'webVerifyForGame': { retcode: 0, data: { user_info: { aid: '100000001' } } },
    'webLogin': { retcode: 0, data: { open_id: '100000001', combo_token: 'v2_abc' } },
    'wallet/get': { retcode: 0, data: { free_time: { free_time: 120, send_freetime: 60 }, play_card: { short_msg: '未开通' }, coin: { coin_num: 10 } } }
  }
  const r = await signCloudGenshin({ ck: 'ltuid=1;cookie_token=t' })
  check('状态 signed', r.status === 'signed', JSON.stringify(r))
  check('报告发放分钟数', r.freeMinutes === 120, String(r.freeMinutes))
  check('带畅玩卡与米云币', r.playCard === '未开通' && r.coin === 10, JSON.stringify(r))
  check('先校验会话再换票', calls.findIndex(c => c.url.includes('webVerifyForGame')) < calls.findIndex(c => c.url.includes('webLogin')))
  check('钱包请求带 combo_token', String(calls.find(c => c.url.includes('wallet/get'))?.options?.headers?.['x-rpc-combo_token']).startsWith('ai=4;ci=1;'))
}

console.log('=== combo_token 失效：重换一次 ===')
{
  let walletHits = 0
  routes = {
    'webVerifyForGame': { retcode: 0, data: {} },
    'webLogin': { retcode: 0, data: { open_id: '100000001', combo_token: 'v2_abc' } },
    'wallet/get': () => {
      walletHits++
      return walletHits === 1
        ? { retcode: -100, message: 'TOKEN_INVALID' }
        : { retcode: 0, data: { free_time: { free_time: 60, send_freetime: 60 }, play_card: { short_msg: '' }, coin: { coin_num: 0 } } }
    }
  }
  const r = await signCloudGenshin({ ck: 'ck' })
  check('-100 后重换并成功', r.status === 'signed' && walletHits === 2, JSON.stringify({ r, walletHits }))
}

console.log('=== 换票失败 ===')
{
  routes = { 'webVerifyForGame': { retcode: 0, data: {} }, 'webLogin': { retcode: -100, message: '登录失效' } }
  check('通行证失效 → ckExpired', (await signCloudGenshin({ ck: 'ck' })).status === 'ckExpired')

  routes = { 'webVerifyForGame': { retcode: 0, data: {} }, 'webLogin': { retcode: 0, data: {} } }
  check('拿不到 combo_token → failed', (await signCloudGenshin({ ck: 'ck' })).status === 'failed')
}

console.log('=== 未获得时长（已签或达上限） ===')
{
  routes = {
    'webVerifyForGame': { retcode: 0, data: {} },
    'webLogin': { retcode: 0, data: { open_id: '1', combo_token: 'v2_abc' } },
    'wallet/get': { retcode: 0, data: { free_time: { free_time: 700, send_freetime: 0 }, play_card: { short_msg: '' }, coin: { coin_num: 0 } } }
  }
  const r = await signCloudGenshin({ ck: 'ck' })
  check('状态 none（不是失败）', r.status === 'none', JSON.stringify(r))
}

console.log('=== 每日登录奖励弹窗（发放凭据） ===')
{
  routes = {
    'webVerifyForGame': { retcode: 0, data: {} },
    'webLogin': { retcode: 0, data: { open_id: '1', combo_token: 'v2_abc' } },
    'wallet/get': { retcode: 0, data: { free_time: { free_time: 60, send_freetime: 0 }, play_card: { short_msg: '' }, coin: { coin_num: 0 } } },
    'listNotifications': { retcode: 0, data: { list: [{ msg: JSON.stringify({ num: 15, over_num: 0, type: 2, msg: '每日登录奖励', func_type: 1 }) }] } }
  }
  const r = await signCloudGenshin({ ck: 'ck' })
  check('弹窗报 15 分钟 → signed', r.status === 'signed', JSON.stringify(r))
  check('文案带分钟数', r.message.includes('15 分钟'), r.message)
  check('通知请求带 combo_token', String(calls.filter(c => c.url.includes('listNotifications')).pop()?.options?.headers?.['x-rpc-combo_token']).startsWith('ai=4;ci=1;'))
}

console.log('=== 超出上限：over_num > 0 仍算成功 ===')
{
  routes = {
    'webVerifyForGame': { retcode: 0, data: {} },
    'webLogin': { retcode: 0, data: { open_id: '1', combo_token: 'v2_abc' } },
    'wallet/get': { retcode: 0, data: { free_time: { free_time: 598, send_freetime: 0 }, play_card: { short_msg: '' }, coin: { coin_num: 0 } } },
    'listNotifications': { retcode: 0, data: { list: [{ msg: JSON.stringify({ num: 15, over_num: 13, type: 2, msg: '每日登录奖励', func_type: 1 }) }] } }
  }
  const r = await signCloudGenshin({ ck: 'ck' })
  check('已上限仍判成功', r.status === 'signed', JSON.stringify(r))
  check('文案点明超出上限', r.message.includes('超出上限'), r.message)
}

console.log('=== 弹窗为空且钱包无发放量 → none ===')
{
  routes = {
    'webVerifyForGame': { retcode: 0, data: {} },
    'webLogin': { retcode: 0, data: { open_id: '1', combo_token: 'v2_abc' } },
    'wallet/get': { retcode: 0, data: { free_time: { free_time: 0, send_freetime: 0 }, play_card: { short_msg: '' }, coin: { coin_num: 0 } } },
    'listNotifications': { retcode: 0, data: { list: [] } }
  }
  check('无发放凭据 → none', (await signCloudGenshin({ ck: 'ck' })).status === 'none')
}

console.log('=== 通行证 set-cookie 要带进 webLogin（否则 -114） ===')
{
  calls.length = 0
  routes = {
    'webVerifyForGame': { retcode: 0, data: {}, __setCookie: ['ltoken_v2=NEW_TOKEN; Path=/; Domain=.mihoyo.com'] },
    'webLogin': { retcode: 0, data: { open_id: '1', combo_token: 'v2_abc' } },
    'wallet/get': { retcode: 0, data: { free_time: { free_time: 60, send_freetime: 60 }, play_card: { short_msg: '' }, coin: { coin_num: 0 } } },
    'listNotifications': { retcode: 0, data: { list: [] } }
  }
  await signCloudGenshin({ ck: 'ltuid=1;cookie_token=t' })
  const login = calls.find(c => c.url.includes('webLogin'))
  check('webLogin 带上 verify 下发的 cookie', String(login?.options?.headers?.cookie).includes('ltoken_v2=NEW_TOKEN'), String(login?.options?.headers?.cookie))
}

console.log('=== -114 登录状态失效 → ckExpired（交给上层刷新 CK） ===')
{
  routes = { 'webVerifyForGame': { retcode: 0, data: {} }, 'webLogin': { retcode: -114, message: '登录状态失效，请重新登录' } }
  check('webLogin -114 → ckExpired', (await signCloudGenshin({ ck: 'ck' })).status === 'ckExpired')

  routes = { 'webVerifyForGame': { retcode: -114, message: '登录状态失效' }, 'webLogin': { retcode: 0, data: {} } }
  check('会话校验 -114 → ckExpired', (await signCloudGenshin({ ck: 'ck' })).status === 'ckExpired')
}

finish()
