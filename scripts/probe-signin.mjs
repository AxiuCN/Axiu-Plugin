#!/usr/bin/env node
/**
 * 签到凭据探测（维护脚本，不参与运行时；插件加载器不扫描 scripts/）
 *
 * 真机一次看清「任务列表 / 版块签到 / 云原神会话校验」各自认哪一套凭据。
 *
 * 注意：**版块签到是真的会签**（当天没签就会签掉），这是判断凭据的必要代价；
 * 其余步骤只读，不改账号状态。
 *
 * 用法（CK 从 `#我的ck` 复制整串；有 stoken 时把 `#我的sk` 里的三项填全）：
 *   AXIU_CK='ltuid=...;cookie_token=...' \
 *   AXIU_STOKEN='v2_...' AXIU_STUID='305071844' AXIU_MID='...' \
 *     node scripts/probe-signin.mjs
 *
 * 可选：AXIU_GID 版块 id（默认 5 = 大别野）
 * 输出：每步一行 retcode / message + 末尾汇总表，不打印任何凭据。
 */
import { getTaskState, signForum } from '../model/signin/bbsSign.js'
import { verifyForGame, webLogin } from '../model/signin/cloudGenshin.js'
import { buildStokenCookie } from '../components/mysCookie.js'
import { ltuidFromCookie, uuidV3 } from '../model/signin/client.js'

const CK = (process.env.AXIU_CK || '').trim()
const STOKEN = (process.env.AXIU_STOKEN || '').trim()
const STUID = (process.env.AXIU_STUID || '').trim() || ltuidFromCookie(CK)
const MID = (process.env.AXIU_MID || '').trim()
const GID = (process.env.AXIU_GID || '5').trim()

if (!CK) {
  console.error('缺少 AXIU_CK：把 #我的ck 输出的整串贴进环境变量再跑')
  process.exit(2)
}

/** stoken 凭据（App 端点用）；没有 stoken 时为空 */
const STOKEN_CK = STOKEN ? buildStokenCookie({ stuid: STUID, stoken: STOKEN, mid: MID }) : ''
/** 设备号与生产同口径：按账号固定 */
const DEVICE = uuidV3(`axiu-cloud-${STUID || ltuidFromCookie(CK) || 'anonymous'}`)

const rows = []
const brief = (text) => String(text || '').replace(/\s+/g, ' ').slice(0, 60)

/** 记录并打印一步结果 */
function record (step, credential, retcode, message = '') {
  rows.push({ step, credential, retcode })
  console.log(`  ${step}｜${credential} → retcode ${retcode}${message ? '｜' + message : ''}`)
}

console.log(`凭据：账号 cookie ${CK ? '有' : '无'}｜stoken ${STOKEN ? '有' : '无'}｜版块 ${GID}`)
if (!STOKEN) console.log('（没有 stoken：App 端点只能拿账号 cookie 试，结果可能仍是 -100）')

console.log('\n== 1. 任务列表（网页端点，认账号 cookie）==')
{
  const state = await getTaskState(CK)
  record('任务列表', 'ck', state.retcode, state.ok ? 'ok' : '')
}

console.log('\n== 2. 版块签到（App 端点，认 stoken）==')
if (STOKEN_CK) {
  const first = await signForum({ ck: STOKEN_CK, gid: GID })
  record('版块签到', 'stoken', first.retcode, brief(first.message))
  const second = await signForum({ ck: CK, gid: GID })
  record('版块签到', 'ck', second.retcode, brief(second.message))
  if (second.retcode === 0) console.log('  （第二次报「已签」属正常：上一步刚签掉）')
} else {
  const only = await signForum({ ck: CK, gid: GID })
  record('版块签到', 'ck', only.retcode, brief(only.message))
}

console.log('\n== 3. 云原神会话校验（passport）==')
{
  /** 三份候选凭据，按生产成本从低到高 */
  const variants = [
    { label: 'ck', cookie: CK },
    { label: 'stoken', cookie: STOKEN_CK },
    { label: 'ck+stoken', cookie: STOKEN_CK ? `${CK}; ${STOKEN_CK}` : '' }
  ].filter(v => v.cookie)

  let passed = null
  for (const variant of variants) {
    const res = await verifyForGame({ ck: variant.cookie, deviceId: DEVICE })
    record('通行证校验', variant.label, res.retcode, res.ok ? 'ok' : '')
    if (res.ok && !passed) passed = { label: variant.label, cookie: res.cookie || variant.cookie }
  }

  if (passed) {
    const login = await webLogin({ ck: passed.cookie, deviceId: DEVICE })
    record('webLogin', passed.label, login.retcode, login.ok ? `open_id ${login.openId}，combo_token 已取到` : brief(login.message))
  } else {
    console.log('  三份都没通过，跳过 webLogin')
  }
}

console.log('\n== 汇总 ==')
for (const row of rows) console.log(`  ${row.step.padEnd(6, '　')} ${row.credential.padEnd(9)} ${String(row.retcode).padStart(6)}`)
console.log('\n判读：')
console.log('  - 任务列表 0 而版块签到 -100（ck）→ CK 没过期，是 App 端点认 stoken')
console.log('  - 版块签到 stoken 0 → 生产链路按 stoken 走就对')
console.log('  - 通行证校验三份全 -100 → 需要另找凭据（换票受众 / 设备指纹），把上表贴回来')
