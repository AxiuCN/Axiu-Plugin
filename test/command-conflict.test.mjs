/**
 * 指令边界：云游戏授权不得吞掉普通扫码登录
 *
 * 两个 app 同为 priority -10000，谁的正则先命中谁处理。云游戏授权一旦把
 * #扫码登录 / #登录 也算进去，stoken 体系（apps/qrLogin.js）就永远收不到命令。
 */
import fs from 'node:fs'
import { checker, importMod, installFrameworkStubs, mod } from './_helper.mjs'

const { check, finish } = checker()
installFrameworkStubs()

/** 从 app 源码里取第一条 rule 的正则字符串 */
function regOf (relPath) {
  const src = fs.readFileSync(mod(relPath), 'utf8')
  const m = /reg:\s*'([^']+)'/.exec(src)
  if (!m) throw new Error('未找到 reg: ' + relPath)
  return new RegExp(m[1])
}

const cloud = regOf('apps/cloudQr.js')
const qr = regOf('apps/qrLogin.js')

console.log('=== 云游戏授权不吃普通扫码指令 ===')
for (const cmd of ['#扫码登录', '#扫码登陆', '#扫码绑定', '#登录', '#刷新ck']) {
  check('云游戏不匹配 ' + cmd, !cloud.test(cmd), cmd)
}

console.log('=== 普通扫码登录仍归 qrLogin ===')
for (const cmd of ['#扫码登录', '#扫码登陆', '#米游社登录', '#登录米游社']) {
  check('qrLogin 匹配 ' + cmd, qr.test(cmd), cmd)
}

console.log('=== 云游戏指令归云游戏授权 ===')
for (const cmd of ['#云游戏扫码登陆', '#云原神扫码登录', '#云绝区零扫码登陆', '#云星铁扫码登陆', '#扫码登录云游戏', '#登录云原神']) {
  check('云游戏匹配 ' + cmd, cloud.test(cmd), cmd)
  check('qrLogin 不抢 ' + cmd, !qr.test(cmd), cmd)
}

console.log('=== 静态约束 ===')
{
  const src = fs.readFileSync(mod('apps/cloudQr.js'), 'utf8')
  check('云游戏正则必须含「云」', src.includes('云(?:游戏|原神|星铁|崩铁|绝区零)'), '')
  check('云游戏授权仍在 -10000', /priority: -10000/.test(src), '')
  const q = fs.readFileSync(mod('apps/qrLogin.js'), 'utf8')
  check('qrLogin 仍是 -10000', /priority: -10000/.test(q), '')
}

finish()