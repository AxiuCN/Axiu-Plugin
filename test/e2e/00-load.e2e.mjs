/** 00 · 插件加载 —— 全部 app 必须载入成功
 *
 * 这是整套 e2e 里最便宜也最值钱的一条：ESM 相对路径、Node 24/26 的差异、
 * 两平台路径大小写，都会在这一步直接炸出来。
 * app 清单从 测试框架中插件的 apps/ 现读，新增 app 自动纳入，不维护白名单。
 */
import fs from 'node:fs'
import path from 'node:path'

export const meta = { name: '插件加载', timeout: 120000 }

/** 日志里的 ANSI 颜色码：index.js 用 logger.red(name) 拼过名字，不去掉会匹配不到 */
const ANSI = new RegExp(String.fromCharCode(27) + '\\[[0-9;]*m', 'g')

export default async function ({ framework }) {
  const appsDir = path.join(framework.root, 'plugins/Axiu-Plugin/apps')
  if (!appsDir || !fs.existsSync(appsDir)) {
    throw new Error('测试框架中缺少插件 apps 目录')
  }
  const apps = fs.readdirSync(appsDir)
    .filter(file => file.endsWith('.js'))
    .map(file => file.slice(0, -3))

  await framework.waitForLog(/Axiu-Plugin载入成功/, 90000)

  const logs = framework.logs().replace(ANSI, '')
  const failed = apps.filter(name => logs.includes('载入插件错误：' + name))
  if (failed.length) {
    const lines = logs.split('\n').filter(line => line.includes('载入插件错误：'))
    throw new Error('有 app 载入失败：' + failed.join('、') + '\n' + lines.join('\n').slice(0, 1500))
  }
}
