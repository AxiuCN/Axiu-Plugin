/**
 * 抽卡「全部记录」— 各卡池统计与五星序列
 *
 * 数据来自 gachaStore 的同一份本地记录（数组按新在前）。统计口径对齐 genshin
 * `model/gachaLog.js` 的 `analyse` / `randData` / `getAllGcLogData`，但数据表自持：
 * - 歪 / 大保底：本文件的常驻五星名单 + 历史限定角色表（不读 genshin `defSet/pool`）
 * - 五星图标：懒加载 miao 的 Character / Weapon，缺 miao 时只少图不报错
 *
 * 与 genshin 的差别（有意）：五星历史时间按**各池自己**的首末记录取（genshin 取的是第一个池的，
 * 所有池共用一组时间）；武器池不做卡池表 UP 判定（武器不参与「歪」的统计，也不影响展示）。
 */
import GachaStore from './gachaStore.js'

/**
 * 版式：左列只放角色池（限定角色池的五星通常远多于其它池），右列依次放其余池
 * `col` = main（左）/ side（右），side 的数组顺序就是自上而下的展示顺序
 */
export const ALL_POOLS = {
  gs: [
    { type: 301, typeName: '角色', col: 'main' },
    { type: 302, typeName: '武器', col: 'side' },
    { type: 200, typeName: '常驻', col: 'side' },
    { type: 500, typeName: '集录', col: 'side' }
  ],
  sr: [
    { type: 11, typeName: '角色', col: 'main' },
    { type: 12, typeName: '光锥', col: 'side' },
    { type: 21, typeName: '角色联动', col: 'side' },
    { type: 22, typeName: '光锥联动', col: 'side' },
    { type: 1, typeName: '常驻', col: 'side' },
    { type: 2, typeName: '新手', col: 'side' }
  ]
}

/** 常驻五星（抽到即算「歪」） */
const STANDARD_FIVE = [
  '莫娜', '七七', '迪卢克', '琴',
  '姬子', '杰帕德', '彦卿', '白露', '瓦尔特', '克拉拉', '布洛妮娅'
]

/**
 * 曾经限定、后来进常驻 / 已进常驻的角色：只有落在当期限定区间内才算 UP
 * （时间格式与米游社记录一致，UTC+8；比较用时间戳）
 */
const JOIN_PERIODS = {
  刻晴: [{ start: '2021-02-17 18:00:00', end: '2021-03-02 15:59:59' }],
  提纳里: [{ start: '2022-08-24 06:00:00', end: '2022-09-09 17:59:59' }],
  迪希雅: [{ start: '2023-03-01 06:00:00', end: '2023-03-21 17:59:59' }],
  梦见月瑞希: [{ start: '2025-02-12 06:00:00', end: '2025-03-04 17:59:59' }],
  希儿: [
    { start: '2023-04-26 06:00:00', end: '2023-05-17 14:59:59' },
    { start: '2023-10-27 12:00:00', end: '2023-11-14 14:59:59' }
  ],
  刃: [
    { start: '2023-07-19 06:00:00', end: '2023-08-09 11:59:59' },
    { start: '2023-12-27 06:00:00', end: '2024-01-17 11:59:59' }
  ],
  符玄: [
    { start: '2023-09-20 12:00:00', end: '2023-10-10 14:59:59' },
    { start: '2024-05-29 12:00:00', end: '2024-06-18 14:59:59' }
  ],
  银狼: [
    { start: '2023-06-07 06:00:00', end: '2023-06-28 11:59:59' },
    { start: '2023-12-06 12:00:00', end: '2023-12-26 14:59:59' },
    { start: '2025-02-05 12:00:00', end: '2025-02-25 14:59:59' },
    { start: '2025-09-02 12:00:00', end: '2025-09-23 14:59:59' }
  ],
  银枝: [
    { start: '2023-12-06 12:00:00', end: '2023-12-26 14:59:59' },
    { start: '2024-07-10 12:00:00', end: '2024-07-31 14:59:59' }
  ],
  云璃: [
    { start: '2024-07-31 06:00:00', end: '2024-08-21 11:59:59' },
    { start: '2025-02-26 06:00:00', end: '2025-03-19 11:59:59' }
  ]
}

/** `YYYY-MM-DD HH:mm:ss`（UTC+8）→ 毫秒；解析不了返回 NaN */
function toMs (time) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(String(time ?? ''))
  if (!m) return NaN
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) - 8 * 3600 * 1000
}

/**
 * 单个五星是否 UP（歪的反面）
 * 武器 / 光锥不参与歪的统计，一律按 UP 处理（与 genshin 不影响展示的口径一致）
 */
export function checkIsUp ({ name = '', itemType = '', time = '' } = {}) {
  if (itemType === '武器' || itemType === '光锥') return true
  if (STANDARD_FIVE.includes(name)) return false

  const periods = JOIN_PERIODS[name]
  if (!periods) return true
  const at = toMs(time)
  if (Number.isNaN(at)) return false // 没有时间的旧记录不按当期限定算
  return periods.some(period => {
    const start = toMs(period.start)
    const end = toMs(period.end)
    return at >= start && at <= end
  })
}

/** 五星卡片的颜色档（按出金抽数） */
function luckClass (num, max) {
  if (num <= 10) return 'gold'
  if (num < max * 0.5) return 'good'
  if (num < max * 0.83) return 'normal'
  return 'bad'
}

/**
 * 统计单个卡池
 * @param {object[]} records 该池记录（新在前）
 * @param {object} param
 * @param {'gs'|'sr'} param.game 游戏
 * @param {number} param.type 卡池类型
 * @returns {object} 统计结果（不含 icon，图标由 buildAllLog 补）
 */
export function analysePool (records = [], { game = 'gs', type } = {}) {
  const list = Array.isArray(records) ? records : []
  const weaponWord = game === 'sr' ? '光锥' : '武器'
  const max = [302, 12, 22].includes(Number(type)) ? 80 : 90

  const fiveLog = []
  const fourLog = {}
  let fiveNum = 0
  let fourNum = 0
  let fiveLogNum = 0
  let fourLogNum = 0
  let noFiveNum = 0
  let noFourNum = 0
  let wai = 0
  let weaponNum = 0
  let weaponFourNum = 0
  let bigNum = 0
  let allNum = list.length

  for (const record of list) {
    const rank = String(record?.rank_type ?? '')
    const itemType = String(record?.item_type ?? '')

    if (rank === '4') {
      fourNum++
      if (noFourNum === 0) noFourNum = fourLogNum
      fourLogNum = 0
      fourLog[record.name] = (fourLog[record.name] || 0) + 1
      if (itemType === '武器' || itemType === '光锥') weaponFourNum++
    }
    fourLogNum++

    if (rank === '5') {
      fiveNum++
      if (fiveLog.length > 0) fiveLog[fiveLog.length - 1].num = fiveLogNum
      else noFiveNum = fiveLogNum
      fiveLogNum = 0

      const isUp = checkIsUp({ name: record.name, itemType, time: record.time })
      // 歪了多少个：只有角色计入，武器/光锥只记数量
      if (itemType === '角色') {
        if (!isUp) wai++
      } else {
        weaponNum++
      }

      fiveLog.push({ name: record.name, item_type: itemType, num: 0, isUp })
    }
    fiveLogNum++
  }

  if (fiveLog.length > 0) {
    fiveLog[fiveLog.length - 1].num = fiveLogNum

    // 去掉「未知」五星（导入文件里可能有），并把它的抽数从总抽数里扣掉
    for (let i = 0; i < fiveLog.length; i++) {
      if (fiveLog[i].name !== '未知') continue
      allNum -= fiveLog[i].num
      fiveLog.splice(i, 1)
      fiveNum--
      i--
    }

    // 大保底：上一个（更旧的）五星不是 UP，则这一个必是保底
    for (let i = 0; i < fiveLog.length; i++) {
      const older = fiveLog[i + 1]
      fiveLog[i].minimum = Boolean(older && !older.isUp)
      if (fiveLog[i].minimum) bigNum++
    }
  } else {
    noFiveNum = allNum
  }

  // 四星最多
  const four = Object.entries(fourLog)
    .map(([name, num]) => ({ name, num }))
    .sort((a, b) => b.num - a.num)
  if (!four.length) four.push({ name: '无', num: 0 })

  const fiveAvg = fiveNum > 0 ? Math.round((allNum - noFiveNum) / fiveNum) : 0
  const fourAvg = fourNum > 0 ? Math.round((allNum - noFourNum) / fourNum) : 0

  // 有效抽卡（UP 平均）：首个五星若歪，要把它之前的抽数扣掉
  let isvalidNum = 0
  if (fiveNum > 0 && fiveNum > wai) {
    const first = fiveLog[0]
    const base = first && !first.isUp ? allNum - noFiveNum - first.num : allNum - noFiveNum
    isvalidNum = Math.round(base / (fiveNum - wai))
  }

  // UP 花费（一抽 160 原石/星琼）
  let upYs = isvalidNum * 160
  upYs = upYs >= 10000 ? `${(upYs / 10000).toFixed(2)}w` : upYs.toFixed(0)

  // 小保底不歪概率（只在角色池展示；常驻池会出现负数，夹到 0~100 以免脏数据外泄）
  let noWaiRate = '0.0'
  if (fiveNum > 0 && fiveNum - bigNum > 0) {
    const rate = ((fiveNum - bigNum - wai) / (fiveNum - bigNum)) * 100
    noWaiRate = Math.max(0, Math.min(100, rate)).toFixed(1)
  }

  return {
    game,
    type: Number(type),
    max,
    allNum,
    noFiveNum,
    noFourNum,
    fiveNum,
    fourNum,
    bigNum,
    fiveAvg,
    fourAvg,
    wai,
    weaponNum,
    weaponFourNum,
    isvalidNum,
    upYs,
    noWaiRate,
    maxFour: four[0],
    firstTime: list[list.length - 1]?.time?.substring(0, 16) || '暂无',
    lastTime: list[0]?.time?.substring(0, 16) || '暂无',
    fiveLog,
    weaponWord
  }
}

/**
 * 组装「数据总览」两行（与 genshin randData 的分池口径一致）
 * 游戏取自统计结果本身，避免调用方传错导致「星琼」写成「原石」
 * @returns {Array<Array<{lable: string, num: (string|number), unit: string}>>}
 */
export function buildLine (stats) {
  const nums = stats.fiveLog.filter(item => item.num !== 0).map(item => item.num)
  const maxNum = nums.length ? Math.max(...nums) : 0
  const minNum = nums.length ? Math.min(...nums) : 0
  const currency = stats.game === 'sr' ? '星琼' : '原石'
  const weaponWord = stats.weaponWord

  if ([301, 11, 21].includes(stats.type)) {
    return [
      [
        { lable: '未出五星', num: stats.noFiveNum, unit: '抽' },
        { lable: '五星', num: stats.fiveNum, unit: '个' },
        { lable: '五星平均', num: stats.fiveAvg, unit: '抽' },
        { lable: '小保底不歪', num: `${stats.noWaiRate}%`, unit: '' },
        { lable: '最非', num: maxNum, unit: '抽' }
      ],
      [
        { lable: '未出四星', num: stats.noFourNum, unit: '抽' },
        { lable: '五星常驻', num: stats.wai, unit: '个' },
        { lable: 'UP平均', num: stats.isvalidNum, unit: '抽' },
        { lable: `UP花费${currency}`, num: stats.upYs, unit: '' },
        { lable: '最欧', num: minNum, unit: '抽' }
      ]
    ]
  }

  const fourWeaponLine = [
    { lable: '未出四星', num: stats.noFourNum, unit: '抽' },
    { lable: '四星', num: stats.fourNum, unit: '个' },
    { lable: '四星平均', num: stats.fourAvg, unit: '抽' },
    { lable: '四星最多', num: stats.maxFour.num, unit: String(stats.maxFour.name).slice(0, 4) },
    { lable: '最欧', num: minNum, unit: '抽' }
  ]

  if ([200, 1].includes(stats.type)) {
    return [
      [
        { lable: '未出五星', num: stats.noFiveNum, unit: '抽' },
        { lable: '五星', num: stats.fiveNum, unit: '个' },
        { lable: '五星平均', num: stats.fiveAvg, unit: '抽' },
        { lable: `五星${weaponWord}`, num: stats.weaponNum, unit: '个' },
        { lable: '最非', num: maxNum, unit: '抽' }
      ],
      fourWeaponLine
    ]
  }

  if ([302, 12, 22].includes(stats.type)) {
    return [
      [
        { lable: '未出五星', num: stats.noFiveNum, unit: '抽' },
        { lable: '五星', num: stats.fiveNum, unit: '个' },
        { lable: '五星平均', num: stats.fiveAvg, unit: '抽' },
        { lable: `四星${weaponWord}`, num: stats.weaponFourNum, unit: '个' },
        { lable: '最非', num: maxNum, unit: '抽' }
      ],
      fourWeaponLine
    ]
  }

  // 集录池 500 与新手池 100/2 结构相同
  return [
    [
      { lable: '未出五星', num: stats.noFiveNum, unit: '抽' },
      { lable: '五星', num: stats.fiveNum, unit: '个' },
      { lable: '五星平均', num: stats.fiveAvg, unit: '抽' },
      { lable: `五星${weaponWord}`, num: stats.weaponNum, unit: '个' },
      { lable: '最非', num: maxNum, unit: '抽' }
    ],
    fourWeaponLine
  ]
}

/** 懒加载 miao 的角色/武器表（图标用）；缺 miao 返回 false */
let miaoModels = null
async function loadMiaoModels () {
  if (miaoModels !== null) return miaoModels
  try {
    const { Character, Weapon } = await import('../../../miao-plugin/models/index.js')
    if (!Character?.get || !Weapon?.get) throw new Error('缺 Character.get / Weapon.get')
    miaoModels = { Character, Weapon }
  } catch (err) {
    miaoModels = false
    logger?.warn(`[Axiu-Plugin][全部记录] 加载 miao 角色表失败，五星将只显示名字：${err?.message ?? err}`)
  }
  return miaoModels
}

/** 五星图标相对路径（miao resources 下）；查不到返回空串 */
function iconOf (models, { name, itemType, game }) {
  if (!models) return ''
  try {
    if (itemType === '角色') return models.Character.get(name, game)?.imgs?.face || ''
    return models.Weapon.get(name, game)?.imgs?.icon || ''
  } catch {
    return ''
  }
}

/**
 * 组装「全部记录」的渲染数据
 * @param {object} param
 * @param {string|number} param.qq 用户 QQ
 * @param {string} param.uid 游戏 UID
 * @param {'gs'|'sr'} param.game 游戏
 * @param {boolean} [param.icons] 是否解析五星图标（测试传 false 可完全避开 miao）
 * @returns {Promise<{game: string, gameName: string, uid: string, totalNum: number, data: object[]}>}
 */
export async function buildAllLog ({ qq, uid, game = 'gs', icons = true }) {
  const isSr = game === 'sr'
  const store = new GachaStore({ user_id: qq, isSr })
  store.uid = String(uid)

  const models = icons ? await loadMiaoModels() : false
  const data = []
  for (const pool of ALL_POOLS[game] || ALL_POOLS.gs) {
    store.type = pool.type
    const records = store.readJson().list
    if (!records.length) continue

    const stats = analysePool(records, { game, type: pool.type })
    if (!stats.allNum) continue

    const fiveLog = stats.fiveLog.map(item => ({
      ...item,
      icon: iconOf(models, { name: item.name, itemType: item.item_type, game }),
      className: luckClass(item.num, stats.max)
    }))
    data.push({
      ...stats,
      typeName: pool.typeName,
      col: pool.col,
      title: `${pool.typeName}池`,
      fiveLog,
      line: buildLine(stats)
    })
  }

  return {
    game,
    gameName: isSr ? '星穹铁道' : '原神',
    uid: String(uid),
    totalNum: data.reduce((sum, pool) => sum + pool.allNum, 0),
    data,
    // 左右两栏（模板按栏遍历；空栏不会出现）
    columns: [
      { key: 'main', pools: data.filter(pool => pool.col === 'main') },
      { key: 'side', pools: data.filter(pool => pool.col === 'side') }
    ].filter(column => column.pools.length)
  }
}
