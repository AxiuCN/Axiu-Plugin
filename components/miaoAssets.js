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

/** 头像候选池（按游戏懒建）：miao 的 meta-gs / meta-sr 角色头像 */
const facePoolList = {}

/**
 * 收集某一游戏可用的头像路径（相对 miao resources）
 *
 * **必须按游戏分开**：早先合成一个池子，原神行会顶一张星铁角色的脸（反之亦然）。
 * 行头像要么来自真实面板（Player.create(uid, game)），要么就按自己的游戏随机。
 * @param {'gs'|'sr'} game
 * @returns {string[]}
 */
function collectFaces (game = 'gs') {
  const dir = game === 'sr' ? 'meta-sr' : 'meta-gs'
  const list = []
  const base = path.join(MIAO_ROOT, dir, 'character')
  let names = []
  try {
    names = fs.readdirSync(base)
  } catch {
    return list
  }
  for (const name of names) {
    for (const ext of ['webp', 'png']) {
      const rel = '/' + dir + '/character/' + name + '/imgs/face.' + ext
      if (fs.existsSync(path.join(MIAO_ROOT, rel))) {
        list.push(rel)
        break
      }
    }
  }
  return list
}

/**
 * 某一游戏的头像池（懒建；缺 miao 或该游戏没有角色图时为空数组）
 * @param {'gs'|'sr'} [game] 不传按原神
 * @returns {string[]} 相对 miao resources 的路径
 */
export function facePool (game = 'gs') {
  const key = game === 'sr' ? 'sr' : 'gs'
  if (!facePoolList[key]) facePoolList[key] = collectFaces(key)
  return facePoolList[key]
}

/** 绝区零头像池（相对 ZZZ-Plugin 资源的绝对路径） */
export function zzzFacePool () {
  if (!zzzFacePoolList) zzzFacePoolList = collectZzzFaces()
  return zzzFacePoolList
}

/**
 * 造一个「洗牌发牌」的取图器：先整池洗一遍，逐个发完再洗第二遍
 *
 * 这样同一张图里不会出现两个账号顶同一张脸（池子比行数少时才会重复），
 * 每次渲染又是新的顺序——即「每次都不一样，且一张图内不重复」。
 * @param {string[]} pool
 * @param {() => number} [random] 注入用（测试固定随机源）
 * @returns {() => string}
 */
export function createFacePicker (pool = [], random = Math.random) {
  let bag = []
  return () => {
    if (!pool.length) return ''
    if (!bag.length) {
      bag = [...pool]
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1))
        ;[bag[i], bag[j]] = [bag[j], bag[i]]
      }
    }
    return bag.pop()
  }
}

/** 绝区零头像池（懒建）：ZZZ-Plugin 下载的方形头像 */
let zzzFacePoolList = null

/**
 * 收集绝区零头像（绝对路径）
 *
 * ZZZ-Plugin 把角色头像下载到 `resources/images/nanoka/square_avatar/`；
 * 只收体积正常的文件——缺数据时那里会留下 1 字节的占位文件。
 * @returns {string[]}
 */
function collectZzzFaces () {
  const roots = [
    process.env.AXIU_ZZZ_FACE_DIR,
    path.resolve('plugins/ZZZ-Plugin/resources/images/nanoka/square_avatar'),
    path.resolve('plugins/ZZZ-Plugin/resources/images/square_avatar')
  ].filter(Boolean)
  const list = []
  for (const dir of roots) {
    let names = []
    try {
      names = fs.readdirSync(dir)
    } catch {
      continue
    }
    for (const name of names) {
      if (!/\.(webp|png|jpg|jpeg)$/i.test(name)) continue
      const abs = path.join(dir, name)
      try {
        if (fs.statSync(abs).size < 1024) continue
      } catch {
        continue
      }
      list.push(abs.replace(/\\/g, '/'))
    }
    if (list.length) break
  }
  return list
}

/**
 * 取一张绝区零头像（同一 uid 稳定）
 * @param {string|number} [seed]
 * @returns {string} 绝对路径；没有可用头像时为空串
 */

