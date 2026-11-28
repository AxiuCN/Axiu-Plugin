/**
 * 外部审查 D 组（2 项）的回归：日期口径必须与服务器时区无关
 *
 * - #12 期数 / 期号键：`new Date('2024-06-16T04:00:00')` 这类不带时区的字符串按**本地时区**解析，
 *   刷新点 04:00（UTC+8）在 UTC 主机上会落到前一天 20:00，期数差一期
 * - #13 签到日志按 `toISOString()` 的 UTC 日期分文件
 *
 * 时区无关性是「换到别的时区才暴露」的问题，本机是 UTC+8 时旧代码也能过。
 * 所以本套件在末尾**再以 TZ=UTC 跑一遍自己**（子进程），那一遍才是真正的判别：
 * 用固定的 UTC+8 断言去卡，旧写法在 UTC 下必红。
 */
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs'
import path from 'node:path'
import { checker, importMod, installFrameworkStubs, pluginRoot, tmpDir } from './_helper.mjs'

const store = installFrameworkStubs()
globalThis.plugin = class { constructor (cfg = {}) { Object.assign(this, cfg) } }
globalThis.logger.error = () => {}
globalThis.logger.warn = () => {}

const { cstParts, cstYmdCompact, cstDateTime } = await importMod('components/cst.js')
const { default: Gs } = await importMod('model/gsChallengeRank.js')
const { default: Sr } = await importMod('model/srChallengeRank.js')
const { writeSigninLog } = await importMod('components/signinLogger.js')

const { check, finish } = checker()

console.log('=== cst 工具：按东八区读，不跟本地时区 ===')
{
  // 2024-06-15T20:00:00Z = 东八区 2024-06-16 04:00:00
  const ts = Math.floor(Date.UTC(2024, 5, 15, 20, 0, 0) / 1000)
  const p = cstParts(new Date(ts * 1000))
  check('东八区年月日时分', p.y === 2024 && p.m === 6 && p.d === 16 && p.h === 4, JSON.stringify(p))
  check('紧凑期号键', cstYmdCompact(new Date(ts * 1000)) === '20240616', cstYmdCompact(new Date(ts * 1000)))
  check('日期时间串', cstDateTime(new Date(ts * 1000)) === '2024.06.16 04:00:00', cstDateTime(new Date(ts * 1000)))
}

console.log('\n=== #12 深渊期数：边界按东八区 04:00 ===')
{
  // 东八区 2024-06-16 04:00 起进入「每月一期」阶段，第 96 期
  const atBoundary = Math.floor(Date.UTC(2024, 5, 15, 20, 0, 0) / 1000)
  const pAt = Gs.getPeriodNumber({ start_time: atBoundary }, 0)
  check('04:00 整点算新一期（96）', pAt === 96, String(pAt))

  // 前 1 分钟落在「半月一期」那段旧公式里（该公式在边界处会从 90 跳到 96，是既有口径，不在本次范围）
  const before = atBoundary - 60
  const pBefore = Gs.getPeriodNumber({ start_time: before }, 0)
  check('04:00 前 1 分钟不走「每月一期」分支', pBefore === 90, String(pBefore))

  // 期号键取东八区日历日
  check('期号键按东八区日期', Gs.getScheduleId({ start_time: atBoundary }, 0) === '20240616',
    Gs.getScheduleId({ start_time: atBoundary }, 0))
}

console.log('\n=== #12 星铁期数：时间按东八区构造（跨 42 天边界） ===')
{
  // 首期起点 = 2024-06-19 04:00(+08:00)；第 2 期从 +42 天起
  const p1 = Sr.getPeriodNumber({ begin_time: { year: 2024, month: 6, day: 19, hour: 4, minute: 0 } }, 0)
  const p2 = Sr.getPeriodNumber({ begin_time: { year: 2024, month: 8, day: 1, hour: 4, minute: 0 } }, 0)
  check('首期 = 1', p1 === 1, String(p1))
  check('42 天之后是第 2 期', p2 === 2, String(p2))
  check('起点之前仍是第 1 期',
    Sr.getPeriodNumber({ begin_time: { year: 2024, month: 5, day: 1, hour: 4, minute: 0 } }, 0) === 1)
}

console.log('\n=== #13 签到日志按东八区日期分文件 ===')
{
  const logDir = path.join(pluginRoot, 'log')
  const before = new Set(fs.existsSync(logDir) ? fs.readdirSync(logDir) : [])
  writeSigninLog('[review-d] tz check')
  // 写入是异步串行队列，等一拍
  await new Promise(resolve => setTimeout(resolve, 200))
  const added = (fs.existsSync(logDir) ? fs.readdirSync(logDir) : []).filter(f => !before.has(f) && f.startsWith('signin-'))
  const name = added[0] || ''
  const p = cstParts()
  const expect = `signin-${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}.log`
  check('日志文件按东八区日期命名', name === expect, `${name} vs ${expect}`)
  check('行内时间戳也是东八区（与 cstDateTime 同格式）', (() => {
    if (!name) return false
    const text = fs.readFileSync(path.join(logDir, name), 'utf8')
    return /^\[\d{4}\.\d{2}\.\d{2} \d{2}:\d{2}:\d{2}\] \[review-d\] tz check/m.test(text)
  })())
  // 清理本次写入，避免污染 log/（gitignore 里但保持干净）
  if (name) fs.rmSync(path.join(logDir, name), { force: true })
}

console.log('\n=== 时区无关性：以 TZ=UTC 子进程复跑本套件 ===')
{
  if (process.env.AXIU_TZ_CHILD === '1') {
    check('（子进程内不再递归）', true)
  } else {
    let ok = false
    let out = ''
    try {
      out = execFileSync(process.execPath, [fileURLToPath(import.meta.url)], {
        env: { ...process.env, TZ: 'UTC', AXIU_TZ_CHILD: '1' },
        encoding: 'utf8',
        timeout: 120000
      })
      ok = true
    } catch (err) {
      out = `${err?.stdout || ''}${err?.stderr || ''}`
    }
    const failed = (out.match(/FAIL/g) || []).length
    check('TZ=UTC 下同样全部通过（旧写法在 UTC 下会差一期）', ok && failed === 0,
      ok ? out.split('\n').filter(l => l.includes('FAIL')).slice(0, 3).join(' | ') : String(out).slice(-300))
  }
}

finish()