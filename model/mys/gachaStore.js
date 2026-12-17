/**
 * 抽卡记录存储与拉取 — 路径与 JSON 结构对齐 genshin model/gachaLog.js
 *
 * 原神：`<bot根>/data/gachaJson/<qq>/<uid>/<type>.json`
 * 星铁：`<bot根>/data/srJson/<qq>/<uid>/<type>.json`
 * 与 genshin 共用同一份文件，任一方写入另一方都能直接读；不搬渲染与统计（那是命令层的事）。
 */
import fs from 'node:fs'
import fetch from 'node-fetch'
import { readSrPoolFile } from '../srGacha.js'
import { LOG_PREFIX } from '../../components/constants.js'

export const GS_POOLS = [
  { type: 301, typeName: '角色' },
  { type: 302, typeName: '武器' },
  { type: 500, typeName: '集录' },
  { type: 200, typeName: '常驻' }
]

export const SR_POOLS = [
  { type: 11, typeName: '角色' },
  { type: 12, typeName: '光锥' },
  { type: 21, typeName: '角色联动' },
  { type: 22, typeName: '光锥联动' },
  { type: 1, typeName: '常驻' },
  { type: 2, typeName: '新手' }
]

/** 每次请求间隔，避免触发官方风控 */
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

export default class GachaStore {
  /**
   * @param {object} e 事件对象（取 user_id / isSr / msg / uid）
   */
  constructor (e = {}) {
    this.e = e
    this.userId = e?.user_id
    this.isSr = !!e?.isSr
    // 与 genshin 同口径：消息里带 hkrpg/common 的链接视为星铁
    if (!this.isSr && e?.msg) this.isSr = /\/(common|hkrpg)\//.test(e.msg)

    this.uid = e?.uid || ''
    this.type = this.isSr ? 11 : 301

    /** 数据根目录：测试用 AXIU_GACHA_DIR 指向临时目录，生产不设该变量 */
    const dataRoot = process.env.AXIU_GACHA_DIR || './data'

    /** 抽卡 authkey 缓存键（与 genshin 的 `Yz:genshin:gachaLog:url:` 一致，可互相复用） */
    this.urlKey = 'Yz:genshin:gachaLog:url:'
    /** QQ → UID 绑定键（与 genshin / miao 一致） */
    this.uidKey = this.isSr
      ? `Yz:srJson:mys:qq-uid:${this.userId}`
      : `Yz:genshin:mys:qq-uid:${this.userId}`
    this.path = this.isSr ? `${dataRoot}/srJson/${this.userId}/` : `${dataRoot}/gachaJson/${this.userId}/`
    this.pools = this.isSr ? SR_POOLS : GS_POOLS
  }

  get typeName () {
    return this.pools.find(pool => pool.type === Number(this.type))?.typeName || String(this.type)
  }

  /**
   * 解析抽卡链接
   * @param {string} url 用户发来的链接
   * @returns {object|false} 参数对象；缺少 authkey 时返回 false
   */
  dealUrl (url = '') {
    // 链接里可能带奇怪符号（timestamp=...〈=zh-cn），先归一
    url = url.replace(/〈=/g, '&')
    if (url.includes('getGachaLog?')) url = url.split('getGachaLog?')[1]
    if (url.includes('index.html?')) url = url.split('index.html?')[1]
    // 去掉 `#/` / `#/log` 片段，避免它被当成 authkey 的一部分
    url = url.split('#')[0]

    const params = {}
    for (const [key, value] of new URLSearchParams(url).entries()) params[key] = value
    if (!params.authkey) return false
    return params
  }

  /**
   * 调一次抽卡接口
   * @param {object} param 请求参数（authkey / region / gacha_type / page / size / end_id）
   * @returns {Promise<object>} 接口响应；网络失败返回 `{ retcode: 400 }`
   */
  async logApi (param) {
    let baseUrl = 'https://public-operation-hk4e.mihoyo.com/gacha_info/api/getGachaLog?'
    if (!['cn_gf01', 'cn_qd01'].includes(param.region)) {
      baseUrl = 'https://public-operation-hk4e-sg.hoyoverse.com/gacha_info/api/getGachaLog?'
    }

    let query = new URLSearchParams({
      authkey_ver: 1,
      lang: 'zh-cn',
      gacha_type: 301,
      page: 1,
      size: 20,
      end_id: 0,
      ...param
    }).toString()

    if (this.isSr) {
      const isLd = [21, 22].includes(param.gacha_type)
      baseUrl = isLd
        ? 'https://public-operation-hkrpg.mihoyo.com/common/gacha_record/api/getLdGachaLog?'
        : 'https://public-operation-hkrpg.mihoyo.com/common/gacha_record/api/getGachaLog?'
      if (!['prod_gf_cn', 'prod_qd_cn'].includes(param.region)) {
        baseUrl = isLd
          ? 'https://public-operation-hkrpg-sg.hoyoverse.com/common/gacha_record/api/getLdGachaLog?'
          : 'https://public-operation-hkrpg-sg.hoyoverse.com/common/gacha_record/api/getGachaLog?'
      }
      query = new URLSearchParams({
        authkey_ver: 1,
        lang: 'zh-cn',
        gacha_type: 11,
        page: 1,
        size: 20,
        game_biz: 'hkrpg_cn',
        end_id: 0,
        ...param
      }).toString()
    }

    const res = await fetch(baseUrl + query).catch(err => {
      logger?.error(`${LOG_PREFIX}[抽卡] 请求失败: ${err.message}`)
    })
    if (!res || !res.ok) return { retcode: 400 }
    return await res.json()
  }

  /**
   * 校验链接并缓存 authkey
   * @param {object} param dealUrl 的结果
   * @returns {Promise<{ok: boolean, reason?: string}>}
   */
  async checkUrl (param) {
    if (!param.region) {
      let res = await this.logApi({
        size: 6,
        authkey: param.authkey,
        region: this.isSr ? 'prod_gf_cn' : 'cn_gf01'
      })
      if (!res?.data?.region) {
        res = await this.logApi({
          size: 6,
          authkey: param.authkey,
          region: this.isSr ? 'prod_official_usa' : 'os_usa'
        })
      }
      if (res?.data?.region) {
        param.region = res.data.region
      } else {
        return { ok: false, reason: '链接复制错误或已失效' }
      }
    }

    const res = await this.logApi({ size: 6, authkey: param.authkey, region: param.region })
    if (res.retcode === -109) return { ok: false, reason: '2.3 版本后反馈的链接已无法查询，请用安卓方式获取链接' }
    if (res.retcode === -101) return { ok: false, reason: '该链接已失效，请重新进入游戏后重新复制' }
    if (res.retcode === 400) return { ok: false, reason: '获取数据错误，请稍后重试' }
    if (res.retcode === -100) {
      return {
        ok: false,
        reason: String(this.e?.msg || '').length === 1000
          ? '输入法限制导致链接复制不完整，请更换输入法后复制完整链接'
          : '链接不完整，请长按全选复制全部内容'
      }
    }
    if (res.retcode !== 0) return { ok: false, reason: '链接复制错误' }

    if (!res?.data?.list?.length) return { ok: false, reason: '暂无抽卡数据，请产生记录后再试' }

    this.uid = res.data.list[0].uid
    await redis.setEx(this.uidKey, 3600 * 24 * 30, String(this.uid))
    await redis.setEx(`${this.urlKey}${this.uid}`, 86400, param.authkey)
    return { ok: true }
  }

  /**
   * 按 UID 段判定抽卡接口区服
   * @returns {string}
   */
  getServer () {
    switch (String(this.uid).slice(0, -8)) {
      case '1':
      case '2':
        return this.isSr ? 'prod_gf_cn' : 'cn_gf01'
      case '5':
        return this.isSr ? 'prod_qd_cn' : 'cn_qd01'
      case '6':
        return this.isSr ? 'prod_official_usa' : 'os_usa'
      case '7':
        return this.isSr ? 'prod_official_euro' : 'os_euro'
      case '8':
      case '18':
        return this.isSr ? 'prod_official_asia' : 'os_asia'
      case '9':
        return this.isSr ? 'prod_official_cht' : 'os_cht'
    }
    return 'cn_gf01'
  }

  /** 读取本地记录（附 id 索引，用于判断新记录起点） */
  readJson () {
    let list = []
    const ids = new Map()
    const file = `${this.path}${this.uid}/${this.type}.json`
    if (fs.existsSync(file)) {
      list = this.isSr ? readSrPoolFile(file) : JSON.parse(fs.readFileSync(file, 'utf8'))
      for (const item of list) {
        if (item.id) ids.set(String(item.id), item.id)
      }
    }
    return { list, ids }
  }

  /** 确保目录存在 */
  creatFile () {
    if (!fs.existsSync(this.path)) fs.mkdirSync(this.path, { recursive: true })
    if (!this.uid) return
    const dir = `${this.path}${this.uid}/`
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
  }

  /**
   * 写入本地记录（制表符缩进，与 genshin 写出的文件逐字节一致）
   * @param {object[]} data 记录数组
   */
  writeJson (data) {
    this.creatFile()
    fs.writeFileSync(`${this.path}${this.uid}/${this.type}.json`, JSON.stringify(data, '', '\t'))
  }

  /**
   * 递归拉取直到命中已有记录或无数据
   * @param {Map<string, string>} ids 本地已有的记录 id
   * @param {string} authkey 抽卡 authkey
   * @param {number} page 页码
   * @param {string} endId 上一页最后一条 id
   * @returns {Promise<{hasErr: boolean, list: object[]}>}
   */
  async getAllLog (ids, authkey, page = 1, endId = 0) {
    // 首次请求前等待：官方接口对连续请求较敏感
    await sleep(page === 1 ? 1000 : 300)

    const res = await this.logApi({
      gacha_type: this.type,
      page,
      end_id: endId,
      authkey,
      region: this.getServer()
    })

    if (res.retcode !== 0) return { hasErr: true, list: [] }
    if (!res?.data?.list?.length) return { hasErr: false, list: [] }

    const list = []
    for (const item of res.data.list) {
      // 命中本地已有 id 即认为后续都是旧记录，停止翻页
      if (ids.get(String(item.id))) return { hasErr: false, list }
      list.push(item)
      endId = item.id
    }

    const rest = await this.getAllLog(ids, authkey, page + 1, endId)
    return { hasErr: rest.hasErr, list: list.concat(rest.list) }
  }

  /**
   * 拉取并合并单个卡池
   * @param {number} type 卡池类型
   * @returns {Promise<{num: number, hasErr?: boolean}|false>} 无缓存 authkey 时返回 false
   */
  async updatePool (type) {
    this.type = type
    const authkey = await redis.get(`${this.urlKey}${this.uid}`)
    if (!authkey) return false

    const local = this.readJson()
    const remote = await this.getAllLog(local.ids, authkey)
    if (remote.hasErr) return { num: 0, hasErr: true }
    if (remote.list.length === 0) return { num: 0 }

    this.writeJson(remote.list.concat(local.list))
    return { num: remote.list.length }
  }

  /**
   * 从链接更新全部卡池（#更新抽卡记录）
   * @returns {Promise<boolean>} 是否成功
   */
  async logUrl () {
    const param = this.dealUrl(this.e?.msg || '')
    if (!param) {
      await this.e?.reply?.('链接复制错误')
      return false
    }

    // 兼容入口的 checkUrl 对外返回布尔值，更新卡池还需要具体的失败原因。
    const check = await GachaStore.prototype.checkUrl.call(this, param)
    if (!check.ok) {
      await this.e?.reply?.(check.reason)
      return false
    }

    await this.e?.reply?.('正在更新抽卡记录，请稍候…')

    const lines = []
    for (const pool of this.pools) {
      const res = await this.updatePool(pool.type)
      if (res?.hasErr) {
        await this.e?.reply?.(`获取${pool.typeName}记录失败，请稍后重试`)
        return false
      }
      if (res?.num) lines.push(`${pool.typeName} +${res.num}`)
      await sleep(300)
    }

    await this.e?.reply?.(lines.length
      ? `抽卡记录更新完成：${lines.join('、')}`
      : '抽卡记录已是最新，无新增记录')
    return true
  }
}
