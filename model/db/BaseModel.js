/**
 * Sequelize 基础层 — 与框架其它插件共用 config/db.yaml 的数据库
 *
 * 与 genshin 上游实现的差别：建目录、建连、建表都推迟到首次查询（`ready()`）。
 * 上游在模块顶层 `await sequelize.authenticate()`，一旦被框架启动期 import 失败，
 * 会被 `try { await import() } catch {}` 静默吞掉，表现成「模型莫名不可用」。
 */
import { Sequelize, DataTypes, Model } from 'sequelize'
import cfg from '../../../../lib/config/config.js'
import fs from 'node:fs/promises'
import path from 'node:path'

/** 连接参数：测试通过 AXIU_DB_STORAGE 指向临时库，生产不设该变量 */
function resolveOptions () {
  const opts = { ...(cfg.db || {}) }
  if (process.env.AXIU_DB_STORAGE) {
    opts.dialect = 'sqlite'
    opts.storage = process.env.AXIU_DB_STORAGE
    opts.logging = false
  }
  if (opts.dialect === 'sqlite') {
    // 过渡期本插件与 genshin 各持一个连接写同一文件，写冲突时自动重试
    opts.retry = { max: 5, match: [/SQLITE_BUSY/, /SQLITE_LOCKED/] }
  }
  return opts
}

const options = resolveOptions()
export const sequelize = new Sequelize(options)

let readyPromise = null

/**
 * 首次查询前调用：建目录 + 建表，只执行一次；失败后允许重试
 * @returns {Promise<void>}
 */
export function ready () {
  if (!readyPromise) {
    readyPromise = (async () => {
      if (options.dialect === 'sqlite' && options.storage) {
        await fs.mkdir(path.dirname(options.storage), { recursive: true })
      }
      await sequelize.sync()
    })().catch(err => {
      readyPromise = null
      logger?.error(`[Axiu-Plugin][db] 初始化数据库失败：${err.message}`)
      throw err
    })
  }
  return readyPromise
}

export default class BaseModel extends Model {
  static Types = DataTypes

  /**
   * 绑定表结构与表名（类名 UserDB → 表名 Users）
   * @param {typeof Model} model 模型类
   * @param {object} columns 列定义
   */
  static initDB (model, columns) {
    model.init(columns, { sequelize, tableName: model.name.replace(/DB$/, 's') })
    model.COLUMNS = columns
  }
}
