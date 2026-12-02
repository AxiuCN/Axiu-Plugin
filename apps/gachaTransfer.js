/** 抽卡记录导入导出 — 命令层
 *  命令1: #导入记录 / #强制导入记录 — 两步交互（先回执，再收 Json 文件或链接）
 *  命令2: #导出记录 [v2|v4] / #强制导出记录 — 生成 UIGF / SRGF 文件并发送
 *
 *  与 genshin gcLog 同一套语义：群聊需带「强制」、文件发完即删、数据由自有 gachaStore 读写。
 *  游戏前缀走框架标准化（`*` / `#星铁` → e.isSr），导入时以文件内容为准。
 */

import plugin from '../../../lib/plugins/plugin.js'
import fs from 'node:fs'
import { pluginVersion } from '../components/pluginVersion.js'
import { getUidFromNoteUser } from '../components/gachaUtils.js'
import {
  exportGacha,
  importGacha,
  importFilePath,
  resolveGachaUid,
  downloadToFile,
  safeImportName,
  urlFromMessage,
  nameFromUrl
} from '../model/mys/gachaTransfer.js'
import { LOG_PREFIX } from '../components/constants.js'

export class gachaTransfer extends plugin {
  constructor () {
    super({
      name: '[Axiu-Plugin] 抽卡记录导入导出',
      dsc: '导入导出 UIGF / SRGF 抽卡记录',
      event: 'message',
      priority: 5,
      rule: [
        {
          reg: '^#(原神|星铁)?(强制)?导入记录(json)?$',
          fnc: 'importLog',
          permission: 'all'
        },
        {
          reg: '^#(原神|星铁)?(强制)?导出记录(json)?\\s*(v2|v4)?$',
          fnc: 'exportLog',
          permission: 'all'
        }
      ]
    })
  }

  /** #导入记录：群聊先要「强制」，再等用户发文件 */
  async importLog (e) {
    const prefix = e.isSr ? '*' : '#'
    if (e.isGroup && !e.msg.includes('强制')) {
      await e.reply(`建议私聊导入，若确认要在此导入，请发送【${prefix}强制导入记录】`)
      return true
    }

    this.setContext('gachaImportFile')
    await e.reply('请发送 Json 文件（UIGF / SRGF 格式）')
    return true
  }

  /** 上下文回调：收到文件或链接后导入 */
  async gachaImportFile () {
    const e = this.e
    const url = await this.fileUrl(e)
    const msgUrl = urlFromMessage(e.msg)
    const source = url || msgUrl
    // 不是文件也不是链接：不消费这条消息，继续交给其它插件
    if (!source) return false

    this.finish('gachaImportFile')

    const name = safeImportName(
      e.file?.name || (msgUrl ? nameFromUrl(msgUrl, `${e.user_id}.json`) : ''),
      e.user_id
    )
    const dest = importFilePath(e.user_id)

    if (!await downloadToFile(source, dest)) {
      await e.reply(`${name} 下载失败，请重试或改用直链`)
      return true
    }

    try {
      let json
      try {
        json = JSON.parse(fs.readFileSync(dest, 'utf8'))
      } catch {
        await e.reply(`${name} 解析失败：不是合法的 Json 文件`)
        return true
      }

      const res = await importGacha({ qq: e.user_id, json })
      if (!res.ok) {
        await e.reply(`${name} 导入失败：${res.reason}`)
        return true
      }
      await e.reply(this.importMessage(name, res))
    } finally {
      // 同步删除：异步回调会让「临时文件已清理」与后续断言/操作竞态
      if (fs.existsSync(dest)) fs.unlinkSync(dest)
    }
    return true
  }

  /** #导出记录：群聊先要「强制」，然后生成文件并发送 */
  async exportLog (e) {
    const game = e.isSr ? 'sr' : 'gs'
    const prefix = game === 'sr' ? '*' : '#'
    if (e.isGroup && !e.msg.includes('强制')) {
      await e.reply(`建议私聊导出，若确认要在此导出，请发送【${prefix}强制导出记录】`)
      return true
    }

    const version = e.msg.includes('v2') ? 'v2' : 'v4'
    const boundUid = await getUidFromNoteUser(e, game)
    const uid = resolveGachaUid({ game, qq: e.user_id, uid: e.uid, boundUid })
    if (!uid) {
      await e.reply(`暂无抽卡记录\n${this.updateTip(game)}`)
      return true
    }

    const res = await exportGacha({ game, qq: e.user_id, uid, version, appVersion: pluginVersion })
    if (!res.ok) {
      await e.reply(`${res.reason}\n${this.updateTip(game)}`)
      return true
    }

    try {
      if (e.group?.sendFile) await e.group.sendFile(res.file)
      else if (e.friend?.sendFile) await e.friend.sendFile(res.file)
      else throw new Error('当前会话不支持发送文件')
      await e.reply(`导出成功：${res.name}，共 ${res.count} 条`)
    } catch (err) {
      logger?.error(`${LOG_PREFIX}[抽卡] 导出文件发送失败: ${err.message}`)
      await e.reply(`导出失败：${err.message}，请稍后重试或改用私聊`)
    } finally {
      // 同步删除（同上）：发送后立即清理，避免残留与竞态
      if (fs.existsSync(res.file)) fs.unlinkSync(res.file)
    }
    return true
  }

  /** 取文件下载地址：优先消息自带的 url，其次按 fid 向群/好友要 */
  async fileUrl (e) {
    const file = e.file
    if (!file) return ''
    if (/^https?:\/\//.test(file.url || '')) return file.url
    try {
      if (file.fid && e.group?.getFileUrl) return await e.group.getFileUrl(file.fid)
      if (file.fid && e.friend?.getFileUrl) return await e.friend.getFileUrl(file.fid)
    } catch (err) {
      logger?.warn(`${LOG_PREFIX}[抽卡] 获取导入文件地址失败: ${err.message}`)
    }
    return ''
  }

  /** 导入回执：逐池给出总数与新增数 */
  importMessage (name, res) {
    const gameName = res.game === 'sr' ? '星铁' : '原神'
    const lines = [`${name} ${gameName}记录导入成功`]
    for (const pool of res.pools) {
      lines.push(`${pool.typeName}记录：${pool.total} 条${pool.added ? `（新增 ${pool.added}）` : '（无新增）'}`)
    }
    if (!res.pools.length) lines.push('没有可导入的记录')
    if (res.skipped) lines.push(`另有 ${res.skipped} 条记录的卡池不在支持范围，已跳过`)
    return lines.join('\n')
  }

  /** 「暂无记录 / 导出失败」时的下一步提示 */
  updateTip (game) {
    return game === 'sr'
      ? '可发送【*更新星铁抽卡记录】更新，或【*导入记录】导入旧记录'
      : '可发送【#更新抽卡记录】更新，或【#导入记录】导入旧记录'
  }
}
