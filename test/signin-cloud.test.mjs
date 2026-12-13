/**
 * 云原神链路（model/signin/cloudGenshin.js）
 *
 * 重点守 combo_token 的 si 算法（文档里有抓包 fixture）、以及 -100 时的重新换票。
 */
import fs from 'node:fs'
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
  const setCookie = payload?.__setCookie || []
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify(payload),
    headers: { getSetCookie: () => setCookie }
  }
}

const { buildComboToken, signCloudGenshin, parseDailyReward, CLOUD_GAMES } = await importMod('model/signin/cloudGenshin.js')
const { getPluginConfig } = await importMod('components/config.js')

console.log('=== 云游戏注册：云原神 + 云绝区零（云星铁不做） ===')
{
  check('CLOUD_GAMES 有 genshin 与 zzz', Object.keys(CLOUD_GAMES).join(',') === 'genshin,zzz', Object.keys(CLOUD_GAMES).join(','))
  check('云星铁不注册（每版本一次补满 10 小时，不做每日签到）', !('starrail' in CLOUD_GAMES), Object.keys(CLOUD_GAMES).join(','))
  const cloud = getPluginConfig().signin.cloud
  check('配置里 cloud.zzz 默认开', cloud.zzz === true, JSON.stringify(cloud))
  check('配置里没有 cloud.starrail', !('starrail' in cloud), JSON.stringify(cloud))
  const runner = fs.readFileSync(mod('modules/signin/runner.js'), 'utf8')
  check('runner 按游戏循环且不含星铁', runner.includes("[['genshin', 'gs'], ['zzz', 'zzz']]") && !runner.includes('starrail'), '')
  const game = fs.readFileSync(mod('model/signin/cloudGame.js'), 'utf8')
  check('cloudGame 有 zzz 参数表', /^  zzz: \{/m.test(game), '')
  check('云绝区零钱包走 cg-nap-api', game.includes('cg-nap-api.mihoyo.com/nap_cn/cg/wallet/wallet/get'), '')
}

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
  // 线上真实文案是「每日登陆奖励」（登陆），2026-12-07 抓包
  const real = '{"num":15,"over_num":0,"over_gifted":0,"type":2,"is_converted":false,"msg":"每日登陆奖励","func_type":9}'
  const parsedReal = parseDailyReward([{ msg: real }])
  check('线上「每日登陆奖励」也认', parsedReal.kind === 'granted' && parsedReal.num === 15, JSON.stringify(parsedReal))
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
  const r = await signCloudGenshin({ ck: 'ltuid=1;cookie_token=t', pace: false })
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
  const r = await signCloudGenshin({ ck: 'ck', pace: false })
  check('-100 后重换并成功', r.status === 'signed' && walletHits === 2, JSON.stringify({ r, walletHits }))
}

console.log('=== 换票失败 ===')
{
  routes = { 'webVerifyForGame': { retcode: 0, data: {} }, 'webLogin': { retcode: -100, message: '登录失效' } }
  check('通行证失效 → ckExpired', (await signCloudGenshin({ ck: 'ck', pace: false })).status === 'ckExpired')

  routes = { 'webVerifyForGame': { retcode: 0, data: {} }, 'webLogin': { retcode: 0, data: {} } }
  check('拿不到 combo_token → failed', (await signCloudGenshin({ ck: 'ck', pace: false })).status === 'failed')
}

console.log('=== 未获得时长（已签或达上限） ===')
{
  routes = {
    'webVerifyForGame': { retcode: 0, data: {} },
    'webLogin': { retcode: 0, data: { open_id: '1', combo_token: 'v2_abc' } },
    'wallet/get': { retcode: 0, data: { free_time: { free_time: 700, send_freetime: 0 }, play_card: { short_msg: '' }, coin: { coin_num: 0 } } }
  }
  const r = await signCloudGenshin({ ck: 'ck', pace: false })
  check('状态 none（不是失败）', r.status === 'none', JSON.stringify(r))
}

console.log('=== 每日登录奖励弹窗（发放凭据） ===')
{
  routes = {
    'webVerifyForGame': { retcode: 0, data: {} },
    'webLogin': { retcode: 0, data: { open_id: '1', combo_token: 'v2_abc' } },
    'wallet/get': { retcode: 0, data: { free_time: { free_time: 60, send_freetime: 0 }, play_card: { short_msg: '' }, coin: { coin_num: 0 } } },
    'listNotifications': { retcode: 0, data: { list: [{ msg: JSON.stringify({ num: 15, over_num: 0, type: 2, msg: '每日登录奖励', func_type: 1 }), created_at: String(Math.floor(Date.now() / 1000)) }] } }
  }
  const r = await signCloudGenshin({ ck: 'ck', pace: false })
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
    'listNotifications': { retcode: 0, data: { list: [{ msg: JSON.stringify({ num: 15, over_num: 13, type: 2, msg: '每日登录奖励', func_type: 1 }), created_at: String(Math.floor(Date.now() / 1000)) }] } }
  }
  const r = await signCloudGenshin({ ck: 'ck', pace: false })
  check('已上限仍判成功', r.status === 'signed', JSON.stringify(r))
  check('文案点明超出上限', r.message.includes('超出上限'), r.message)
}

console.log('=== 弹窗已读：over_num 仍要带进文案 ===')
{
  // 发放之后弹窗会变「已读」：未读列表为空，但本周期那条记录还在已读列表里
  // （只从未读列表取 over 会把「其中 X 分钟未到账」丢掉）
  routes = {
    'webVerifyForGame': { retcode: 0, data: {} },
    'webLogin': { retcode: 0, data: { open_id: '1', combo_token: 'v2_abc' } },
    'wallet/get': { retcode: 0, data: { free_time: { free_time: 600, send_freetime: 0 }, play_card: { short_msg: '' }, coin: { coin_num: 0 } } },
    'listNotifications': (url) => url.includes('NotificationStatusRead')
      ? { retcode: 0, data: { list: [{ msg: JSON.stringify({ num: 15, over_num: 13, type: 2, msg: '每日登陆奖励', func_type: 9 }), created_at: String(Math.floor(Date.now() / 1000)) }] } }
      : { retcode: 0, data: { list: [] } }
  }
  const r = await signCloudGenshin({ ck: 'ck', pace: false })
  check('已读弹窗也判本周期已发放', r.status === 'signed', JSON.stringify(r))
  check('文案仍点明超出上限', r.message.includes('超出上限'), r.message)
  check('发放分钟数取原始 num', r.gainMinutes === 15, String(r.gainMinutes))
}

console.log('=== 只有上一周期的弹窗 → 不算本周期已发 ===')
{
  const yesterday = String(Math.floor((Date.now() - 26 * 3600 * 1000) / 1000))
  routes = {
    'webVerifyForGame': { retcode: 0, data: {} },
    'webLogin': { retcode: 0, data: { open_id: '1', combo_token: 'v2_abc' } },
    'wallet/get': { retcode: 0, data: { free_time: { free_time: 60, send_freetime: 0 }, play_card: { short_msg: '' }, coin: { coin_num: 0 } } },
    'listNotifications': { retcode: 0, data: { list: [{ msg: JSON.stringify({ num: 15, over_num: 0, type: 2, msg: '每日登陆奖励', func_type: 9 }), created_at: yesterday }] } }
  }
  const r = await signCloudGenshin({ ck: 'ck', pace: false })
  check('旧周期弹窗不再误判成功', r.status === 'none', JSON.stringify(r))
}

console.log('=== 弹窗为空且钱包无发放量 → none ===')
{
  routes = {
    'webVerifyForGame': { retcode: 0, data: {} },
    'webLogin': { retcode: 0, data: { open_id: '1', combo_token: 'v2_abc' } },
    'wallet/get': { retcode: 0, data: { free_time: { free_time: 0, send_freetime: 0 }, play_card: { short_msg: '' }, coin: { coin_num: 0 } } },
    'listNotifications': { retcode: 0, data: { list: [] } }
  }
  check('无发放凭据 → none', (await signCloudGenshin({ ck: 'ck', pace: false })).status === 'none')
}

console.log('=== 模块自洽：引用的辅助函数必须有定义 ===')
{
  const fs = await import('node:fs')
  const { mod } = await import('./_helper.mjs')
  const src = fs.readFileSync(mod('model/signin/cloudGenshin.js'), 'utf8')
  const used = ['randomInt', 'sleep'].filter(name => new RegExp(name + '\\(').test(src))
  const missing = used.filter(name => !new RegExp('const ' + name + ' =').test(src))
  check('辅助函数都有定义（randomInt / sleep）', missing.length === 0, 'missing: ' + missing.join(','))
}

console.log('=== 钱包二次读：15 分钟可能已并进 free_time ===')
{
  calls.length = 0
  let walletHits = 0
  routes = {
    'webVerifyForGame': { retcode: 0, data: {} },
    'webLogin': { retcode: 0, data: { open_id: '1', combo_token: 'v2_abc' } },
    'wallet/get': () => {
      walletHits++
      const free = walletHits === 1 ? 100 : 115
      return { retcode: 0, data: { free_time: { free_time: free, send_freetime: 0 }, play_card: { short_msg: '' }, coin: { coin_num: 0 } } }
    },
    'listNotifications': { retcode: 0, data: { list: [] } }
  }
  const r = await signCloudGenshin({ ck: 'ck', pace: false })
  check('二次读发现增量 → signed', r.status === 'signed', JSON.stringify(r))
  check('按增量 15 分钟报', r.message.includes('15 分钟'), r.message)
  check('共读了两次钱包', walletHits === 2, String(walletHits))
}
{
  calls.length = 0
  let walletHits = 0
  routes = {
    'webVerifyForGame': { retcode: 0, data: {} },
    'webLogin': { retcode: 0, data: { open_id: '1', combo_token: 'v2_abc' } },
    'wallet/get': () => {
      walletHits++
      return { retcode: 0, data: { free_time: { free_time: 100, send_freetime: 0 }, play_card: { short_msg: '' }, coin: { coin_num: 0 } } }
    },
    'listNotifications': { retcode: 0, data: { list: [] } }
  }
  const r = await signCloudGenshin({ ck: 'ck', pace: false })
  check('二次读无增量 → none', r.status === 'none', JSON.stringify(r))
}
{
  calls.length = 0
  let walletHits = 0
  routes = {
    'webVerifyForGame': { retcode: 0, data: {} },
    'webLogin': { retcode: 0, data: { open_id: '1', combo_token: 'v2_abc' } },
    'wallet/get': () => {
      walletHits++
      return { retcode: 0, data: { free_time: { free_time: 600, send_freetime: 0 }, play_card: { short_msg: '' }, coin: { coin_num: 0 } } }
    },
    'listNotifications': { retcode: 0, data: { list: [] } }
  }
  await signCloudGenshin({ ck: 'ck', pace: false })
  check('已到 600 分钟上限不二次读', walletHits === 1, String(walletHits))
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
  await signCloudGenshin({ ck: 'ltuid=1;cookie_token=t', pace: false })
  const login = calls.find(c => c.url.includes('webLogin'))
  check('webLogin 带上 verify 下发的 cookie', String(login?.options?.headers?.cookie).includes('ltoken_v2=NEW_TOKEN'), String(login?.options?.headers?.cookie))
}

console.log('=== 通行证 Set-Cookie 同名去重（不拼出两份） ===')
{
  calls.length = 0
  routes = {
    'webVerifyForGame': {
      retcode: 0,
      data: {},
      __setCookie: ['aliyungf_tc=NEW; Path=/', 'ltoken_v2=v2_x; Path=/']
    },
    'webLogin': { retcode: 0, data: { open_id: '1', combo_token: 'v2_abc' } },
    'wallet/get': { retcode: 0, data: { free_time: { free_time: 10, send_freetime: 10 }, play_card: { short_msg: '' }, coin: { coin_num: 0 } } },
    'listNotifications': { retcode: 0, data: { list: [] } }
  }
  await signCloudGenshin({ ck: 'aliyungf_tc=OLD; ltuid=9; cookie_token=t', pace: false })
  const cookie = String(calls.find(c => c.url.includes('webLogin'))?.options?.headers?.cookie || '')
  check('同名 cookie 只留一份', (cookie.match(/aliyungf_tc=/g) || []).length === 1, cookie)
  check('带上来的新值覆盖旧值', cookie.includes('aliyungf_tc=NEW') && !cookie.includes('aliyungf_tc=OLD'), cookie)
  check('服务端新下发的字段被带上', cookie.includes('ltoken_v2=v2_x'), cookie)
}

console.log('=== -114 登录状态失效 → ckExpired（交给上层刷新 CK） ===')
{
  routes = { 'webVerifyForGame': { retcode: 0, data: {} }, 'webLogin': { retcode: -114, message: '登录状态失效，请重新登录' } }
  check('webLogin -114 → ckExpired', (await signCloudGenshin({ ck: 'ck', pace: false })).status === 'ckExpired')

  routes = { 'webVerifyForGame': { retcode: -114, message: '登录状态失效' }, 'webLogin': { retcode: 0, data: {} } }
  check('会话校验 -114 → ckExpired', (await signCloudGenshin({ ck: 'ck', pace: false })).status === 'ckExpired')
}

console.log('=== 凭据候选：账号 cookie 被拒 → stoken cookie ===')
{
  calls.length = 0
  let hits = 0
  routes = {
    'webVerifyForGame': (url, options) => {
      hits++
      const ck = String(options?.headers?.cookie || '')
      return /stoken=/.test(ck) ? { retcode: 0, data: {} } : { retcode: -100, message: '登录状态失效' }
    },
    'webLogin': { retcode: 0, data: { open_id: '100000001', combo_token: 'v2_abc' } },
    'wallet/get': { retcode: 0, data: { free_time: { free_time: 30, send_freetime: 30 }, play_card: { short_msg: '' }, coin: { coin_num: 0 } } },
    'listNotifications': { retcode: 0, data: { list: [] } }
  }
  const r = await signCloudGenshin({ ck: 'ltuid=1;cookie_token=t', stoken: { stuid: '1', stoken: 'v2_x', mid: 'M' }, pace: false })
  check('换到 stoken 凭据后签成功', r.status === 'signed' && hits === 2, JSON.stringify({ status: r.status, hits }))
  check('记下通过的凭据', r.credential === 'stoken', String(r.credential))
  const login = calls.find(c => c.url.includes('webLogin'))
  check('webLogin 跟着用通过校验的那份 cookie', /stoken=/.test(String(login?.options?.headers?.cookie)), String(login?.options?.headers?.cookie))
}

console.log('=== 凭据候选：三份都试（ck → stoken → ck+stoken） ===')
{
  calls.length = 0
  const seen = []
  routes = {
    'webVerifyForGame': (url, options) => {
      seen.push(String(options?.headers?.cookie || ''))
      return { retcode: -100, message: '登录状态失效' }
    },
    'webLogin': { retcode: 0, data: {} }
  }
  const r = await signCloudGenshin({ ck: 'ltuid=1;cookie_token=t', stoken: { stuid: '1', stoken: 'v2_x', mid: '' }, pace: false })
  check('鉴权失败会试满三份', seen.length === 3, String(seen.length))
  check('最后一份是拼接凭据', seen[2] === 'ltuid=1;cookie_token=t; stuid=1;stoken=v2_x', String(seen[2]))
  check('三份都失效 → ckExpired', r.status === 'ckExpired', JSON.stringify(r))
  check('消息点明最后用的凭据', r.message.includes('ck+stoken'), r.message)
}

console.log('=== 非鉴权失败不换凭据（换了也没用） ===')
{
  calls.length = 0
  routes = {
    'webVerifyForGame': { retcode: -3006, message: '请求过于频繁' },
    'webLogin': { retcode: 0, data: {} }
  }
  await signCloudGenshin({ ck: 'ltuid=1;cookie_token=t', stoken: { stuid: '1', stoken: 'v2_x' }, pace: false })
  check('风控错误只打一次', calls.filter(c => c.url.includes('webVerifyForGame')).length === 1, String(calls.filter(c => c.url.includes('webVerifyForGame')).length))
}

console.log('=== 设备号：同一账号稳定、UUID 形态 ===')
{
  calls.length = 0
  routes = {
    'webVerifyForGame': { retcode: 0, data: {} },
    'webLogin': { retcode: 0, data: { open_id: '1', combo_token: 'v2_abc' } },
    'wallet/get': { retcode: 0, data: { free_time: { free_time: 10, send_freetime: 10 }, play_card: { short_msg: '' }, coin: { coin_num: 0 } } },
    'listNotifications': { retcode: 0, data: { list: [] } }
  }
  await signCloudGenshin({ ck: 'ltuid=9;cookie_token=t', pace: false })
  await signCloudGenshin({ ck: 'ltuid=9;cookie_token=t2', pace: false })
  const ids = calls.filter(c => c.url.includes('webVerifyForGame')).map(c => String(c.options?.headers?.['x-rpc-device_id']))
  check('两次运行设备号相同（换 token 也不变）', ids.length === 2 && ids[0] === ids[1], ids.join(' / '))
  check('设备号是 UUID 形态', /^[0-9a-f]{8}-[0-9a-f]{4}-3[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(ids[0] || ''), ids[0])
  const wallets = calls.filter(c => c.url.includes('wallet/get')).map(c => String(c.options?.headers?.['x-rpc-device_id']))
  check('钱包请求沿用同一设备号', wallets.length === 2 && wallets.every(id => id === ids[0]), wallets.join(' / '))
}

console.log('=== 通知记录：按 04:00 周期判断是否已发放 ===')
{
  const { findGrantInPeriod, periodStart } = await importMod('model/signin/cloudGame.js')
  const msg = JSON.stringify({ num: 15, over_num: 0, over_gifted: 0, type: 2, is_converted: false, msg: '每日登陆奖励', func_type: 9 })
  const ts = (iso) => String(Math.floor(new Date(iso).getTime() / 1000))
  const at = (iso, text = '每日登陆奖励', num = 15) => ({
    msg: JSON.stringify({ num, over_num: 0, func_type: 9, msg: text }),
    created_at: ts(iso)
  })

  // 周期起点：东八区 04:00
  check('02:00 仍属于前一天 04:00 的周期',
    periodStart(new Date('2026-12-09T02:00:00+08:00')).toISOString() === new Date('2026-12-08T04:00:00+08:00').toISOString(),
    periodStart(new Date('2026-12-09T02:00:00+08:00')).toISOString())
  check('04:00 整点进入新周期',
    periodStart(new Date('2026-12-09T04:00:00+08:00')).toISOString() === new Date('2026-12-09T04:00:00+08:00').toISOString(),
    periodStart(new Date('2026-12-09T04:00:00+08:00')).toISOString())

  const now = new Date('2026-12-09T02:00:00+08:00')
  check('本周期内(12-08 05:51)算已发放',
    findGrantInPeriod([at('2026-12-08T05:51:03+08:00')], now).granted === true)
  check('上一周期(12-08 03:59)不算',
    findGrantInPeriod([at('2026-12-08T03:59:59+08:00')], now).granted === false)
  check('周期边界(12-08 04:00)算本周期',
    findGrantInPeriod([at('2026-12-08T04:00:00+08:00')], now).granted === true)
  check('进入新周期后旧记录失效',
    findGrantInPeriod([at('2026-12-08T05:51:03+08:00')], new Date('2026-12-09T04:00:00+08:00')).granted === false)
  check('00:00-04:00 的发放归前一周期',
    findGrantInPeriod([at('2026-12-08T02:30:00+08:00')], new Date('2026-12-08T03:00:00+08:00')).granted === true)
  check('num=0 的记录不算发放',
    findGrantInPeriod([at('2026-12-08T05:51:03+08:00', '每日登陆奖励', 0)], now).granted === false)
  check('「登陆/登录」两种文案都认',
    findGrantInPeriod([at('2026-12-08T05:51:03+08:00', '每日登录奖励')], now).granted === true)
  check('未读 + 已读混合列表都能命中',
    findGrantInPeriod([at('2026-12-07T22:44:10+08:00'), at('2026-12-08T05:51:03+08:00')], now).granted === true)
  check('空列表 → 未发放', findGrantInPeriod([], now).granted === false)
}

finish()