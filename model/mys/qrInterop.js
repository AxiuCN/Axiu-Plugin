/**
 * 扫码互操作：把「别人扫码后广播出来的登录结果」落成 Axiu 自己的数据
 *
 * 广播内容有两类，来源可能是 TRSS-Plugin（`Apps/miHoYoLogin.js`）或用户手动粘贴：
 *   1. `stoken=…;stuid=…;mid=…` —— 需要先换票（dst=2 拿 ltoken、dst=4 拿 cookie_token）才能建 CK
 *   2. 直接是 cookie 串 —— 可能只有 `*_v2` 字段（TRSS 的 v2 分支），要先归一化再绑
 *
 * 全程静默：不发任何回执，失败只记日志（调用方是广播事件，回复只会刷屏）。
 */
import QrUser from '../qrUser.js'
import { getServer } from './passportUtils.js'
import { buildV2Cookie } from '../../components/mysCookie.js'
import { bindCk, credentialAccount, prepareBinding } from './ckBind.js'
import { LOG_PREFIX } from '../../components/constants.js'

/**
 * 解析 cookie / stoken 串为键值表
 * @param {string} raw
 * @returns {Map<string,string>}
 */
export function parsePairs (raw) {
  const map = new Map()
  for (const part of String(raw || '').split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const key = part.slice(0, idx).trim()
    const value = part.slice(idx + 1).trim()
    if (key && value) map.set(key, value)
  }
  return map
}

/**
 * 从键值表取第一个非空字段
 * @param {Map<string,string>} map
 * @param {string[]} keys
 * @returns {string}
 */
function pick (map, keys) {
  for (const key of keys) {
    const value = map.get(key)
    if (value) return value
  }
  return ''
}

/** 从原始串解析凭据（cookie 的 `*_v2` 字段优先，兼容旧别名）
 *  @param {string} raw 消息原文
 *  @returns {{kind: 'stoken'|'cookie'|null, stoken: string, stuid: string, ltoken: string, cookieToken: string, mid: string}}
 */
export function parseCredential (raw) {
  const stuid = credentialAccount(raw)
  const map = parsePairs(raw)
  const stoken = pick(map, ['stoken', 'stoken_v2'])
  const cookieToken = pick(map, ['cookie_token_v2', 'cookie_token'])
  const ltoken = pick(map, ['ltoken_v2', 'ltoken'])
  const mid = pick(map, ['mid', 'ltmid_v2', 'ltmid'])
  return {
    kind: stuid && stoken ? 'stoken' : (stuid && cookieToken ? 'cookie' : null),
    stoken,
    stuid,
    ltoken,
    cookieToken,
    mid
  }
}

/**
 * 绑定一条 `stoken=…` 串：换票 → 建 CK → 查角色并保存 stoken
 * @param {object} e 事件对象
 * @param {string} raw 原始消息
 * @returns {Promise<boolean>} 是否绑定成功
 */
export async function bindFromStoken (e, raw) {
  const { stoken: token, stuid, mid } = parseCredential(raw)

  if (!token || !stuid) return false
  if (!token.startsWith('v2_')) {
    logger?.warn(`${LOG_PREFIX} [interop] stoken 不是 v2_ 格式，跳过绑定`)
    return false
  }
  if (!mid) {
    logger?.warn(`${LOG_PREFIX} [interop] stoken 缺少 mid，无法换票，跳过绑定`)
    return false
  }

  e.uid = stuid
  e.region = getServer(stuid)

  const candidate = await prepareBinding(stuid)
  const user = new QrUser(e)
  const ex2 = await user.getData('exchange', { token, mid, dstTokenType: 2 }, false)
  const ex4 = await user.getData('exchange', { token, mid, dstTokenType: 4 }, false)
  const ltoken = ex2?.data?.token?.token
  const cookieToken = ex4?.data?.token?.token
  if (!ltoken || !cookieToken) {
    logger?.warn(`${LOG_PREFIX} [interop] stoken 换票失败（ltoken=${Boolean(ltoken)} cookie=${Boolean(cookieToken)}）`)
    return false
  }

  // seachUid 靠 e.sk 取账号信息，换到的 ltoken 一并写入，避免再走已废弃的 getLTokenBySToken
  e.sk = new Map([['stuid', stuid], ['stoken', token], ['ltoken', ltoken], ['mid', mid]])

  const cookie = buildV2Cookie({ stuid, mid, ltoken, cookieToken })
  const { binding } = await bindCk(e, cookie, { candidate })
  return user.seachUid({ data: { cookie_token: cookieToken } }, binding)
}

/**
 * 绑定一条 cookie 串（可能只有 `*_v2` 字段）
 * @param {object} e 事件对象
 * @param {string} raw 原始消息
 * @returns {Promise<boolean>} 是否绑定成功
 */
export async function bindFromCookie (e, raw) {
  const { stuid, ltoken, cookieToken, mid } = parseCredential(raw)

  if (!stuid || !cookieToken) return false

  // 有 ltoken 就重建成 v2 全量 cookie；只有 cookie_token 时保留原串
  const cookie = ltoken ? buildV2Cookie({ stuid, mid, ltoken, cookieToken }) : raw

  await bindCk(e, cookie)
  return true
}
