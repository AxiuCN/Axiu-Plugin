/**
 * compat 基类 — 对齐 genshin `model/base.js` 的公开形状
 *
 * B 层（Genshin-Plugin）把 `model/*.js` 转发到这里，第三方插件按 genshin 的形状调用。
 * **渲染层降为 P2**：不再搬 genshin 的 html 模板，`renderImg` / `screenData` 明确抛错，
 * 避免调用方拿到 `undefined` 后静默出一张空图。
 */
export default class base {
  constructor (e = {}) {
    this.e = e
    this.userId = e?.user_id
    this.model = 'genshin'
    this._path = process.cwd().replace(/\\/g, '/')
  }

  /** Redis 前缀：与 genshin 同形 */
  get prefix () {
    return `Yz:genshin:${this.model}:`
  }

  /** 渲染层未提供（P2） */
  async renderImg () {
    throw new Error('[Axiu-Plugin][compat] 不提供 genshin 的 HTML 模板：renderImg 已降级')
  }

  /** 渲染层未提供（P2） */
  get screenData () {
    throw new Error('[Axiu-Plugin][compat] 不提供 genshin 的 HTML 模板：screenData 已降级')
  }
}
