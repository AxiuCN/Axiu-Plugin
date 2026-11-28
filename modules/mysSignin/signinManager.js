/** 米游社签到编排层
 *
 *  负责：注册 / 签到 / 刷新 / 状态 / 环境初始化 / 自动签到
 *  委托调用 model 层（stokenStore、QrUser、bbsToolsConfig、bbsToolsRunner）
 */

import fs from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'
import YAML from 'yaml'
import stokenStore from '../../model/stokenStore.js'
import QrUser from '../../model/qrUser.js'
import { buildV2Cookie } from '../../components/mysCookie.js'
import { getServer } from '../../model/mys/passportUtils.js'
import {
  listUserConfigs,
  listAllRegisteredQQ,
  getNextN,
  writeUserConfig,
  refreshUserConfigCookie,
  deleteUserConfig,
  deleteUserConfigs,
  getSigninConfig,
  pluginRoot
} from '../../model/mysSignin/bbsToolsConfig.js'
import { runSingleSignin } from '../../model/mysSignin/bbsToolsRunner.js'
import { CaptchaBridge } from './captchaBridge.js'
import { SIGNIN_LOG_PREFIX } from '../../components/constants.js'
import { writeSigninLog } from '../../components/signinLogger.js'

/** 随机延迟（避免 API 限流）*/
const randomDelay = (min, max) =>
  new Promise(resolve => setTimeout(resolve, min + Math.random() * (max - min)))

// ==================== Cookie 刷新 ====================

/**
 * 用 stoken 获取新 cookie_token
 * @param {string} userId - QQ 号
 * @param {object} st - stoken 条目 ({stuid, stoken, ltoken, mid, uid})
 * @returns {Promise<{cookie: string|null, stokenInvalid: boolean}>}
 *   cookie - 完整 cookie 字符串，失败为 null
 *   stokenInvalid - 失败且判定为 stoken 失效（登录类错误）时为 true
 */
async function refreshCookie (userId, st) {
  try {
    const qrUser = new QrUser({
      user_id: userId,
      uid: st.uid,
      region: getServer(st.uid)
    })

    // v1 stoken 换不了 v2 凭证，直接判定为 stoken 失效（需重新扫码）
    if (!String(st?.stoken || '').startsWith('v2_')) {
      logger?.warn(`${SIGNIN_LOG_PREFIX} stoken不是v2_格式，无法换票: uid=${st.uid}`)
      return { cookie: null, stokenInvalid: true }
    }

    // 老的 getCookieAccountInfoBySToken 已废弃（-464「请使用最新版本产品/链接」），改走换票接口：
    // dst_token_type=2 → ltoken_v2；dst_token_type=4 → cookie_token_v2
    // 换票必须带 mid，早期条目缺 mid 时按 stoken 失效处理（只能重新扫码）
    const mid = st.mid || ''
    if (!mid) {
      logger?.warn(`${SIGNIN_LOG_PREFIX} stoken缺少mid，无法换票，请重新扫码: uid=${st.uid}`)
      return { cookie: null, stokenInvalid: true }
    }
    const ex2 = await qrUser.getData('exchange', { token: st.stoken, mid, dstTokenType: 2 }, false)
    const ex4 = await qrUser.getData('exchange', { token: st.stoken, mid, dstTokenType: 4 }, false)
    const ltoken = ex2?.data?.token?.token
    const cookieToken = ex4?.data?.token?.token

    if (!ltoken || !cookieToken) {
      const fail = !ltoken ? ex2 : ex4
      // 仅当消息明确表达"登录凭证失效"才判定 stoken 失效（收窄判定，避免"登录服务繁忙"等临时错误误删）
      const stokenInvalid = /((登录|login).*(失效|过期|无效|invalid|expired))|((失效|过期|无效|invalid|expired).*(登录|login))|请重新登录/i.test(fail?.message || '')
      logger?.warn(
        `${SIGNIN_LOG_PREFIX} 换票失败(${!ltoken ? 'ltoken_v2' : 'cookie_token_v2'}): uid=${st.uid} ` +
        `retcode=${fail?.retcode} msg=${fail?.message}`
      )
      return { cookie: null, stokenInvalid }
    }

    // 全 v2 cookie + 兼容旧别名（与扫码登录产出的 cookie 一致）
    const cookie = buildV2Cookie({
      stuid: st.stuid,
      mid,
      ltoken,
      cookieToken
    })
    return { cookie, stokenInvalid: false }
  } catch (err) {
    logger?.error(`${SIGNIN_LOG_PREFIX} refreshCookie 异常: ${err.message}`)
    return { cookie: null, stokenInvalid: false }
  }
}

/**
 * 判定签到结果是否因「cookie / stoken 过期失效」导致（可刷新配置后重试）
 *
 * stoken 失效也纳入刷新：配置里的 stoken 可能只是旧的（例如扫码成功但没重新注册），
 * 而 stoken 存储里已有扫码新换的 v2 stoken，此时用存储值重写配置即可恢复；
 * 若存储里的 stoken 同样失效，refreshConfigCookie 会失败、不会重试，结果不变。
 * @param {{ok?: boolean, message?: string, error?: string}} r 签到结果
 * @returns {boolean}
 */
function isCookieExpiredResult (r) {
  if (!r || r.ok) return false
  const text = `${r.message || ''} ${r.error || ''}`
  return /Cookie\s*已?失效|CookieError|Stoken\s*已?失效|StokenError|(cookie|登录)[\s\S]{0,30}(失效|过期|无效|invalid|expir)/i.test(text)
}

/**
 * 用 stoken 刷新单个签到配置文件的 cookie（签到失败按需刷新使用）
 * @param {string} userId - QQ 号
 * @param {{n: number, path: string}} cfg - 签到配置
 * @param {object} stokenData - 该用户的 stoken 数据（uid → 条目）
 * @returns {Promise<boolean>} 是否刷新成功
 */
async function refreshConfigCookie (userId, cfg, stokenData) {
  try {
    const cfgData = fs.existsSync(cfg.path)
      ? YAML.parse(fs.readFileSync(cfg.path, 'utf8'))
      : null
    const stuid = cfgData?.account?.stuid ? String(cfgData.account.stuid) : null
    if (!stuid) return false
    const st = Object.values(stokenData || {}).find(s => String(s?.stuid) === stuid)
    if (!st) return false
    const { cookie } = await refreshCookie(userId, st)
    if (!cookie) return false
    refreshUserConfigCookie(cfg.path, st, cookie)
    logger?.info(`${SIGNIN_LOG_PREFIX} 签到失败后按需刷新cookie成功: QQ=${userId} n=${cfg.n}`)
    return true
  } catch (err) {
    logger?.warn(`${SIGNIN_LOG_PREFIX} 按需刷新cookie异常: QQ=${userId} n=${cfg.n} ${err.message}`)
    return false
  }
}

// ==================== 注册 ====================

/**
 * 为单个用户注册自动签到（增量：已有账号原地更新、新增创建、残留清理）
 * @param {string} userId - QQ 号
 * @returns {Promise<{ok: boolean, count: number, created: number, updated: number, failed: Array<string>, message: string}>}
 */
async function registerUser (userId) {
  const stokenData = await stokenStore.getUserStoken(userId)
  if (!stokenData || Object.keys(stokenData).length === 0) {
    return { ok: false, count: 0, created: 0, updated: 0, failed: [], message: '请先绑定 stoken\n发送【#扫码登录】进行绑定' }
  }

  const accounts = Object.entries(stokenData)

  // 按 stuid 去重：同一米游社账号可能有多个游戏角色（原神+星铁），共用一份签到配置
  const seenStuid = new Set()
  const uniqueAccounts = []
  for (const [uid, st] of accounts) {
    if (!st?.stuid || !st?.stoken) continue
    const key = String(st.stuid)
    if (seenStuid.has(key)) {
      logger?.info(`${SIGNIN_LOG_PREFIX} 跳过重复stuid: QQ=${userId} uid=${uid} stuid=${key}`)
      continue
    }
    seenStuid.add(key)
    uniqueAccounts.push([uid, st])
  }

  // 读取已有配置（stuid → 配置文件），实现增量注册：
  //   stuid 已有配置 → 原地刷新 cookie；stuid 新增 → 新建配置
  const existingConfigs = listUserConfigs(userId).map(cfg => {
    let stuid = null
    try {
      stuid = String(YAML.parse(fs.readFileSync(cfg.path, 'utf8'))?.account?.stuid || '')
    } catch { /* 配置读取失败视为无 stuid */ }
    return { ...cfg, stuid }
  })
  const configByStuid = new Map()
  for (const cfg of existingConfigs) {
    if (cfg.stuid && !configByStuid.has(cfg.stuid)) configByStuid.set(cfg.stuid, cfg)
  }

  let created = 0
  let updated = 0
  const errors = []
  let accountIdx = 0

  for (const [uid, st] of uniqueAccounts) {
    accountIdx++
    const label = `账号${accountIdx}`
    const stuid = String(st.stuid)

    if (!st?.stuid || !st?.stoken) {
      errors.push(`${label} stoken 数据不完整`)
      continue
    }

    const { cookie, stokenInvalid } = await refreshCookie(userId, st)
    if (!cookie) {
      if (stokenInvalid) {
        // stoken 已失效：自动从 stoken 存储清理该账号条目，若已有配置一并删除
        stokenStore.deleteStokenEntry(userId, uid)
        const oldCfg = configByStuid.get(stuid)
        if (oldCfg) {
          deleteUserConfig(userId, oldCfg.n)
          configByStuid.delete(stuid)
        }
        logger?.warn(`${SIGNIN_LOG_PREFIX} 自动清理失效stoken: QQ=${userId} uid=${uid} stuid=${stuid}`)
        errors.push(`${label} sk 已失效，已自动删除，请重新扫码绑定后重新【#注册自动签到】`)
      } else {
        errors.push(`${label} cookie 刷新失败，sk 可能已失效`)
      }
      continue
    }

    const existing = configByStuid.get(stuid)
    try {
      if (existing) {
        // stuid 已有配置：原地刷新 cookie，不新建 n
        refreshUserConfigCookie(existing.path, st, cookie)
        updated++
        logger?.info(`${SIGNIN_LOG_PREFIX} 更新注册: QQ=${userId} n=${existing.n} stuid=${stuid}`)
      } else {
        const n = getNextN(userId)
        writeUserConfig(userId, n, st, cookie)
        created++
        logger?.info(`${SIGNIN_LOG_PREFIX} 新注册: QQ=${userId} n=${n} stuid=${stuid}`)
      }
    } catch (err) {
      errors.push(`${label} 写入配置失败: ${err.message}`)
    }
  }

  // 清理残留：已有配置的 stuid 已不在 stoken 数据中（用户删除过 stoken）→ 删除该配置
  for (const cfg of existingConfigs) {
    if (!cfg.stuid) continue
    if (!seenStuid.has(cfg.stuid) && configByStuid.has(cfg.stuid)) {
      deleteUserConfig(userId, cfg.n)
      logger?.info(`${SIGNIN_LOG_PREFIX} 清理残留配置: QQ=${userId} n=${cfg.n} stuid=${cfg.stuid}（stoken已不存在）`)
    }
  }

  const registered = created + updated
  if (registered === 0) {
    return { ok: false, count: 0, created: 0, updated: 0, failed: errors, message: `注册失败\n${errors.join('\n')}` }
  }

  let msg = `已注册 ${registered} 个账号`
  if (created > 0 && updated > 0) msg = `新增 ${created} 个账号，更新 ${updated} 个账号`
  else if (created > 0) msg = `新增 ${created} 个账号`
  else if (updated > 0) msg = `已更新 ${updated} 个账号`
  if (errors.length > 0) msg += `\n以下账号注册失败:\n${errors.join('\n')}`
  return { ok: true, count: registered, created, updated, failed: errors, message: msg }
}

/**
 * 批量注册群成员（对每个成员执行增量注册：已有账号更新/补新增、残留清理）
 * @param {string[]} memberIds - 群成员 QQ 号列表
 * @returns {Promise<{ok: boolean, total: number, success: number, skipped: number, failed: Array<string>, message: string}>}
 */
async function registerGroupMembers (memberIds, seenGlobal = null) {
  let success = 0
  let skipped = 0
  let noStoken = 0
  const failed = []

  // 去重：同一 QQ 只处理一次；传入 seenGlobal 时跨群去重（#注册所有群签到）
  const localSeen = new Set()
  const uniqueIds = []
  for (const id of memberIds.map(String)) {
    if (localSeen.has(id)) continue
    localSeen.add(id)
    if (seenGlobal) {
      if (seenGlobal.has(id)) continue // 已在别的群处理过
      seenGlobal.add(id)
    }
    uniqueIds.push(id)
  }

  for (const userId of uniqueIds) {
    // 没有绑定 stoken 的成员直接跳过：不发请求、不计失败、不占用随机延迟。
    // 之前一律调 registerUser（ok:false）+ randomDelay，千人群会白等半小时并把所有人计成失败。
    const stokenData = await stokenStore.getUserStoken(userId)
    if (!stokenData || Object.keys(stokenData).length === 0) {
      noStoken++
      continue
    }

    // 增量注册：已有配置的成员会更新 cookie / 补新增账号，无需跳过
    const result = await registerUser(userId)
    if (result.ok) {
      success++
    } else {
      failed.push(String(userId))
    }
    // 随机间隔避免并发 API 调用（只有真正发过请求的成员才需要）
    await randomDelay(1000, 3000)
  }

  skipped = noStoken

  return {
    ok: success > 0,
    total: uniqueIds.length,
    success,
    skipped,
    failed,
    message: `已为 ${success} 个成员注册签到` +
      (noStoken > 0 ? `\n未绑定 stoken ${noStoken} 人（已跳过）` : '') +
      (failed.length > 0 ? `\n失败 ${failed.length} 人` : '')
  }
}

/**
 * 注册机器人所在全部群的成员签到（#注册所有群签到，仅 master）
 * 逐群 getMemberMap → registerGroupMembers，群间随机间隔防限流
 * @returns {Promise<{total: number, groups: Array<{groupId: string, total: number, success: number, failed: Array<string>, skipped: number}>, message: string}>}
 */
async function registerAllGroups () {
  const allGroupIds = Bot.getGroupList?.() || []
  // 过滤特殊会话（如 OneBot 的 stdin 控制台等非数字群号），仅处理真实数字群
  const groupIds = allGroupIds.filter(id => /^\d+$/.test(String(id)))
  const skippedSpecial = allGroupIds.length - groupIds.length
  if (skippedSpecial > 0) {
    logger?.info(`${SIGNIN_LOG_PREFIX} 跳过特殊会话 ${skippedSpecial} 个（非数字群号）`)
  }
  if (groupIds.length === 0) {
    logger?.info(`${SIGNIN_LOG_PREFIX} 无可用群，跳过全群注册`)
    return { total: 0, groups: [], message: '机器人未加入任何群' }
  }

  logger?.info(`${SIGNIN_LOG_PREFIX} 开始全群注册: ${groupIds.length} 个群`)
  const groups = []
  // 跨群去重：同一个人常在多个群，逐群处理会重复换票（每个 QQ 只注册一次）
  const seenGlobal = new Set()

  for (const groupId of groupIds) {
    let memberIds = []
    try {
      const group = Bot.pickGroup(groupId)
      const memberMap = await group.getMemberMap()
      memberIds = [...memberMap.keys()].filter(id => String(id) !== String(Bot.uin))
    } catch (err) {
      logger?.warn(`${SIGNIN_LOG_PREFIX} 获取群成员失败 group=${groupId}: ${err.message}`)
      groups.push({ groupId: String(groupId), total: 0, success: 0, failed: [], skipped: 0, error: '获取群成员失败' })
      continue
    }

    const result = await registerGroupMembers(memberIds, seenGlobal)
    groups.push({
      groupId: String(groupId),
      total: result.total,
      success: result.success,
      failed: result.failed,
      skipped: result.skipped
    })
    await randomDelay(2000, 5000)
  }

  const totalMembers = groups.reduce((s, g) => s + g.total, 0)
  const totalSuccess = groups.reduce((s, g) => s + g.success, 0)
  return {
    total: totalMembers,
    groups,
    message: `全群注册完成: ${groups.length} 个群，${totalSuccess}/${totalMembers} 成员注册成功`
  }
}

// ==================== 签到执行 ====================

/**
 * 为单个 QQ 执行签到（所有 _n 配置文件）
 * @param {string} userId - QQ 号
 * @param {boolean} isAuto - 是否自动签到（影响通知方式）
 * @returns {Promise<{ok: boolean, results: Array, message: string}>}
 */
async function signinForUser (userId, isAuto = false) {
  const configs = listUserConfigs(userId)
  if (configs.length === 0) {
    return { ok: false, results: [], message: `用户=${userId}: 未注册签到` }
  }

  const signinCfg = getSigninConfig()
  const stokenData = await stokenStore.getUserStoken(userId)
  const results = []

  for (const cfg of configs) {
    // 过码重试循环
    let lastResult = null
    for (let retry = 0; retry <= signinCfg.captchaRetries; retry++) {
      if (retry > 0) {
        logger?.info(
          `${SIGNIN_LOG_PREFIX} 过码重试: QQ=${userId} n=${cfg.n} 第${retry}次`
        )
      }

      const bridge = new CaptchaBridge()
      lastResult = await runSingleSignin({
        configPath: cfg.path,
        userId,
        profileN: cfg.n,
        captchaBridge: bridge
      })

      // statusCode 3 表示触发过码需要重试
      if (lastResult.statusCode !== 3) break
    }

    // cookie 过期/失效才刷新：先按现有 cookie 签到，命中失效再刷新并重跑一次
    if (isCookieExpiredResult(lastResult)) {
      const refreshed = await refreshConfigCookie(userId, cfg, stokenData)
      if (refreshed) {
        logger?.info(`${SIGNIN_LOG_PREFIX} cookie已失效，已刷新并重试签到: QQ=${userId} n=${cfg.n}`)
        const bridge = new CaptchaBridge()
        lastResult = await runSingleSignin({
          configPath: cfg.path,
          userId,
          profileN: cfg.n,
          captchaBridge: bridge
        })
      }
    }

    results.push({
      userId,
      n: cfg.n,
      ...lastResult
    })

    // 多配置文件间加随机延迟
    if (configs.length > 1) {
      await randomDelay(2000, 5000)
    }
  }

  const allOk = results.every(r => r.ok)
  const msg = formatUserSigninResult(userId, results)

  return { ok: allOk, results, message: msg }
}

/**
 * 为所有注册用户执行签到
 * @param {boolean} isAuto - 是否自动签到
 * @param {function} onProgress - 进度回调 ({userId, ok, message})
 * @returns {Promise<{total: number, success: number, details: Array}>}
 */
async function signinForAll (isAuto = true, onProgress) {
  const qqList = listAllRegisteredQQ()
  if (qqList.length === 0) {
    return { total: 0, success: 0, details: [] }
  }

  let success = 0
  const details = []

  for (const userId of qqList) {
    const result = await signinForUser(userId, isAuto)
    const userOk = result.results.every(r => r.ok)
    if (userOk) success++

    details.push({ userId, ...result })

    if (onProgress) {
      await onProgress({ userId, ok: userOk, message: result.message })
    }

    // 用户间随机延迟 3-10 秒
    await randomDelay(3000, 10000)
  }

  return {
    total: qqList.length,
    success,
    details
  }
}

// ==================== Cookie 刷新 ====================

/**
 * 刷新指定 QQ 的所有签到配置文件的 cookie
 * @param {string} userId - QQ 号
 * @returns {Promise<{ok: boolean, count: number, message: string, failed: Array<{n: number, reason: string}>}>}
 */
async function refreshUserCookies (userId) {
  const stokenData = await stokenStore.getUserStoken(userId)
  if (!stokenData || Object.keys(stokenData).length === 0) {
    return { ok: false, count: 0, message: '请先绑定 stoken', failed: [{ n: '—', reason: '未绑定 stoken，没有可刷新的账号' }] }
  }

  const configs = listUserConfigs(userId)
  if (configs.length === 0) {
    return { ok: false, count: 0, message: '未注册签到，请先发送【#注册自动签到】', failed: [{ n: '—', reason: '未注册签到，没有可刷新的账号' }] }
  }

  let refreshed = 0
  const failed = []

  for (const cfg of configs) {
    // 从配置文件中读取 stuid 匹配 stoken
    try {
      const cfgData = fs.existsSync(cfg.path)
        ? YAML.parse(fs.readFileSync(cfg.path, 'utf8'))
        : null

      if (!cfgData?.account?.stuid) {
        failed.push({ n: cfg.n, reason: '配置文件异常' })
        continue
      }

      const stuid = String(cfgData.account.stuid)
      // 在 stokenData 中匹配 stuid
      const st = Object.values(stokenData).find(
        s => String(s?.stuid) === stuid
      )

      if (!st) {
        failed.push({ n: cfg.n, reason: '未找到匹配的 stoken' })
        continue
      }

      const { cookie, stokenInvalid } = await refreshCookie(userId, st)
      if (!cookie) {
        if (stokenInvalid) {
          // sk（stoken）已失效：自动删除该签到配置文件，避免每日自动刷新/签到持续失败空转
          deleteUserConfig(userId, cfg.n)
          logger?.warn(`${SIGNIN_LOG_PREFIX} 自动删除失效sk配置: QQ=${userId} n=${cfg.n} stuid=${stuid} (stoken失效)`)
          failed.push({ n: cfg.n, reason: 'sk 已失效，已自动删除签到配置，请重新扫码绑定后重新【#注册自动签到】' })
        } else {
          failed.push({ n: cfg.n, reason: 'cookie 刷新失败' })
        }
        continue
      }

      refreshUserConfigCookie(cfg.path, st, cookie)
      refreshed++
      logger?.info(`${SIGNIN_LOG_PREFIX} 刷新cookie成功: QQ=${userId} n=${cfg.n}`)
    } catch (err) {
      failed.push({ n: cfg.n, reason: err.message })
    }
  }

  if (refreshed === 0) {
    return {
      ok: false, count: 0, failed,
      message: '刷新失败\n' + failed.map(f => `账号${f.n} ${f.reason}`).join('\n')
    }
  }

  let msg = `已刷新 ${refreshed} 个账号的 cookie`
  if (failed.length > 0) msg += '\n失败:\n' + failed.map(f => `账号${f.n} ${f.reason}`).join('\n')
  return { ok: true, count: refreshed, failed, message: msg }
}

// ==================== 删除签到/删除stoken ====================

/**
 * 删除指定 QQ 的所有签到配置文件（#删除签到）
 * @param {string} userId - QQ 号
 * @returns {{ok: boolean, count: number, message: string}}
 */
async function deleteUserSigninConfigs (userId) {
  const configs = listUserConfigs(userId)
  if (configs.length === 0) {
    return { ok: false, count: 0, message: '未注册签到，无需删除' }
  }
  const deleted = deleteUserConfigs(userId)
  logger?.info(`${SIGNIN_LOG_PREFIX} 删除签到配置: QQ=${userId} 共${deleted}个`)
  return {
    ok: true,
    count: deleted,
    message: `已删除 ${deleted} 个签到配置\n如需继续签到请重新发送【#注册自动签到】`
  }
}

/**
 * 删除指定 QQ 的全部 stoken（#删除stoken）
 * 遍历 stoken 文件所有条目逐个删除（同 stoken 合并删除），文件清空后删除文件本身；
 * 同时删除该用户的签到配置——配置文件内含 cookie/stoken 明文副本，
 * 只清 stoken 会让自动签到继续使用副本，凭据实际未被删除
 * @param {string} userId - QQ 号
 * @returns {{ok: boolean, count: number, configCount: number, message: string}}
 */
async function deleteUserStoken (userId) {
  const stokenData = await stokenStore.getUserStoken(userId)
  const uids = Object.keys(stokenData)
  if (uids.length === 0) {
    return { ok: false, count: 0, configCount: 0, message: '未绑定 stoken\n如需清除签到配置请发送【#删除签到】' }
  }

  // deleteStokenEntry 一次调用会连带删除同 stoken 的多个游戏角色条目，
  // 按其返回值累加会少报，故按删除前后的条目数差统计
  const beforeCount = uids.length
  for (const uid of uids) {
    stokenStore.deleteStokenEntry(userId, uid)
  }
  const deleted = Math.max(0, beforeCount - Object.keys(await stokenStore.getUserStoken(userId)).length)

  const configCount = deleteUserConfigs(userId)

  logger?.info(`${SIGNIN_LOG_PREFIX} 删除stoken: QQ=${userId} 删除${deleted}个条目、${configCount}个签到配置`)
  const lines = [`已删除 ${deleted} 个 stoken 条目`]
  if (configCount > 0) lines.push(`已同时删除 ${configCount} 个签到配置（含 cookie/stoken 副本）`)
  lines.push('如需继续签到，请重新发送【#扫码登录】绑定后重新【#注册自动签到】')
  return { ok: true, count: deleted, configCount, message: lines.join('\n') }
}

/**
 * 汇总批量刷新的用户级结果（纯函数，便于回归测试）
 *
 * 用户级口径：账号全部成功 = 成功；部分账号成功 = 部分成功；无账号成功 = 失败。
 * 部分成功的用户**同时**计入失败明细——否则「有账号刷新成功」会让其余账号的失败被丢掉，
 * 配置已被自动删除的用户在报告里完全消失（见第三轮 P2-4）
 * @param {Array<{userId: string, ok: boolean, failed?: Array<{n: number, reason: string}>}>} results
 * @returns {{total: number, success: number, partial: number, fullFail: number, failedUsers: Array<{userId: string, ok: boolean, failed: Array}>}}
 */
function summarizeCookieRefresh (results = []) {
  let success = 0
  let partial = 0
  const failedUsers = []

  for (const r of results) {
    const failed = Array.isArray(r?.failed) ? r.failed : []
    // 成功必须是「ok 为真且没有失败账号」：ok:false 而 failed 为空（如「未绑定 stoken」
    // 「未注册签到」这类根本没刷新的情况）只看 failed.length 会被算成全部成功（第四轮 #6）
    if (r?.ok === true && failed.length === 0) {
      success++
      continue
    }
    const detail = failed.length ? failed : [{ n: '—', reason: String(r?.message || '刷新失败') }]
    if (r?.ok === true) partial++
    failedUsers.push({ userId: String(r?.userId ?? ''), ok: !!r?.ok, failed: detail })
  }

  return { total: results.length, success, partial, fullFail: failedUsers.length - partial, failedUsers }
}

/**
 * 刷新所有已注册用户的签到 cookie
 * 每日 4:30 自动执行，确保 5:00 签到前 cookie 有效
 * @returns {Promise<{total: number, success: number, partial: number, fullFail: number, failedUsers: Array<{userId: string, ok: boolean, failed: Array<{n: number, reason: string}>}>, message: string}>}
 */
async function refreshAllUserCookies () {
  const qqList = listAllRegisteredQQ()
  if (qqList.length === 0) {
    logger?.info(`${SIGNIN_LOG_PREFIX} 无已注册用户，跳过刷新`)
    return { total: 0, success: 0, partial: 0, fullFail: 0, failedUsers: [], message: '无已注册用户' }
  }

  logger?.info(`${SIGNIN_LOG_PREFIX} 开始批量刷新cookie: ${qqList.length} 个用户`)
  const results = []

  for (const userId of qqList) {
    results.push({ userId, ...(await refreshUserCookies(userId)) })
    await randomDelay(2000, 5000)
  }

  const { total, success, partial, fullFail, failedUsers } = summarizeCookieRefresh(results)

  logger?.info(
    `${SIGNIN_LOG_PREFIX} 批量刷新cookie完成: 全部成功 ${success}/${total}，部分成功 ${partial}，失败 ${fullFail}`
  )

  const parts = [`刷新完成: 全部成功 ${success}/${total}`]
  if (partial > 0) parts.push(`部分成功 ${partial}`)
  if (fullFail > 0) parts.push(`失败 ${fullFail}`)
  const detail = failedUsers.length > 0
    ? `\n失败明细:\n${failedUsers.map(u => `用户=${u.userId}${u.ok ? '（部分成功）' : ''}: ${u.failed.map(f => `账号${f.n} ${f.reason}`).join('; ')}`).join('\n')}`
    : ''

  return {
    total,
    success,
    partial,
    fullFail,
    failedUsers,
    message: parts.join(' / ') + detail
  }
}

// ==================== 环境初始化 ====================

/**
 * 安装 MihoyoBBSTools Python 依赖（自动处理常见失败并透出真实错误）
 *
 * 重试链：
 *  1. 普通 pip install
 *  2. pip 缺失（No module named pip）→ 先 ensurepip --upgrade 再重装
 *  3. 系统 Python 受 PEP 668 保护（externally-managed-environment）→ 加 --break-system-packages 重装
 *  4. 连接 PyPI 失败 → 切换清华镜像重装
 * 全部失败时返回最终输出尾部（不吞 stderr），供用户定位问题
 *
 * @param {string} pythonCmd - Python 命令
 * @param {string} reqPath - requirements.txt 路径
 * @returns {{ok: boolean, notes: string[], error?: string}} notes 为重试动作说明，error 为失败输出尾部
 */
function installPythonDeps (pythonCmd, reqPath) {
  const notes = []

  /** 执行 pip install，返回输出（错误时合并 stdout/stderr/message，不吞 stderr） */
  const run = (extraArgs = '') => {
    const cmd = `"${pythonCmd}" -m pip install ${extraArgs}-r "${reqPath}"`
    try {
      execSync(cmd, { encoding: 'utf8', timeout: 120000, windowsHide: true })
      return { ok: true, output: '' }
    } catch (err) {
      return { ok: false, output: `${err.stdout || ''}${err.stderr || ''}${err.message || ''}` }
    }
  }

  let attempt = run()
  if (attempt.ok) return { ok: true, notes }
  let output = attempt.output

  // pip 缺失（部分发行版 python3 默认不带 pip）：用 Python 自带 ensurepip 恢复后重装
  if (/No module named pip/.test(output)) {
    notes.push('未检测到 pip，已执行 ensurepip --upgrade 后重试')
    try {
      execSync(`"${pythonCmd}" -m ensurepip --upgrade`, {
        encoding: 'utf8', timeout: 60000, windowsHide: true
      })
      attempt = run()
      if (attempt.ok) return { ok: true, notes }
      output = attempt.output
    } catch {
      notes.push('请在 Linux 服务器终端中手动执行【sudo apt update && sudo apt install -y python3-pip】安装 python3-pip 后再重试')
    }
  }

  // PEP 668（Debian 12+ / Ubuntu 23.04+ 系统 Python 禁止 pip 写入系统环境）
  if (/externally-managed-environment/.test(output)) {
    notes.push('系统 Python 受 PEP 668 保护，已改用 --break-system-packages 重试')
    attempt = run('--break-system-packages ')
    if (attempt.ok) return { ok: true, notes }
    output = attempt.output
  }

  // 连接 PyPI 失败（国内服务器常见）：切换清华镜像重试
  if (/could not reach|could not fetch|timed ?out|connection (refused|reset|error)|getaddrinfo|temporary failure|\[errno 111\]/i.test(output)) {
    notes.push('连接 PyPI 失败，已切换清华镜像重试')
    attempt = run('-i https://pypi.tuna.tsinghua.edu.cn/simple ')
    if (attempt.ok) return { ok: true, notes }
    output = attempt.output
  }

  return { ok: false, notes, error: output.slice(-800) }
}

/**
 * 初始化签到环境
 * @returns {Promise<{ok: boolean, message: string}>}
 */
async function initEnvironment () {
  const signinCfg = getSigninConfig()
  const pythonCmd = signinCfg.pythonCommand
  const parts = []

  // 1. 检查 Python
  try {
    const pyVer = execSync(`"${pythonCmd}" --version 2>&1`, {
      encoding: 'utf8', timeout: 10000, windowsHide: true
    }).trim()
    parts.push(`Python: ${pyVer}`)
  } catch {
    return {
      ok: false,
      message: `Python 不可用\n命令: ${pythonCmd}\n请在锅巴后台配置 signin.pythonCommand`
    }
  }

  // 2. 拉取 MihoyoBBSTools 子模块
  try {
    const submodulePath = 'tool/MihoyoBBSTools'
    // 只检出父仓库钉住的 commit，不跟上游 master：指针由本仓库维护，
    // 同一版本拿到的 Python 侧代码因此固定，上游 master 变动不会改变已发布版本的行为
    execSync(`git submodule update --init -- ${submodulePath}`, {
      encoding: 'utf8', cwd: pluginRoot, timeout: 60000, windowsHide: true
    })
    parts.push('子模块 MihoyoBBSTools 已就绪')
  } catch (err) {
    parts.push(`子模块更新警告: ${err.message}`)
  }

  // 3. 安装 Python 依赖（自动处理 pip 缺失 / PEP 668 / 网络镜像，失败透出真实错误）
  let depOk = true
  const reqPath = `${pluginRoot}/tool/MihoyoBBSTools/MihoyoBBSTools/requirements.txt`
  if (!fs.existsSync(reqPath)) {
    depOk = false
    parts.push('依赖安装未通过: 未找到 requirements.txt（子模块拉取可能失败，请检查网络后重试）')
  } else {
    const depRes = installPythonDeps(pythonCmd, reqPath)
    if (depRes.ok) {
      parts.push(`Python 依赖安装完成${depRes.notes.length ? `（${depRes.notes.join('；')}）` : ''}`)
    } else {
      depOk = false
      parts.push(
        `依赖安装未通过\n${depRes.notes.join('\n')}${depRes.notes.length ? '\n' : ''}错误输出(尾部):\n${depRes.error}`
      )
    }
  }

  // 4. 确保 MihoyoBBSTools config 目录存在（0700，含账号凭据）
  const BBS_TOOLS_CONFIG_DIR = path.join(pluginRoot, 'tool', 'MihoyoBBSTools', 'MihoyoBBSTools', 'config')
  if (!fs.existsSync(BBS_TOOLS_CONFIG_DIR)) {
    fs.mkdirSync(BBS_TOOLS_CONFIG_DIR, { recursive: true, mode: 0o700 })
    parts.push('签到配置目录已创建')
  }

  return { ok: depOk, message: parts.join('\n') }
}

// ==================== 状态查询 ====================

/**
 * 获取用户签到状态
 * @param {string} userId - QQ 号
 * @returns {Promise<{bound: boolean, profiles: Array, message: string}>}
 */
/**
 * 解析单个签到配置文件里的开关状态
 *
 * 之前用 `raw.includes('genshin:') && raw.includes('checkin: true')` 判断，必然全是 true：
 * 各游戏键在 cn / os 下都存在，而 `mihoyobbs` 段本身就带 `checkin: true`。
 *
 * @param {string} raw - `{qq}_n.yaml` 的文本
 * @returns {{genshin: boolean, sr: boolean, zzz: boolean, bbs: boolean}}
 */
function parseSigninSwitches (raw) {
  let cfg = {}
  try { cfg = YAML.parse(raw) || {} } catch { return { genshin: false, sr: false, zzz: false, bbs: false } }
  const cn = cfg.games?.cn || {}
  const os = cfg.games?.os || {}
  // 国服默认视为开启（模板里是 true），国际服必须显式打开总开关
  const cnOn = cn.enable !== false
  const osOn = os.enable === true
  const on = (game) => (cnOn && cn[game]?.checkin === true) || (osOn && os[game]?.checkin === true)
  const bbs = cfg.mihoyobbs || {}
  return {
    genshin: on('genshin'),
    sr: on('honkai_sr'),
    zzz: on('zzz'),
    bbs: bbs.enable === true && bbs.checkin === true
  }
}

async function getSigninStatus (userId) {
  const stokenData = await stokenStore.getUserStoken(userId)
  const hasStoken = stokenData && Object.keys(stokenData).length > 0

  const configs = listUserConfigs(userId)
  const profiles = []

  for (const cfg of configs) {
    try {
      const sw = parseSigninSwitches(fs.readFileSync(cfg.path, 'utf8'))
      profiles.push({
        n: cfg.n,
        games: { genshin: sw.genshin, sr: sw.sr, zzz: sw.zzz },
        bbs: sw.bbs
      })
    } catch {
      profiles.push({ n: cfg.n, games: {}, bbs: false })
    }
  }

  let msg = ''
  if (!hasStoken) {
    msg = '尚未绑定 stoken\n发送【#扫码登录】进行绑定'
  } else if (profiles.length === 0) {
    msg = `已绑定 ${Object.keys(stokenData).length} 个米游社账号\n尚未注册签到，发送【#注册自动签到】`
  } else {
    msg = `已绑定 ${Object.keys(stokenData).length} 个账号，已注册 ${profiles.length} 个签到配置`
    for (const p of profiles) {
      const games = []
      if (p.games.genshin) games.push('原神')
      if (p.games.sr) games.push('星铁')
      if (p.games.zzz) games.push('绝区零')
      msg += `\n  #${p.n}: ${games.join('/') || '无游戏'} ${p.bbs ? '+社区' : ''}`
    }
  }

  return { bound: hasStoken, profiles, message: msg }
}

// ==================== 格式化 ====================

/**
 * 格式化单个用户的签到结果
 * @param {string} userId - QQ 号
 * @param {Array} results - 签到结果数组
 * @returns {string}
 */
function formatUserSigninResult (userId, results) {
  const okCount = results.filter(r => r.ok).length
  const failCount = results.filter(r => !r.ok).length
  let msg = `签到完成: 成功 ${okCount} 个账号`
  if (failCount > 0) msg += ` / 失败 ${failCount} 个账号`

  for (const r of results) {
    if (r.ok) continue
    const text = `${r.message || ''} ${r.error || ''}`
    const hint = /Stoken\s*已?失效|StokenError|cookie require mid/i.test(text)
      ? '（stoken 不可用或缺少 mid，请重新【#扫码登录】后重新【#注册自动签到】）'
      : ''
    msg += `\n账号${r.n}: ${r.message || '未知错误'}${hint}`
  }
  return msg
}

/**
 * 构建自动签到汇总报告（结构化：头部统计 + 失败用户分组 + 成功账号明细）
 * @param {{total: number, success: number, details: Array}} summary
 * @returns {{header: string, failedUsers: Array<{qq: string, lines: string[]}>, successUsers: Array<{qq: string, lines: string[]}>}}
 */
function buildSigninReport (summary) {
  if (summary.total === 0) return { header: '没有已注册的签到用户', failedUsers: [], successUsers: [] }

  const failedUsers = summary.details
    .filter(d => d.results?.some(r => !r.ok))
    .map(d => ({
      qq: String(d.userId),
      lines: (d.results || [])
        .filter(r => !r.ok)
        .map(r => `账号${r.n}: ${r.message || '未知错误'}`)
    }))

  // 成功账号的实际签到内容（依赖库仅在成功时输出天数与奖励），供主人核对
  const successUsers = summary.details
    .map(d => ({
      qq: String(d.userId),
      lines: (d.results || [])
        .filter(r => r.ok)
        .map(r => `账号${r.n}: ${r.message || '完成'}`)
    }))
    .filter(u => u.lines.length > 0)

  return {
    header: `--- 自动签到报告 ---\n签到成功: ${summary.success}/${summary.total} 用户\n签到失败: ${failedUsers.length}/${summary.total} 用户`,
    failedUsers,
    successUsers
  }
}

/**
 * 格式化全部签到汇总报告（兼容旧文本调用）
 * @param {{total: number, success: number, details: Array}} summary
 * @returns {string}
 */
function formatSummaryReport (summary) {
  const { header, failedUsers } = buildSigninReport(summary)
  let msg = header
  for (const u of failedUsers) {
    msg += `\n用户:${u.qq}\n${u.lines.join('\n')}`
  }
  return msg
}

/**
 * 构建自动刷新Cookie汇总报告
 *
 * 用户级口径分三档展示；部分成功的用户同样列出其失败账号（否则这些账号的失败与
 * 「配置已自动删除、需重新扫码绑定」的提示都不会出现在报告里）
 * @param {{total: number, success: number, partial?: number, fullFail?: number, failedUsers: Array<{userId: string, ok?: boolean, failed: Array<{n: number, reason: string}>}>}} result
 * @returns {{header: string, failedUsers: Array<{qq: string, lines: string[]}>}}
 */
function buildRefreshReport (result) {
  if (result.total === 0) return { header: '无已注册用户，未执行刷新', failedUsers: [] }

  const failedUsers = (result.failedUsers || []).map(u => ({
    qq: String(u.userId),
    lines: [
      ...(u.ok ? ['（部分账号刷新成功）'] : []),
      ...(u.failed || []).map(f => `账号${f.n} ${f.reason}`)
    ]
  }))

  const rawUsers = result.failedUsers || []
  const partial = result.partial ?? rawUsers.filter(u => u.ok).length
  const fullFail = result.fullFail ?? (rawUsers.length - partial)

  const headerLines = [
    '--- 自动刷新Cookie报告 ---',
    `全部成功: ${result.success}/${result.total} 用户`
  ]
  if (partial > 0 || fullFail > 0) {
    headerLines.push(`部分成功: ${partial}/${result.total} 用户`, `失败: ${fullFail}/${result.total} 用户`)
  }

  return { header: headerLines.join('\n'), failedUsers }
}

// ==================== 并发锁 ====================

/**
 * 批量任务锁与单用户锁分开的原因：
 *
 * 以前只有一把全局布尔，定时自动签到与**任何**用户命令互斥。只要锁被占着
 * （例如某个群管跑一次 `#注册本群签到`，千人群要半小时），当天的自动签到就只打一条
 * warn 直接返回，整天不再执行。现在：
 * - 批量任务（定时签到 / 全部签到 / 全群注册 / 定时刷新）共用**批量锁**，互相排队；
 * - 单用户命令（#签到 / #注册自动签到 / #刷新自动签到 / #删除…）按 QQ 各持一把锁，
 *   不同用户互不影响；
 * - 批量任务在跑时单用户命令让路（提示稍后再试），反过来不成立。
 */
let _batchRunning = false
const _userLocks = new Set()

function isBatchRunning () { return _batchRunning }

/** 原子获取批量任务锁（检查+设置之间无 await） */
function tryAcquireBatchLock () {
  if (_batchRunning) return false
  _batchRunning = true
  return true
}

function releaseBatchLock () { _batchRunning = false }

/**
 * 批量任务排队等锁：定时任务拿不到锁时等待，而不是整天跳过
 * @param {number} [waitMs] 最长等待时间
 * @param {number} [pollMs] 轮询间隔
 * @returns {Promise<boolean>} 是否拿到锁
 */
async function acquireBatchLockWaiting (waitMs = 10 * 60 * 1000, pollMs = 5000) {
  const deadline = Date.now() + waitMs
  while (Date.now() < deadline) {
    if (tryAcquireBatchLock()) return true
    await new Promise(resolve => setTimeout(resolve, pollMs))
  }
  return tryAcquireBatchLock()
}

/** 单用户锁：同一 QQ 的同一条命令不重入；批量任务在跑时让路 */
function tryAcquireUserLock (userId) {
  const key = String(userId)
  if (_batchRunning) return false
  if (_userLocks.has(key)) return false
  _userLocks.add(key)
  return true
}

function releaseUserLock (userId) { _userLocks.delete(String(userId)) }

export {
  SIGNIN_LOG_PREFIX,
  refreshCookie,
  registerUser,
  registerGroupMembers,
  registerAllGroups,
  signinForUser,
  signinForAll,
  refreshUserCookies,
  refreshAllUserCookies,
  summarizeCookieRefresh,
  deleteUserSigninConfigs,
  deleteUserStoken,
  initEnvironment,
  getSigninStatus,
  parseSigninSwitches,
  formatUserSigninResult,
  formatSummaryReport,
  buildSigninReport,
  buildRefreshReport,
  isBatchRunning,
  tryAcquireBatchLock,
  releaseBatchLock,
  acquireBatchLockWaiting,
  tryAcquireUserLock,
  releaseUserLock
}
