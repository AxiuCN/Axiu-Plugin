/**
 * compat：genshin `model/user.js`
 *
 * 第三方（如 ZZZ-Plugin）主要用 `new User(e)` + `user()` 取 NoteUser，再用 `bing()` 绑 CK。
 * 绑定逻辑复用 Axiu 的 `model/mys/ckBind.js`（setCkData → reqMysUid → addMysUser → 查询池），
 * 归属校验与回执口径由 ckBind 决定，这里只补命令层的提示文案。
 */
import base from './base.js'
import NoteUser from '../model/mys/NoteUser.js'
import { bindCk } from '../model/mys/ckBind.js'

export default class User extends base {
  constructor (e) {
    super(e)
    this.model = 'bingCk'
    /** 绑定的 UID（与 genshin 同键） */
    this.uidKey = e?.isSr
      ? `Yz:srJson:mys:qq-uid:${this.userId}`
      : `Yz:genshin:mys:qq-uid:${this.userId}`
  }

  /** 当前用户模型 */
  async user () {
    return await NoteUser.create(this.e)
  }

  /** 绑定 cookie（e.ck 由调用方放入） */
  async bing () {
    const ck = String(this.e?.ck || '').trim()
    if (!ck) {
      await this.e?.reply?.('请【私聊】发送米游社 Cookie')
      return
    }
    try {
      const { mys } = await bindCk(this.e, ck)
      await this.e?.reply?.(`绑定成功：${mys.ltuid || ''}\n发送【#uid】查看已绑定角色`)
    } catch (err) {
      await this.e?.reply?.(`绑定失败：${err?.message ?? err}`)
    }
  }
}
