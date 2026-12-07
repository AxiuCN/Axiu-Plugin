/**
 * miao 立绘/头像路径（可选依赖）
 *
 * 搬迁过来的 genshin 原版页有装饰性立绘：札记页头随机角色头像、页面背景立绘（layout/genshin.html 的 headImg）。
 * 路径相对 miao 的 resources 目录，模板里拼 `{{_miao_path}}{{icon}}`。
 *
 * **不 import miao 的 model**：只要一个图片路径，直接按 miao 的目录约定探测文件是否存在即可，
 * 免得为了张装饰图去加载整个角色元数据表。缺 miao 时一律返回空串，页面照常出图。
 */
import fs from 'node:fs'
import path from 'node:path'

/** miao 资源根 */
const MIAO_ROOT = path.resolve('plugins/miao-plugin/resources')

/**
 * 探测角色图片并返回相对 miao resources 的路径
 * @param {'gs'|'sr'} game 游戏
 * @param {string} name 角色名
 * @param {'face'|'banner'|'splash'|'preview'} [kind] 图片类型
 * @returns {string} 形如 `/meta-sr/character/姬子/imgs/face.webp`；文件不存在时为空串
 */
export function charImg (game, name, kind = 'face') {
  if (!name) return ''
  const dir = game === 'sr' ? 'meta-sr' : 'meta-gs'
  for (const ext of ['webp', 'png']) {
    const rel = `/${dir}/character/${name}/imgs/${kind}.${ext}`
    if (fs.existsSync(path.join(MIAO_ROOT, rel))) return rel
  }
  return ''
}

/** miao 资源的绝对路径（供直接塞进 `src` 的地方用，如星铁派遣角色头像） */
export function miaoAssetUrl (rel) {
  if (!rel) return ''
  return path.join(MIAO_ROOT, rel).replace(/\\/g, '/')
}

/** 星铁角色 id → 角色名（懒建索引，读不到 miao 时为空表） */
let srIdIndex = null
function srNamesById () {
  if (srIdIndex) return srIdIndex
  srIdIndex = new Map()
  const dir = path.join(MIAO_ROOT, 'meta-sr', 'character')
  try {
    for (const name of fs.readdirSync(dir)) {
      try {
        const data = JSON.parse(fs.readFileSync(path.join(dir, name, 'data.json'), 'utf8'))
        if (data?.id) srIdIndex.set(String(data.id), name)
      } catch { /* 单条读不出来就跳过 */ }
    }
  } catch { /* 没有 miao：保持空表 */ }
  return srIdIndex
}

/**
 * 星铁角色 id → 头像绝对路径
 * @param {string|number} id 接口返回的角色 id（如 1001）
 * @returns {string} 绝对路径；查不到时为空串
 */
export function srFaceById (id) {
  const name = srNamesById().get(String(id))
  return name ? miaoAssetUrl(charImg('sr', name, 'face')) : ''
}

/** 页面背景立绘（各游戏各一个固定角色，与原版一致） */
export function layoutHeadImg (game = 'gs') {
  return charImg(game, game === 'sr' ? '黑天鹅' : '闲云', 'banner')
}

/** 札记页头的角色头像池（星铁） */
const SR_FACES = ['希儿', '白露', '艾丝妲', '布洛妮娅', '姬子', '卡芙卡', '克拉拉', '停云', '佩拉', '黑塔', '希露瓦', '银狼']

/**
 * 随机取一个星铁角色头像（札记页头装饰用）
 * @returns {string} 相对 miao resources 的路径，缺 miao 时为空串
 */
export function randomSrFace () {
  const pool = SR_FACES.map(name => charImg('sr', name, 'face')).filter(Boolean)
  if (!pool.length) return ''
  return pool[Math.floor(Math.random() * pool.length)]
}