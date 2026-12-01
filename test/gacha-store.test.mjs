/**
 * 抽卡存储（model/mys/gachaStore.js）—— 与 genshin 共用同一份本地记录
 *
 * 覆盖：
 * - 路径 / Redis 键与 genshin 一致（data/gachaJson/<qq>/<uid>/<type>.json、Yz:genshin:gachaLog:url:）
 * - 读写往返：写出的文件能被读回，格式为制表符缩进（与 genshin 写出的文件一致）
 * - 拉取：从最新一页往回翻，命中本地已有 id 即停；新记录前插、不重复
 * - 链接校验：失败给可读原因，成功缓存 authkey 与 uid
 *
 * 数据目录走 AXIU_GACHA_DIR 指向临时目录，不碰仓库里的 data/。
 */
import fs from 'node:fs'
import path from 'node:path'
import { importMod, installFrameworkStubs, checker, tmpDir } from './_helper.mjs'

const dataRoot = path.join(tmpDir, 'gacha')
fs.rmSync(dataRoot, { recursive: true, force: true })
process.env.AXIU_GACHA_DIR = dataRoot

/** 按 page/size 返回不同响应，模拟翻页；fetchMode 模拟整条链接失效 */
let remotePages = {}
let fetchMode = 'ok'
globalThis.fetch = async url => {
  if (fetchMode === 'expired') {
    return { ok: true, json: async () => ({ retcode: -101, message: 'authkey timeout' }) }
  }
  const u = new URL(String(url))
  const page = Number(u.searchParams.get('page') || 1)
  const size = Number(u.searchParams.get('size') || 20)
  const body = size === 6
    ? { retcode: 0, data: { region: 'cn_gf01', list: [{ uid: '100000001' }] } }
    : (remotePages[page] || { retcode: 0, data: { list: [] } })
  return { ok: true, json: async () => body }
}

const store = installFrameworkStubs()
const { check, finish } = checker()
const { default: GachaStore } = await importMod('model/mys/gachaStore.js')

console.log('=== 路径与键 ===')
{
  const gs = new GachaStore({ user_id: '40001' })
  check('原神数据目录与 genshin 一致', gs.path.replace(/\\/g, '/').endsWith('/gachaJson/40001/'), gs.path)
  check('authkey 缓存键与 genshin 一致', gs.urlKey === 'Yz:genshin:gachaLog:url:')
  check('QQ→UID 键与 genshin 一致', gs.uidKey === 'Yz:genshin:mys:qq-uid:40001', gs.uidKey)
  const sr = new GachaStore({ user_id: '40002', isSr: true })
  check('星铁数据目录与 genshin 一致', sr.path.replace(/\\/g, '/').endsWith('/srJson/40002/'), sr.path)
  check('星铁 QQ→UID 键与 genshin 一致', sr.uidKey === 'Yz:srJson:mys:qq-uid:40002', sr.uidKey)
  const link = new GachaStore({ user_id: '40003', msg: 'https://x/common/gacha_record/api/getGachaLog?authkey=1' })
  check('消息里带 hkrpg/common 时判为星铁', link.isSr === true)
}

console.log('=== 读写往返 ===')
{
  const gs = new GachaStore({ user_id: '40001' })
  gs.uid = '100000001'
  gs.type = 301
  const records = [{ id: '10', name: 'A' }, { id: '9', name: 'B' }]
  gs.writeJson(records)
  const file = path.join(dataRoot, 'gachaJson', '40001', '100000001', '301.json')
  check('文件落在约定路径', fs.existsSync(file), file)
  check('内容为制表符缩进的 JSON', fs.readFileSync(file, 'utf8').includes('\n\t'), fs.readFileSync(file, 'utf8').slice(0, 20))
  const back = gs.readJson()
  check('读回记录并建 id 索引', back.list.length === 2 && back.ids.get('10') === '10', JSON.stringify([...back.ids.keys()]))
}

console.log('=== 拉取与合并 ===')
{
  const gs = new GachaStore({ user_id: '40001' })
  gs.uid = '100000001'
  gs.type = 301
  gs.path = path.join(dataRoot, 'gachaJson', '40001') + '/'
  await gs.writeJson([{ id: '9', name: 'B' }]) // 本地已有 9
  store.strings.set('Yz:genshin:gachaLog:url:100000001', 'AUTH')

  // 第 1 页：两条新记录（12、11），第 2 页命中本地 9 → 停
  remotePages = {
    1: { retcode: 0, data: { list: [{ id: '12', name: 'X' }, { id: '11', name: 'Y' }] } },
    2: { retcode: 0, data: { list: [{ id: '9', name: 'B' }] } }
  }
  const res = await gs.updatePool(301)
  check('只计入新增记录', res?.num === 2, JSON.stringify(res))
  const list = gs.readJson().list
  check('新记录前插且旧记录保留', list.map(i => i.id).join(',') === '12,11,9', list.map(i => i.id).join(','))

  // 再拉一次，接口仍返回同样两条 → 命中本地 12 即停，不重复
  remotePages = { 1: { retcode: 0, data: { list: [{ id: '12', name: 'X' }, { id: '11', name: 'Y' }] } } }
  const again = await gs.updatePool(301)
  check('重复拉取不产生重复记录', again?.num === 0 && gs.readJson().list.length === 3, JSON.stringify(again))

  // 接口报错 → hasErr
  remotePages = { 1: { retcode: -101, message: 'authkey timeout' } }
  const bad = await gs.updatePool(301)
  check('接口报错标记失败且不写文件', bad?.hasErr === true && gs.readJson().list.length === 3, JSON.stringify(bad))
  remotePages = {}
}

console.log('=== 链接校验 ===')
{
  const gs = new GachaStore({ user_id: '40005' })
  const params = gs.dealUrl('https://x/getGachaLog?authkey_ver=1&authkey=abc&region=cn_gf01#/log')
  check('dealUrl 解析参数并清理 authkey 尾部', params?.authkey === 'abc' && params.region === 'cn_gf01', JSON.stringify(params))
  check('缺 authkey 时返回 false', gs.dealUrl('https://x/getGachaLog?region=cn_gf01') === false)

  const ok = await gs.checkUrl({ authkey: 'abc' })
  check('校验成功并取到 UID', ok.ok === true && gs.uid === '100000001', JSON.stringify(ok))
  check('缓存了 authkey', store.strings.get('Yz:genshin:gachaLog:url:100000001') === 'abc')
  check('缓存了 QQ→UID', store.strings.get('Yz:genshin:mys:qq-uid:40005') === '100000001')

  // 带 region 时不再探测区服，直接用同一响应模拟「authkey 过期」
  fetchMode = 'expired'
  const bad = await gs.checkUrl({ authkey: 'abc', region: 'cn_gf01' })
  fetchMode = 'ok'
  check('失效链接给出可读原因', bad.ok === false && /失效/.test(bad.reason), JSON.stringify(bad))
}

finish()
