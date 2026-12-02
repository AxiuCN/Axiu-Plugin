/**
 * compat：genshin `model/gachaLog.js`
 *
 * 存储层直接复用 Axiu 的 `model/mys/gachaStore.js`（同路径：data/gachaJson、data/srJson；
 * 同结构：制表符缩进 JSON、新在前）。与 genshin 的差别：
 * - `checkUrl()` 返回 **boolean**（自有 store 返回 `{ok, reason}`，第三方按 genshin 的布尔语义使用）
 * - 渲染/统计（analyse / luckModel / getIcon / randData）属 P2，不提供
 */
import GachaStore from '../model/mys/gachaStore.js'
import { mergeRecords } from '../components/gachaUtils.js'
import { resolveGachaUid } from '../model/mys/gachaTransfer.js'

export default class GachaLog extends GachaStore {
  /**
   * 校验抽卡链接并缓存 authkey
   * @param {object} param dealUrl() 的结果
   * @returns {Promise<boolean>} 与 genshin 一致：成功 true / 失败 false（原因由 store 记日志）
   */
  async checkUrl (param) {
    const res = await super.checkUrl(param)
    return Boolean(res?.ok)
  }

  /**
   * 按 id 去重合并（远端覆盖本地，新在前）
   * @param {object[]} local 本地记录
   * @param {object[]} remote 新记录
   * @returns {object[]}
   */
  mergeGachaData (local = [], remote = []) {
    return mergeRecords(local, remote)
  }

  /**
   * 解析要操作的 UID（genshin 语义：已绑定 UID 有记录则用它，否则取最近写入的）
   * 不回任何提示，取不到返回 false
   * @returns {Promise<string|false>}
   */
  async getUid () {
    if (this.uid) return this.uid
    let boundUid = ''
    try {
      boundUid = (await redis.get(this.uidKey)) || ''
    } catch { /* 读不到绑定就按最近记录取 */ }
    this.uid = resolveGachaUid({
      game: this.isSr ? 'sr' : 'gs',
      qq: this.userId,
      boundUid
    }) || ''
    return this.uid || false
  }
}
