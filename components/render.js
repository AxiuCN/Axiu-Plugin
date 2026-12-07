/** HTML 渲染工具 — 参照 ProfileImg-Plugin components/render.js
 *  复用 Yunzai 框架 lib/puppeteer/puppeteer.js 截图
 */

import path from 'node:path'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import puppeteer from '../../../lib/puppeteer/puppeteer.js'
import { buildCopyright } from './pluginVersion.js'
import { layoutHeadImg } from './miaoAssets.js'

const pluginRoot = path.join(process.cwd(), 'plugins/Axiu-Plugin')

/** miao 资源根（绝对路径 + 结尾斜杠；模板按 `{{_miao_path}}{{icon}}` 拼接） */
const miaoResRoot = path.resolve('plugins/miao-plugin/resources').replace(/\\/g, '/') + '/'

/** 渲染名（宿主按此名建立子目录存放生成的 HTML） */
const nameOf = (app, tpl) => `Axiu-Plugin/${app}/${tpl}`

/** 宿主生成的 HTML 落地路径：./temp/html/<name>/<saveId>.html（见 lib/renderer/Renderer.js dealTpl） */
function generatedHtmlPath (app, tpl, saveId) {
  return path.join(process.cwd(), 'temp', 'html', nameOf(app, tpl), `${saveId}.html`)
}

/**
 * 渲染 HTML 模板为图片并返回 segment.image
 * @param {string} app - 模板子目录（如 "qrCode"）
 * @param {string} tpl - 模板文件名（如 "index"）
 * @param {object} data - 模板参数（含 url 等变量）
 * @param {string} imgType - 图片格式 "jpeg" | "png"
 * @returns {object|false} segment.image 或 false
 */
export async function render (app, tpl, data = {}, imgType = 'jpeg') {
  data._plugin = 'Axiu-Plugin'
  data._res_path = `${path.resolve('plugins/Axiu-Plugin/resources/').replace(/\\/g, '/')}/`

  if (imgType === 'png') {
    data.omitBackground = true
  }
  data.imgType = imgType

  // 缓存标识必须逐次唯一：宿主先同步写入 HTML、之后才 page.goto 读取，
  // 同一标识的并发渲染会写到同一文件，截图可能取到另一次渲染的数据
  // （如把他人二维码、他人榜单数据发给当前用户）
  data.saveId = data.saveId || data.save_id || randomUUID()
  data.tplFile = `./plugins/Axiu-Plugin/resources/${app}/${tpl}.html`
  data.pluResPath = data._res_path
  data.pageGotoParams = { waitUntil: 'networkidle0' }

  // miao 资源前缀：搬迁页的装饰立绘、角色头像都从这里取（缺 miao 时为空目录，图不显示但页面照常出）
  data._miao_path = data._miao_path || miaoResRoot

  // 注入布局文件路径
  data.elemLayout = path.join(pluginRoot, 'resources', 'common', 'layout', 'elem.html')
  data.defaultLayout = path.join(pluginRoot, 'resources', 'common', 'layout', 'default.html')
  // genshin 原版 layout：搬迁过来的页面（体力/探索/札记）用它，版式与原生 genshin 一致
  data.layoutDefaultGenshin = path.join(pluginRoot, 'resources', 'html', 'layout', 'default.html')
  data.layoutGenshin = path.join(pluginRoot, 'resources', 'html', 'layout', 'genshin.html')

  // genshin 原版 layout 的页头立绘（模板里写死 headImg，不传就是空背景）
  data.headImg = data.headImg ?? layoutHeadImg(data.game === 'sr' ? 'sr' : 'gs')

  // include 模板搜索路径（avatar-card 等），必须用绝对路径
  data._tpl_path = path.join(pluginRoot, 'resources', 'challenge', 'GS').replace(/\\/g, '/')

  // 星铁模板不使用原神元素背景（默认 elem-hydro），用 SR 自身背景图
  if (app.startsWith('challenge/SR')) {
    data.element = data.element || 'sr'
  }

  // 原神终局挑战模板同样覆盖背景
  if (app.startsWith('challenge/GS')) {
    data.element = data.element || 'sr'
  }

  // 注入系统版权行（框架名与版本号由 pluginVersion 统一判定，模板用 {{@sys.copyright}} 取）
  data.sys = {
    copyright: buildCopyright(),
    createdby: buildCopyright()
  }

  // 唯一标识使 HTML 不再被复用，截图结束后清理；失败仅遗留一个临时文件
  try {
    return await puppeteer.screenshot(nameOf(app, tpl), data)
  } finally {
    try { fs.unlinkSync(generatedHtmlPath(app, tpl, data.saveId)) } catch { /* 忽略清理失败 */ }
  }
}