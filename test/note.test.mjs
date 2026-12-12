/**
 * 实时便笺整形（model/mys/note.js）
 *
 * 覆盖：时长/百分比工具、原神与星铁的字段映射、恢复时间文案、派遣状态。
 */
import fs from 'node:fs'
import path from 'node:path'
import { importMod, installFrameworkStubs, checker, appRoot } from './_helper.mjs'

installFrameworkStubs()
const { check, finish } = checker()
const note = await importMod('model/mys/note.js')
const { noteViewGs, noteViewSr } = await importMod('model/mys/noteView.js')

console.log('=== 工具函数 ===')
{
  check('0 秒不输出', note.durationText(0) === '', note.durationText(0))
  check('时分拼接', note.durationText(3661) === '1小时1分钟', note.durationText(3661))
  check('跨天拼接', note.durationText(90000) === '1天1小时', note.durationText(90000))
  check('百分比四舍五入到 1 位', note.percentText(1, 3) === 33.3, String(note.percentText(1, 3)))
  check('超过上限夹到 100', note.percentText(300, 240) === 100)
  check('上限为 0 时返回 0', note.percentText(10, 0) === 0)
}

console.log('=== 原神页（genshin 原版模板字段） ===')
{
  const v = noteViewGs('100000001', {
    current_resin: 132, max_resin: 200, resin_recovery_time: 6000,
    current_home_coin: 1880, max_home_coin: 2400, home_coin_recovery_time: 3600,
    finished_task_num: 4, total_task_num: 4, is_extra_task_reward_received: true,
    remain_resin_discount_num: 1, resin_discount_num_limit: 3,
    current_expedition_num: 3, max_expedition_num: 5,
    expeditions: [{ remained_time: 3600 }, { remained_time: 7200 }],
    transformer: { obtained: true, recovery_time: { Day: 1, Hour: 2, Minute: 3, reached: false } }
  })
  check('uid / saveId 固化', v.uid === '100000001' && v.saveId === '100000001', JSON.stringify([v.uid, v.saveId]))
  // 接口这几版开始返回 uid（可能空串），不能把调用方给的 uid 顶掉
  const withEmptyUid = noteViewGs('100000001', { uid: '', current_resin: 1, max_resin: 2 })
  check('接口返回空 uid 时不覆盖显式 uid', withEmptyUid.uid === '100000001', JSON.stringify(withEmptyUid.uid))
  const withOtherUid = noteViewGs('100000001', { uid: '999999999' })
  check('接口返回别的 uid 也不覆盖', withOtherUid.uid === '100000001', JSON.stringify(withOtherUid.uid))
  check('树脂恢复时间给到时分（今天或明天）', /^(明天 )?\d{2}:\d{2}$/.test(String(v.resinMaxTime).trim()), String(v.resinMaxTime))
  check('派遣取最早完成时间', /^(明天 )?\d{2}:\d{2}$/.test(String(v.remainedTime).trim()), String(v.remainedTime))
  check('宝钱不足一天时给时分', /^(明天 )?\d{2}:\d{2}$/.test(String(v.coinTime).trim()), String(v.coinTime))
  check('day 带日期与星期', /\d{2}-\d{2} \d{2}:\d{2} 星期/.test(v.day), v.day)
  check('质变仪 reached 透出', v.transformer.reached === false, JSON.stringify(v.transformer))
  check('质变仪恢复时间转文案', v.transformer.recovery_time === '1天2小时3分钟', String(v.transformer.recovery_time))
  check('原始字段不被改写（模板直接用）', v.current_resin === 132 && v.max_resin === 200)
  const longCoin = noteViewGs('1', { home_coin_recovery_time: 86400 * 2 })
  check('宝钱超过一天用「天/小时/分钟」', /天/.test(String(longCoin.coinTime)), String(longCoin.coinTime))
}

console.log('=== 星铁页（genshin 原版模板字段） ===')
{
  const v = noteViewSr('200000001', {
    current_stamina: 180, max_stamina: 240, stamina_recover_time: 7200,
    accepted_epedition_num: 1, total_expedition_num: 4,
    expeditions: [{ name: '派遣A', remaining_time: 3600, avatars: ['char_a.png'] }, { name: '派遣B', remaining_time: 0, avatars: [] }]
  }, { nickname: '开拓者', level: 70 })
  check('uid / 昵称 / 等级', v.uid === '200000001' && v.nickname === '开拓者' && v.level === 70, JSON.stringify([v.uid, v.nickname, v.level]))
  const srEmpty = noteViewSr('200000001', { uid: '', current_stamina: 1, max_stamina: 2, expeditions: [] })
  check('星铁页同样不被空 uid 覆盖', srEmpty.uid === '200000001', JSON.stringify(srEmpty.uid))
  check('开拓力百分比', v.bfStamina === (180 / 240) * 100 + '%', String(v.bfStamina))
  check('恢复时间带今日/明日标记', /\| \[(今|明)日\]\d{2}:\d{2}/.test(v.resinMaxTime), v.resinMaxTime)
  check('派遣逐条给出 dateTime 与进度', v.expeditions.length === 2 && /时|分/.test(v.expeditions[0].dateTime) && v.expeditions[0].bfTime.endsWith('%'), JSON.stringify(v.expeditions[0]))
  check('单头像补「派遣头像」占位', v.expeditions[0].avatars.join(',') === 'char_a.png,派遣头像', JSON.stringify(v.expeditions[0].avatars))
  check('无头像时不补占位', v.expeditions[1].avatars.length === 0, JSON.stringify(v.expeditions[1].avatars))

  // 真实接口给的是角色 id（1001 之类），原版直接当 src 用会出破图
  const idA = noteViewSr('200000001', { expeditions: [{ avatars: [1001], remaining_time: 3600 }] })
  const miaoFace = path.join(appRoot, 'plugins/miao-plugin/resources/meta-sr/character/三月七/imgs/face.webp')
  if (fs.existsSync(miaoFace)) {
    check('数字角色 id 换成 miao 头像路径', /meta-sr[\/\\]character[\/\\]三月七[\/\\]imgs[\/\\]face\.webp$/.test(idA.expeditions[0].avatars[0]), idA.expeditions[0].avatars[0])
  } else {
    console.log('  跳过：未安装 miao-plugin（角色 id 无法解析头像）')
  }
  const idB = noteViewSr('200000001', { expeditions: [{ avatars: [999999], remaining_time: 0 }] })
  check('查不到的角色 id 落回占位图', idB.expeditions[0].avatars[0] === '派遣头像', JSON.stringify(idB.expeditions[0].avatars))
  check('nowDay 中文日期', /年.*月.*日/.test(v.nowDay), v.nowDay)
  check('day 是星期', /^星期/.test(v.day), v.day)
}

console.log('=== 取数失败要能带回原因 ===')
{
  // 登录态失效：提示重新扫码，而不是「未获取到数据」让人干瞪眼
  const auth = note.noteFailureText({ game: 'gs', uid: '210057692', retcode: -100 })
  check('登录失效 retcode 走扫码提示', auth.includes('登录已失效') && auth.includes('#扫码登录'), auth)
  const noAuth = note.noteFailureText({ game: 'sr', retcode: 1034, message: '验证码' })
  check('非登录类失败带原因，但不把 retcode 甩给用户', !noAuth.includes('retcode') && noAuth.includes('验证码'), noAuth)
  const plain = note.noteFailureText({ game: 'gs', retcode: null, message: '' })
  check('没有 retcode 时不出现括号', !plain.includes('retcode') && plain.includes('接口无响应'), plain)
  check('文案带游戏名与「你的/对方的」身份', auth.includes('原神') && auth.includes('你的原神账号'), auth)
  check('文案不暴露 uid', !auth.includes('210057692'), auth)
  const other = note.noteFailureText({ game: 'sr', retcode: -100, isSelf: false })
  check('@ 别人的失败文案说的是对方，并让他等而不是扫码', other.includes('对方的') && !other.includes('#扫码登录'), other)
  const captcha = note.noteFailureText({ game: 'gs', retcode: 1034, message: '' })
  check('1034 报验证码而不是「接口无响应」', captcha.includes('验证码') && !captcha.includes('接口无响应'), captcha)
  check('1034 文案不带 retcode', !captcha.includes('1034'), captcha)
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

console.log('=== 字体口径（正文汉仪文黑、数字 tttgbnumber）===')
{
  const gsCss = fs.readFileSync(new URL('../resources/html/player/daily-note-gs.css', import.meta.url), 'utf8')
  const srCss = fs.readFileSync(new URL('../resources/html/player/daily-note-sr.css', import.meta.url), 'utf8')
  check('原神页注册了 HYWenHei-55W 且指向插件自有字体',
    /@font-face\s*\{[^}]*font-family:\s*"HYWenHei-55W"[^}]*HYWH-65W\.woff/s.test(gsCss), '')
  check('原神页 body：数字族在前、汉字族兜底（标题行的 ID / 日期仍是数字体）',
    /body\s*\{[^}]*font-family:\s*"tttgbnumber",\s*"HYWenHei-55W"/s.test(gsCss), (gsCss.match(/body \{[^}]*\}/) || [''])[0])
  check('数字族的 @font-face 带 unicode-range（只认数字符号，汉字交给汉字族）',
    /@font-face\s*\{[^}]*font-family:\s*"tttgbnumber"[^}]*unicode-range:/s.test(gsCss), '')
  check('原神页数字列仍是 tttgbnumber（正文换字体不影响数字观感）',
    /\.item \.right\s*\{[^}]*font-family:\s*"tttgbnumber"/s.test(gsCss), '')
  check('星铁页 body 同样是数字族在前、汉字族兜底',
    /body\s*\{[^}]*font-family:\s*"tttgbnumber",\s*"HYWenHei-55W"/s.test(srCss), '')
  check('星铁页不再只写缺文件的 MiSans / PingFang',
    !/font-family:\s*(MiSans-Demibold|MiSans-Medium|PingFangSC-Medium)\s*;/.test(srCss), '')
}

finish()
