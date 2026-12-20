import express from 'express'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import gsCfg from '../gsCfg.js'
import { buildCopyrightText } from '../../components/pluginVersion.js'
import _ from 'lodash'

// 无原型对象：普通 {} 做 map 时，`map['constructor']` / `map['__proto__']` 等原型链上的名字
// 会被「key 是否存在」的判断当成真值，等于守卫失效
let tmp = Object.create(null)
let isRegister = Object.create(null)
let result = Object.create(null)
/**
 * 页面静态资源改为**自托管**：原实现把所有 css/js 指向 `https://img-hut.top/gt/`，
 * 该站点已失效（全部 404），手动打码页因此加载不出验证码（issue #3）。
 * 极验的 `gt.js` 是官方 SDK，不自带副本，仍从极验官方 CDN 取；它加载失败时页面会明确提示。
 */
const ASSET_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'assets')
/** 允许通过 `/GTest/assets/:file` 取的资源（显式清单，避免目录穿越） */
const ASSET_FILES = Object.freeze({
  'style.css': { type: 'text/css', file: path.join(ASSET_DIR, 'style.css') },
  'script.js': { type: 'application/javascript', file: path.join(ASSET_DIR, 'script.js') },
  'Hutao_Hyacinthsora.webp': { type: 'image/webp', file: path.join(ASSET_DIR, 'Hutao_Hyacinthsora.webp') }
})
/** 极验官方 SDK（唯一的外部依赖） */
const GT_SDK = 'https://static.geetest.com/static/js/gt.0.4.9.js'
/** key 由 register 生成，恒为 6 位字母（与那里的 `sampleSize('A-Za-z', 6)` 对齐）。
 *  四个路由都先过这道白名单：既堵掉原型链名字，也让 key 可以安全地拼进 HTML。
 *  改动 key 的生成规则时必须同步这里。 */
const KEY_RE = /^[A-Za-z]{6}$/
export default class GT_Manual {
  constructor() {
    this.cfg = gsCfg.api
    this.app = express()
  }

  load () {
    // 只监听回环：这是给本地过码页用的服务，暴露到公网等于开放打码入口；
    // 需要反向代理访问时，把配置里的 bindHost 设为 0.0.0.0
    const server = this.app.listen(this.cfg.Port, this.cfg.bindHost || '127.0.0.1')
    // 端口被占用等 listen 失败会以 'error' 事件抛出，不挂监听就是未捕获异常；
    // 挂上后只记一条错误日志：手动打码服务不可用，但 Bot 其它功能不受影响。
    server.on('error', (err) => {
      const host = this.cfg.bindHost || '127.0.0.1'
      logger.error(`[loveMys]手动接口启动失败（${host}:${this.cfg.Port}）：${err.code || ''} ${err.message}`)
    })

    // 不挂静态文件服务：页面资源只走上面的白名单路由，
    // 而 express.static(process.cwd()) 会把 config、插件源码、node_modules 一起暴露出去
    this.app.use(express.urlencoded({ extended: false }))
    this.app.use(express.json())
    this.app.get('/GTest/assets/:file', this.asset)
    this.app.get('/GTest/:key', this.index)
    this.app.post('/GTest/register', this.register)
    this.app.get('/GTest/register/:key', this.get_register)
    this.app.post('/GTest/validate/:key', this.validate)
    this.app.get('/GTest/validate/:key', this.get_validate)
    this.app.use(this.invalid)
    this.app.use(this.error)
    logger.mark(`[loveMys]手动接口启动, ${this.cfg.Address}/GTest/register`)
  }

  /** 自托管的页面资源（白名单 + 404 走 invalid） */
  asset (req, res, next) {
    const { file } = req.params
    // 用 Object.hasOwn 而不是 `ASSET_FILES[file]`：后者对 constructor / __proto__ 会取到原型链上的值，
    // 白名单判据等于失效；path.basename 再挡一次目录穿越（CodeQL js/path-injection）。
    if (!Object.hasOwn(ASSET_FILES, file)) return next('0')
    const target = ASSET_FILES[file]
    res.type(target.type).sendFile(target.file, (err) => {
      if (err && !res.finished) next('0')
    })
  }

  index (req, res, next) {
    let { key } = req.params
    if (!KEY_RE.test(key) || !isRegister[key]) return next('验证信息不存在或已失效。')
    res.send(`<!DOCTYPE html>
<html>
  <head>
    <title>GTest</title>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, user-scalable=no">
    <link rel="stylesheet" href="/GTest/assets/style.css">
  </head>
  <body>
    <h1></h1><br>
    <div id="captcha" key="${key}">
      <button id="btn"><span>点击验证</span></button>
      <div id="wait" class="show">
        <div class="progress"></div>
      </div>
    </div>
    <footer id="footer">
      <p class="copyright">${buildCopyrightText()}</p>
    </footer>
    <script src="${GT_SDK}"></script>
    <script src="/GTest/assets/script.js"></script>
  </body>
</html>`)
  }

  /** 验证信息, post传mys接口res.data */
  register (req, res, next) {
    let key; let { gt, challenge } = req.body || {}
    if (!gt || !challenge) return next('0')
    for (let i = 0; i < 10; i++) {
      key = _.sampleSize('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', 6).join('')
      if (isRegister[key] || result[key]) continue
      break
    }
    tmp[key] = req.body
    isRegister[key] = 1
    /** 未点击2分钟后删除 */
    setTimeout(() => delete tmp[key] && delete isRegister[key], 120000)
    GT_Manual.send(res, {
      link: `${gsCfg.api.Address}/GTest/${key}`,
      result: `${gsCfg.api.Address}/GTest/validate/${key}`
    })
  }

  /** 浏览器获取gt参数 */
  get_register (req, res, next) {
    let { key } = req.params
    if (!KEY_RE.test(key) || !tmp[key]) return next('该验证信息已被使用，若非本人操作请重新获取')
    // 与其余路由同一种信封：前端 script.js 按 `res.data` 取 gt / challenge，
    // 直接 res.send(tmp[key]) 会让页面判定「验证信息已失效」。
    GT_Manual.send(res, tmp[key])
    delete tmp[key]
  }

  /** 浏览器返回validate */
  validate (req, res, next) {
    let { key } = req.params
    if (!KEY_RE.test(key) || !req.body) return next('0')
    result[key] = req.body
    setTimeout(() => delete result[key], 30000)
    GT_Manual.send(res, {})
    delete isRegister[key]
  }

  /** 获取验证结果validate */
  get_validate (req, res, next) {
    let { key } = req.params
    if (!KEY_RE.test(key)) return next('0')
    GT_Manual.send(res, result[key] || null)
  }

  static send (res, data, message = 'OK') {
    res.send({
      status: Number(!data),
      message,
      data
    })
  }

  invalid (req, res) {
    if (!res.finished) res.status(404).end()
  }

  error (err, req, res, next) {
    let message = err?.message || (err && err !== '0' && `${err}`) || 'Invalid request'
    if (!res.finished) res.send({ status: 1, message })
  }
}
