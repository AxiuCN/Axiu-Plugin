/**
 * e2e 公共常量与小工具
 *
 * 本文件不是场景（只有 *.e2e.mjs 会被公共 runner 发现），可以放共用代码。
 */

/** profile.mjs 里声明的测试群与身份，必须与之一致 */
export const GROUP = '200000001'
export const MEMBER = '10000003'
export const MASTER = '10000002'

/**
 * 断言回复里至少有一个图片段
 * 只断言「出图了」，不断言像素 / 字体 / 颜色——三平台 Chrome 与字体本来就不同
 * @param {object} reply peer 返回的回复记录
 * @param {string} label 失败时显示的命令
 */
export function assertImage (reply, label) {
  const segments = reply?.segments || []
  if (segments.some(segment => segment.type === 'image')) return
  const text = String(reply?.text || '').slice(0, 300)
  throw new Error(label + '：没有收到图片段，实际回复「' + text + '」')
}

/**
 * 断言回复文本包含指定片段（失败时把原文打出来，便于看是哪一步不一致）
 * @param {object} reply peer 返回的回复记录
 * @param {string} fragment 期望出现的片段
 * @param {string} label 失败时显示的断言含义
 */
export function assertText (reply, fragment, label) {
  const text = String(reply?.text || '')
  if (text.includes(fragment)) return
  throw new Error(label + '：回复里没有「' + fragment + '」，实际「' + text.slice(0, 300) + '」')
}
