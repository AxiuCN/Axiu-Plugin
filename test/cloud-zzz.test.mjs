/**
 * 云绝区零（model/signin/cloudZzz.js + model/cloudStore.js 的 combo 存取 + apps/cloudZzz.js）
 *
 * 云绝区零没有 Web 端，凭据只能是手填的 combo_token；这里守 token 校验、钱包/通知判定、
 * 二次读、存取往返与指令接线。不联网：fetch 打桩；存档目录经 AXIU_CLOUD_DIR 重定向。
 */
import fs from 'node:fs'
import path from 'node:path'
import { checker, importMod, installFrameworkStubs, mod, tmpFile } from './_helper.mjs'

const { check, finish } = checker()
installFrameworkStubs()

const dir = tmpFile('cloud-zzz/store')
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
  return { ok: true, status: 200, text: async () => JSON.stringify(payload), headers: { getSetCookie: () => [] } }
}

const { isValidCombo, signCloudZzz, getZzzWallet, ZZZ_BASE } = await importMod('model/signin/cloudZzz.js')
const { saveCloudCombo, getCloudCombo } = await importMod('model/cloudStore.js')

const TOKEN = 'ai=9000357;ci=1;oi=123456;ct=v2_abcdef0123456789;si=' + 'a'.repeat(64) + ';bi=nap_cn'

console.log('=== token 形态校验 ===')
{
  check('标准 token 通过', isValidCombo(TOKEN), TOKEN.slice(0, 30))
  check('缺 ai 不通过', !isValidCombo(TOKEN.replace('ai=9000357;', '')))
  check('缺 si 不通过', !isValidCombo(TOKEN.replace(/si=[0-9a-f]+/, '')))
  check('bi 不是 nap_cn 不通过', !isValidCombo(TOKEN.replace('bi=nap_cn', 'bi=hk4e_cn')))
  check('空串不通过', !isValidCombo(''))
  check('允许没有 bi 的 token', isValidCombo(TOKEN.replace(';bi=nap_cn', '')))
}

console.log('=== 钱包请求 ===')
{
  calls.length = 0
  routes = { 'wallet/get': { retcode: 0, data: { free_time: { free_time: 74, send_freetime: 0 }, play_card: { short_msg: '未开通' } } } }
  const w = await getZzzWallet({ comboToken: TOKEN })
  check('走云绝区零钱包地址', String(calls[0]?.url).startsWith(ZZZ_BASE + '/cg/wallet/wallet/get'), String(calls[0]?.url))
  check('带 x-rpc-combo_token', calls[0]?.options?.headers?.['x-rpc-combo_token'] === TOKEN)
  check('返回 free_time', w.retcode === 0 && w.data.free_time.free_time === 74, JSON.stringify(w))
}

console.log('=== 判定 ===')
{
  routes = {
    'wallet/get': { retcode: 0, data: { free_time: { free_time: 74, send_freetime: 0 }, play_card: { short_msg: '' } } },
    'listNotifications': { retcode: 0, data: { list: [{ msg: '{"num":15,"over_num":0,"msg":"每日登陆奖励","func_type":9}' }] } }
  }
  const r = await signCloudZzz({ comboToken: TOKEN, pace: false })
  check('弹窗命中 → signed 15 分钟', r.status === 'signed' && r.message.includes('15 分钟'), JSON.stringify(r))

  routes = { 'wallet/get': { retcode: 0, data: { free_time: { free_time: 74, send_freetime: 0 }, play_card: {} } }, 'listNotifications': { retcode: 0, data: { list: [] } } }
  let hits = 0
  routes['wallet/get'] = () => {
    hits++
    const free = hits === 1 ? 74 : 89
    return { retcode: 0, data: { free_time: { free_time: free, send_freetime: 0 }, play_card: {} } }
  }
  const growth = await signCloudZzz({ comboToken: TOKEN, pace: false })
  check('二次读有增量 → signed', growth.status === 'signed' && growth.message.includes('15 分钟'), JSON.stringify(growth))

  routes = { 'wallet/get': { retcode: 0, data: { free_time: { free_time: 74, send_freetime: 0 }, play_card: {} } }, 'listNotifications': { retcode: 0, data: { list: [] } } }
  const flat = await signCloudZzz({ comboToken: TOKEN, pace: false })
  check('二次读无增量 → none', flat.status === 'none', JSON.stringify(flat))

  routes = { 'wallet/get': { retcode: -100, message: '登录已失效' } }
  check('-100 → ckExpired', (await signCloudZzz({ comboToken: TOKEN, pace: false })).status === 'ckExpired')

  routes = { 'wallet/get': { retcode: 500, message: 'boom' } }
  const bad = await signCloudZzz({ comboToken: TOKEN, pace: false })
  check('其它错误 → failed 且带码', bad.status === 'failed' && bad.message.includes('500'), JSON.stringify(bad))

  check('格式不对直接失败', (await signCloudZzz({ comboToken: 'abc', pace: false })).status === 'failed')
}

console.log('=== 存取 ===')
{
  check('初始为空', getCloudCombo('20001', '305071844', 'zzz') === '')
  check('保存成功', saveCloudCombo('20001', '305071844', 'zzz', TOKEN) === true)
  check('读回一致', getCloudCombo('20001', '305071844', 'zzz') === TOKEN)
  check('按账号隔离', getCloudCombo('20001', '999', 'zzz') === '')
  check('按游戏隔离', getCloudCombo('20001', '305071844', 'gs') === '')
  check('缺参数不写', saveCloudCombo('20001', '', 'zzz', TOKEN) === false)
  const raw = fs.readFileSync(path.join(process.env.AXIU_CLOUD_DIR, '20001.yaml'), 'utf8')
  check('落盘在 games.zzz.comboToken', raw.includes('games:') && raw.includes('comboToken:'), raw.slice(0, 120))
}

console.log('=== 接线 ===')
{
  const app = fs.readFileSync(mod('apps/cloudZzz.js'), 'utf8')
  check('指令 #云绝区零token', app.includes('^#云绝区零(令牌|token)'), '')
  check('优先级 -10000', /priority: -10000/.test(app), '')
  check('保存前校验 token', app.includes('isValidCombo') && app.includes('saveCloudCombo'), '')
  check('保存后立刻校验一次', app.includes('signCloudZzz'), '')

  const runner = fs.readFileSync(mod('modules/signin/runner.js'), 'utf8')
  check('签到读 combo', /getCloudCombo\(result\.qq, mys\.ltuid, 'zzz'\)/.test(runner), '')
  check('未配置给指令', runner.includes('云绝区零未配置 token，请发 #云绝区零token'), '')
  check('失效给指令', runner.includes('云绝区零 token 已失效，请重发 #云绝区零token'), '')

  const cfg = (await importMod('components/config.js')).getPluginConfig().signin
  check('云绝区零默认关闭', cfg.cloud.zzz === false, JSON.stringify(cfg.cloud))
}

finish()