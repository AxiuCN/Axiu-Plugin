/**
 * 实时便笺整形（model/mys/note.js）
 *
 * 覆盖：时长/百分比工具、原神与星铁的字段映射、恢复时间文案、派遣状态。
 */
import fs from 'node:fs'
import { importMod, installFrameworkStubs, checker } from './_helper.mjs'

installFrameworkStubs()
const { check, finish } = checker()
const note = await importMod('model/mys/note.js')

console.log('=== 工具函数 ===')
{
  check('0 秒不输出', note.durationText(0) === '', note.durationText(0))
  check('时分拼接', note.durationText(3661) === '1小时1分钟', note.durationText(3661))
  check('跨天拼接', note.durationText(90000) === '1天1小时', note.durationText(90000))
  check('百分比四舍五入到 1 位', note.percentText(1, 3) === 33.3, String(note.percentText(1, 3)))
  check('超过上限夹到 100', note.percentText(300, 240) === 100)
  check('上限为 0 时返回 0', note.percentText(10, 0) === 0)
}

console.log('=== 原神 ===')
{
  const gs = note.shapeGs('100000001', {
    current_resin: 80,
    max_resin: 160,
    resin_recovery_time: 12000,
    finished_task_num: 4,
    total_task_num: 4,
    is_extra_task_reward_received: true,
    remain_resin_discount_num: 1,
    resin_discount_num_limit: 3,
    current_home_coin: 100,
    max_home_coin: 2000,
    home_coin_recovery_time: 3600,
    transformer: { obtained: true, recovery_time: { reached: true } },
    current_expedition_num: 2,
    max_expedition_num: 5,
    expeditions: [{ remained_time: 0 }, { remained_time: 7200 }]
  })
  check('主资源为树脂且百分比正确', gs.main.label === '原粹树脂' && gs.main.current === 80 && gs.main.percent === 50, JSON.stringify(gs.main))
  check('恢复时间文案', gs.main.recoverText === '3小时20分钟后回满', gs.main.recoverText)
  check('每日委托与额外奖励', gs.stats[0].value === '4/4' && gs.stats[0].note === '额外奖励已领取')
  check('周本减免', gs.stats[1].value === '1/3')
  check('洞天宝钱存满文案', gs.stats[2].value === '100/2000' && gs.stats[2].note === '1小时后存满', JSON.stringify(gs.stats[2]))
  check('参量质变仪已就绪', gs.stats[3].value === '已就绪')
  check('派遣数量', gs.stats[4].value === '2/5')
  check('派遣状态文案', gs.expeditions[0].remainText === '已完成' && gs.expeditions[1].remainText === '剩余 2小时', JSON.stringify(gs.expeditions))
  check('头部时间非空', !!gs.nowText)
}

console.log('=== 星铁 ===')
{
  const sr = note.shapeSr('200000001', {
    current_stamina: 100,
    max_stamina: 240,
    stamina_recover_time: 7200,
    current_train_score: 500,
    max_train_score: 500,
    current_rogue_score: 0,
    max_rogue_score: 14000,
    weekly_cocoon_cnt: 3,
    weekly_cocoon_limit: 3,
    accepted_epedition_num: 1,
    total_expedition_num: 4,
    expeditions: [{ remaining_time: 60 }]
  })
  check('主资源为开拓力', sr.main.label === '开拓力' && sr.main.percent === 41.7, JSON.stringify(sr.main))
  check('恢复时间文案', sr.main.recoverText === '2小时后回满', sr.main.recoverText)
  check('每日实训完成标记', sr.stats[0].note === '已完成')
  check('模拟宇宙与历战余响', sr.stats[1].value === '0/14000' && sr.stats[2].value === '3/3')
  check('派遣数量与状态', sr.stats[3].value === '1/4' && sr.expeditions[0].remainText === '剩余 1分钟', JSON.stringify(sr.expeditions))
}


console.log('=== 取数失败要能带回原因 ===')
{
  // 登录态失效：提示重新扫码，而不是「未获取到数据」让人干瞪眼
  const auth = note.noteFailureText({ game: 'gs', uid: '210057692', retcode: -100 })
  check('登录失效 retcode 走扫码提示', auth.includes('登录已失效') && auth.includes('#扫码登录'), auth)
  const noAuth = note.noteFailureText({ game: 'sr', uid: '100000001', retcode: 1034, message: '验证码' })
  check('非登录类 retcode 带码与原因', noAuth.includes('retcode 1034') && noAuth.includes('验证码'), noAuth)
  const plain = note.noteFailureText({ game: 'gs', uid: '100000001', retcode: null, message: '' })
  check('没有 retcode 时不出现括号', !plain.includes('retcode') && plain.includes('接口无响应'), plain)
  check('文案带游戏名与 uid', auth.includes('原神') && auth.includes('210057692'), auth)
  const captcha = note.noteFailureText({ game: 'gs', uid: '210057692', retcode: 1034, message: '' })
  check('1034 报验证码而不是「接口无响应」', captcha.includes('验证码') && !captcha.includes('接口无响应'), captcha)
  check('1034 文案带 retcode', captcha.includes('1034'), captcha)
}

console.log('=== fetchNote 失败时返回 {ok:false, retcode, message} ===')
{
  const realFetch = globalThis.fetch
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ retcode: -100, message: '登录失效' }) })
  const r = await note.fetchNote(null, '100000001', 'stuid=1;stoken=x;', 'gs')
  globalThis.fetch = realFetch
  check('失败不返回 false（调用方据此拿原因）', r && r.ok === false, JSON.stringify(r))
  check('带上 retcode 或 message', r?.retcode !== undefined || r?.message !== '', JSON.stringify(r))
  check('带回 uid 与 game', r?.uid === '100000001' && r?.game === 'gs', JSON.stringify(r))
}

console.log('=== 命令层不再吞失败原因（静态约束） ===')
{
  const src = fs.readFileSync(new URL('../apps/dailyNote.js', import.meta.url), 'utf8')
  check('源码 import 了 noteFailureText', src.includes('noteFailureText'), '')
  check('失败日志带 retcode', src.includes('retcode='), '')
  check('不再用 `if (!data) continue` 静默跳过', !src.includes('if (!data) continue'), '')
}

finish()
