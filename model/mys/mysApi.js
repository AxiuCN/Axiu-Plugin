/**
 * 米游社 HTTP 客户端
 *
 * 构造形状与 genshin model/mys/mysApi.js 一致：new MysApi(uid, cookie, { game, device, log })
 * 与上游的差别：
 * - 请求超时用 AbortSignal（宿主 fetch 是 undici，timeout 选项会被静默忽略）
 * - 设备指纹走本插件共享实现（model/mys/deviceFp.js），与 genshin 共用 Redis 键
 * - CK 失效（10001 + login）时用 stoken 换票刷新并重试（model/mys/ckRefresh.js）
 */
import cfg from '../../../../lib/config/config.js'
import getDeviceFp from '../getDeviceFp.js'
import apiTool from './apiTool.js'
import { tryRefreshCk } from './ckRefresh.js'
import fetch from 'node-fetch'
import md5 from 'md5'

const game_region = {
  gs: ['cn_gf01', 'cn_qd01', 'os_usa', 'os_euro', 'os_asia', 'os_cht'],
  sr: ['prod_gf_cn', 'prod_qd_cn', 'prod_official_usa', 'prod_official_euro', 'prod_official_asia', 'prod_official_cht'],
  zzz: ['prod_gf_cn', 'prod_gf_cn', 'prod_gf_us', 'prod_gf_eu', 'prod_gf_jp', 'prod_gf_sg']
}

let HttpsProxyAgent = ''

export default class MysApi {
  /**
   * @param {string} uid 游戏 UID
   * @param {string} cookie 米游社 cookie
   * @param {{game?: string, device?: string, log?: boolean}} [option]
   *   game：gs / sr / zzz；device：设备标识（缺省按 UID 生成）；log：是否打印请求日志
   */
  constructor (uid, cookie, option = {}) {
    this.uid = uid
    this.cookie = cookie
    this.game = option.game || 'gs'
    this.server = this.getServer()
    this.apiTool = new apiTool(this.uid, this.server, this.game)
    /** 5分钟缓存 */
    this.cacheCd = 300

    // 设备标识：调用方可传，否则按 UID 生成
    this._device = option.device || this.device
    this.option = {
      log: true,
      ...option
    }
  }

  get device () {
    if (!this._device) this._device = `Yz-${md5(this.uid).substring(0, 5)}`
    return this._device
  }

  /**
   * 取请求地址与请求头
   * @param {string} type 接口类型
   * @param {object} data 请求参数
   * @returns {{url: string, headers: object, body: string, config: string, types: string}|false}
   */
  getUrl (type, data = {}) {
    if (!data.role_id) data.role_id = this.uid
    // deviceId 原样传（与 genshin 一致）：需要大写的接口在 apiTool 内部自己 toUpperCase，
    // 第三方子类（如 ZZZ / 星铁）直接用 data.deviceId 拼请求，这里不能再改大小写
    const urlMap = this.apiTool.getUrlMap({ ...data, deviceId: this.device })
    if (!urlMap[type]) return false

    let { url, query = '', body = '', config = '', types = '' } = urlMap[type]

    if (query) url += `?${query}`
    if (body) body = JSON.stringify(body)

    const headers = this.getHeaders(query, body, types)

    // 设备指纹
    if (data.deviceFp) {
      headers['x-rpc-device_fp'] = data.deviceFp
      // 兼容按 getFp 返回值取指纹的调用方
      this._device_fp = { data: { device_fp: data.deviceFp } }
    }

    // 传入的设备 ID（设备绑定流程）
    if (data.deviceId) headers['x-rpc-device_id'] = data.deviceId

    // 设备绑定信息：有则按绑定机型，无则用默认机型
    if (data?.deviceInfo && data?.modelName && data?.osVersion) {
      const deviceBrand = data.deviceInfo.split('/')[0]
      const deviceDisplay = data.deviceInfo.split('/')[3]
      headers['x-rpc-device_name'] = `${deviceBrand} ${data.modelName}`
      headers['x-rpc-device_model'] = data.modelName
      headers['x-rpc-csm_source'] = 'myself'
      // 国际服不需要绑定设备，写入的 UA 固定为国服
      headers['User-Agent'] = `Mozilla/5.0 (Linux; Android ${data.osVersion}; ${data.modelName} Build/${deviceDisplay}; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/111.0.5563.116 Mobile Safari/537.36 miHoYoBBS/2.73.1`
    } else {
      headers['x-rpc-device_name'] = 'Sony XQ-BC52'
      headers['x-rpc-device_model'] = 'XQ-BC52'
      headers['x-rpc-csm_source'] = 'myself'
    }

    return { url, headers, body, config, types }
  }

  /**
   * 按 UID 段判定区服
   * @returns {string}
   */
  getServer () {
    const uid = String(this.uid)
    const region = game_region[this.game] || game_region.gs
    if (this.game === 'zzz') {
      if (uid.length < 10) return region[0]
      switch (uid.slice(0, -8)) {
        case '10':
          return region[2]
        case '15':
          return region[3]
        case '13':
          return region[4]
        case '17':
          return region[5]
      }
    } else {
      switch (uid.slice(0, -8)) {
        case '5':
          return region[1]
        case '6':
          return region[2]
        case '7':
          return region[3]
        case '8':
        case '18':
          return region[4]
        case '9':
          return region[5]
      }
    }
    return region[0]
  }

  /**
   * 请求接口
   * @param {string} type 接口类型
   * @param {object} data 请求参数
   * @param {boolean} cached 是否写入 5 分钟缓存
   * @returns {Promise<object|false>}
   */
  async getData (type, data = { headers: {} }, cached = false) {
    const uid = this.uid
    const ck = this.cookie
    const game = this.game
    // cookie 可能是串也可能是对象：统一取出 ltuid，设备指纹缓存键要按账号走
    const ltuid = typeof ck === 'string'
      ? ck.match(/(?:^|[;&]\s*)(?:ltuid|account_id|stuid)=([^;&\s]+)/i)?.[1]
      : ck?.ltuid || ck?.account_id || ck?.stuid
    data.headers = data.headers || {}
    if (ltuid) {
      let bindInfo = await redis.get(`genshin:device_fp:${ltuid}:bind`)
      if (bindInfo) {
        try {
          bindInfo = JSON.parse(bindInfo)
          data = {
            ...data,
            productName: bindInfo?.deviceProduct,
            deviceType: bindInfo?.deviceName,
            modelName: bindInfo?.deviceModel,
            oaid: bindInfo?.oaid,
            osVersion: bindInfo?.androidVersion,
            deviceInfo: bindInfo?.deviceFingerprint,
            board: bindInfo?.deviceBoard
          }
        } catch {
          bindInfo = null
        }
      }
      const { deviceFp } = await getDeviceFp.Fp(uid, ck, game)
      if (deviceFp) {
        data.deviceFp = deviceFp
        data.headers['x-rpc-device_fp'] = deviceFp
      }
      const device_id = await redis.get(`genshin:device_fp:${ltuid}:id`)
      if (device_id) {
        data.deviceId = device_id
        data.headers['x-rpc-device_id'] = device_id
      }
    }
    if (!this._device_fp && !data?.Getfp) {
      this._device_fp = await this.getData('getFp', { ...data, Getfp: true })
    }
    if (type === 'getFp' && !data?.Getfp) return this._device_fp

    let { url, headers, body, config, types } = this.getUrl(type, data)
    if (!url) return false

    const cacheKey = this.cacheKey(type, data)
    const cache = await redis.get(cacheKey)
    if (cache) return JSON.parse(cache)

    if (types !== 'noheader') {
      if (data.headers) {
        headers = { ...headers, ...data.headers }
        delete data.headers
      }
      // 取不到就不发：给米游社发 `x-rpc-device_fp: undefined` 会被判风控（1034）
      const fallbackFp = this._device_fp?.data?.device_fp
      if (type !== 'getFp' && !headers['x-rpc-device_fp'] && fallbackFp) {
        headers['x-rpc-device_fp'] = fallbackFp
      }
    }

    const param = {
      headers,
      agent: await this.getAgent(),
      // 宿主 fetch 为 undici，timeout 选项被静默忽略，改用 AbortSignal 超时
      signal: AbortSignal.timeout(10000)
    }
    if (body) {
      param.method = 'post'
      param.body = body
    } else {
      param.method = 'get'
    }

    // 过码平台接口：仅替换请求方式与内容类型，保留统一的超时 signal 与 agent
    if (type === 'recognize' || type === 'results') {
      param.method = 'post'
      param.headers = { 'Content-Type': 'application/x-www-form-urlencoded' }
      param.body = config
    }

    let response = {}
    const start = Date.now()
    try {
      response = await fetch(url, param)
    } catch (error) {
      logger?.error(error.toString())
      return false
    }

    if (!response.ok) {
      logger?.error(`[米游社接口][${type}][${this.uid || '-'}] ${response.status} ${response.statusText}`)
      return false
    }
    if (this.option.log) {
      logger?.mark(`[米游社接口][${type}][${this.uid || '-'}] ${Date.now() - start}ms`)
    }
    const res = await response.json()
    if (!res) {
      logger?.mark('mys接口没有返回')
      return false
    }

    res.api = type
    if (cached) this.cache(res, cacheKey)

    // CK 失效（10001 + login）→ stoken 换票刷新并重试
    return await tryRefreshCk(this, type, data, cached, res)
  }

  /**
   * 请求头（noheader 类型返回空对象）
   * @param {string} query 查询串（参与 DS 签名）
   * @param {string} body 请求体（参与 DS 签名）
   * @param {string} types 接口类型标记（noheader）
   * @returns {object}
   */
  getHeaders (query = '', body = '', types = '') {
    if (types === 'noheader') return {}

    const cn = {
      app_version: '2.73.1',
      User_Agent: 'Mozilla/5.0 (Linux; Android 13; XQ-BC52 Build/61.2.A.0.472A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/111.0.5563.116 Mobile Safari/537.36 miHoYoBBS/2.73.1',
      client_type: '5',
      Origin: 'https://act.mihoyo.com',
      X_Requested_With: 'com.mihoyo.hyperion',
      Referer: 'https://act.mihoyo.com/'
    }
    const os = {
      app_version: '2.57.1',
      User_Agent: 'Mozilla/5.0 (Linux; Android 13; XQ-BC52 Build/61.2.A.0.472A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/111.0.5563.116 Mobile Safari/537.36 miHoYoBBSOversea/2.57.1',
      client_type: '2',
      Origin: 'https://act.hoyolab.com',
      X_Requested_With: 'com.mihoyo.hoyolab',
      Referer: 'https://act.hoyolab.com/'
    }
    const client = /cn_|_cn/.test(this.server) ? cn : os

    return {
      'x-rpc-app_version': client.app_version,
      'x-rpc-client_type': client.client_type,
      'User-Agent': client.User_Agent,
      Referer: client.Referer,
      Cookie: this.cookie,
      DS: this.getDs(query, body)
    }
  }

  getDs (q = '', b = '') {
    const n = /cn_|_cn/.test(this.server)
      ? 'xV8v4Qu54lUKrEYFZkJhB8cuOh9Asafs'
      : 'okr4obncj8bw5a65hbnn5oo6ixjc3l9w'
    const t = Math.round(new Date().getTime() / 1000)
    const r = Math.floor(Math.random() * 900000 + 100000)
    const DS = md5(`salt=${n}&t=${t}&r=${r}&b=${b}&q=${q}`)
    return `${t},${r},${DS}`
  }

  /** passport 侧 DS（无 query/body） */
  getDs2 () {
    const t = Math.round(new Date().getTime() / 1000)
    const r = this.randomString(6)
    const DS = md5(`salt=WGtruoQrwczmsjLOPXzJLnaAYycsLavx&t=${t}&r=${r}`)
    return `${t},${r},${DS}`
  }

  getGuid () {
    const S4 = () => (((1 + Math.random()) * 0x10000) | 0).toString(16).substring(1)
    return `${S4()}${S4()}-${S4()}-${S4()}-${S4()}-${S4()}${S4()}${S4()}`
  }

  /**
   * 生成随机串
   * @param {number} length 长度
   * @returns {string}
   */
  generateSeed (length = 16) {
    const characters = '0123456789abcdef'
    let result = ''
    for (let i = 0; i < length; i++) result += characters[Math.floor(Math.random() * characters.length)]
    return result
  }

  randomString (length = 32) {
    const characters = 'abcdefghijklmnopqrstuvwxyz0123456789'
    let randomStr = ''
    for (let i = 0; i < length; i++) randomStr += characters[Math.floor(Math.random() * characters.length)]
    return randomStr
  }

  cacheKey (type, data) {
    return 'Yz:genshin:mys:cache:' + md5(this.uid + type + JSON.stringify(data))
  }

  async cache (res, cacheKey) {
    if (!res || res.retcode !== 0) return
    redis.setEx(cacheKey, this.cacheCd, JSON.stringify(res))
  }

  async getAgent () {
    const proxyAddress = cfg.bot.proxyAddress
    if (!proxyAddress) return null
    if (proxyAddress === 'http://0.0.0.0:0') return null
    if (/cn_|_cn/.test(this.server)) return null

    if (HttpsProxyAgent === '') {
      HttpsProxyAgent = await import('https-proxy-agent').catch(err => {
        logger?.error(err)
      })
      HttpsProxyAgent = HttpsProxyAgent ? HttpsProxyAgent.HttpsProxyAgent : undefined
    }

    return HttpsProxyAgent ? new HttpsProxyAgent(proxyAddress) : null
  }
}