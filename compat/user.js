/**
 * compat：genshin `model/user.js`
 *
 * 第三方（如 ZZZ-Plugin）主要用 `new User(e)` + `user()` 取 NoteUser，再用 `bing()` 绑 CK。
 * 绑定逻辑复用 Axiu 的 `model/mys/ckBind.js`（setCkData → reqMysUid → addMysUser → 查询池），
 * 归属校验与回执口径由 ckBind 决定，这里只补命令层的提示文案。
 */
import base from './base.js'
import NoteUser from '../model/mys/NoteUser.js'
import MysUser from '../model/mys/MysUser.js'
import { bindCk } from '../model/mys/ckBind.js'
import { resolveCurrentRow } from '../model/mys/accountView.js'
import { checkCkStatus } from '../model/mys/checkCkStatus.js'

/** 当前游戏（与框架的游戏前缀一致） */
function gameOf (e) {
  return e?.game || (e?.isSr ? 'sr' : 'gs')
}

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

  /* ==================== P2：账号维护（第三方按 genshin 语义调用） ==================== */

  /** 重建查询缓存（逐账号 initCache） */
  async resetCk () {
    const user = await this.user()
    for (const ltuid of Object.keys(user.mysUsers || {})) {
      const mys = await MysUser.create(ltuid)
      if (mys?.ck) await mys.initCache().catch(() => {})
    }
  }

  /**
   * 删除当前 UID 对应的 CK
   * @returns {Promise<string>} 回执文案（由调用方回复，与 genshin 一致）
   */
  async delCk () {
    const game = gameOf(this.e)
    const user = await this.user()
    const uidData = user.getUidData('', game)
    if (!uidData || uidData.type !== 'ck' || !uidData.ltuid) {
      return `删除失败：当前的 UID ${uidData?.uid || ''} 没有 CK`
    }
    const current = await resolveCurrentRow(user, game)
    if (current?.row.ambiguous || current?.row.ltuid !== String(uidData.ltuid)) {
      return '删除失败：无法确认该角色的账号归属，请核对绑定'
    }
    const mys = await MysUser.create(uidData.ltuid)
    if (!mys) return `删除失败：当前的 UID ${uidData.uid} 没有 CK`
    const info = mys.getUidInfo()
    await user.delMysUser(uidData.ltuid)
    return ['绑定 Cookie 已删除', info].filter(Boolean).join('\n')
  }

  /** 绑定消息里的 UID 并刷新列表 */
  async bingUid () {
    const game = gameOf(this.e)
    const re = game === 'zzz' ? /(1[0-9]|[1-9])[0-9]{8}|[1-9][0-9]{7}/g : /(18|[1-9])[0-9]{8}/g
    const uid = String(this.e?.msg || '').match(re)?.[0]
    if (!uid) return false
    const user = await this.user()
    await user.addRegUid(uid, game)
    return await this.showUid()
  }

  /** CK 和手动登记可同时存在，此处只撤销当前游戏的登记。 */
  async delUid (index) {
    const game = gameOf(this.e)
    const user = await this.user()
    const uidList = user.getUidList(game)
    const at = Number(index) - 1
    if (!Number.isInteger(at) || at < 0 || at >= uidList.length) {
      await this.e?.reply?.('UID 序号不存在，发送【#uid】查看列表')
      return false
    }
    const target = uidList[at]
    if (user.getGameDs(game).data[target.uid]?.type !== 'reg') {
      await this.e?.reply?.('CK 对应的 UID 不能直接删除，请发送【#删除ck】')
      return false
    }
    await user.delRegUid(target.uid, game)
    return await this.showUid()
  }

  /** 列出 UID（文本版；渲染层为 P2，不提供图片） */
  async showUid () {
    const user = await this.user()
    const typeMap = { ck: 'CK', reg: '绑定' }
    const lines = ['发送【#uid序号】切换，【#删除uid序号】删除']
    for (const [game, name] of [['gs', '原神'], ['sr', '星穹铁道'], ['zzz', '绝区零']]) {
      const uidList = user.getUidList(game)
      const current = String(user.getUid(game) || '')
      lines.push(`【${name}】${uidList.length ? '' : '暂无'}`)
      uidList.forEach((item, idx) => {
        const mark = String(item.uid) === current ? ' ☑' : ''
        lines.push(`${idx + 1}: ${item.uid}（${typeMap[item.type] || item.type}）${mark}`)
      })
    }
    await this.e?.reply?.(lines.join('\n'))
  }

  /** 按序号切换主 UID */
  async toggleUid (index) {
    const game = gameOf(this.e)
    const user = await this.user()
    const uidList = user.getUidList(game)
    const target = uidList[Number(index) - 1]
    if (!target) {
      await this.e?.reply?.('UID 序号不存在，发送【#uid】查看列表')
      return false
    }
    user.setMainUid(target.uid, game, false)
    await user.saveUids()
    return await this.showUid()
  }

  /** 查看当前绑定的 Cookie（文本） */
  async myCk () {
    const game = gameOf(this.e)
    const user = await this.user()
    if (!user.hasCk) {
      await this.e?.reply?.('当前尚未绑定 Cookie，请「#扫码登录」')
      return false
    }
    const mys = user.getMysUser(game)
    if (!mys) return false
    await this.e?.reply?.(`当前绑定 Cookie\nUID：${mys.getUid(game)}\n${mys.ck}`)
  }

  /** 校验所有 CK 状态（只读） */
  async checkCkStatus () {
    const game = gameOf(this.e)
    const user = await this.user()
    if (!user.hasCk) {
      await this.e?.reply?.(`未绑定 CK，当前绑定 UID：${user.getUid(game) || '无'}`)
      return true
    }
    const current = String(user.getUid(game) || '')
    const lines = []
    let idx = 0
    for (const ltuid of Object.keys(user.mysUsers || {})) {
      const mys = await MysUser.create(ltuid)
      if (!mys?.ck) continue
      idx++
      const ret = await checkCkStatus(mys.ck).catch(() => ({ status: 3, uids: [], msg: '查询失败' }))
      const uids = (ret.uids || []).map(uid => (String(uid) === current ? `☑${uid}` : uid))
      lines.push(`#${idx}: [CK:${ltuid}] - 【${ret.status === 0 ? '正常' : '失效'}】`)
      if (uids.length) lines.push(`绑定 UID: [ ${uids.join(', ')} ]`)
      if (ret.status !== 0 && ret.msg) lines.push(ret.msg)
    }
    if (!lines.length) {
      await this.e?.reply?.('当前没有可检查的 CK')
      return true
    }
    await this.e?.reply?.(lines.join('\n'))
    return true
  }

  /* ==================== 历史数据迁移（不提供） ==================== */

  async loadOldDataV2 () {
    console.warn('[Axiu-Plugin][compat] User.loadOldDataV2 未提供（旧版数据迁移已废弃）')
    return false
  }

  async loadOldDataV3 () {
    console.warn('[Axiu-Plugin][compat] User.loadOldDataV3 未提供（旧版数据迁移已废弃）')
    return false
  }

  async loadOldUid () {
    console.warn('[Axiu-Plugin][compat] User.loadOldUid 未提供（旧版数据迁移已废弃）')
    return false
  }

  async loadOldData () {
    console.warn('[Axiu-Plugin][compat] User.loadOldData 未提供（旧版数据迁移已废弃）')
    return false
  }

  async userAdmin () {
    console.warn('[Axiu-Plugin][compat] User.userAdmin 未提供（账号统计在 Axiu 的账号命令里）')
    return false
  }

  async bindNoteUser () {
    console.warn('[Axiu-Plugin][compat] User.bindNoteUser 未提供（主子账号绑定在 Axiu 的账号命令里）')
    return false
  }
}
