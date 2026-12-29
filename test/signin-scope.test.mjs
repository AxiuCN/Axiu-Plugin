/**
 * 签到范围（modules/signin/scope.js）
 *
 * 口径：范围 = 真实适配器所在全部群的成员 ∪ 全部好友；取不到可信范围时返回 null，
 * 调用方必须按「不过滤」处理（宁可多签，不能一次成员表超时就全员跳过）。
 * stdin 控制台适配器的假 bot / 假群 / 假好友不进入范围，也不能撑起范围的「完整」。
 */
import { checker, importMod, installFrameworkStubs } from './_helper.mjs'

const { check, finish } = checker()
installFrameworkStubs()

const { collectScope, inScope } = await importMod('modules/signin/scope.js')

/** stdin.js 在框架里注册的假 bot 形状：fl / gl / gml 里各有一个 stdin 占位项 */
function stdinBot () {
  const fl = new Map([['stdin', { user_id: 'stdin', nickname: '标准输入' }]])
  return {
    adapter: { id: 'stdin' },
    uin: 'stdin',
    fl,
    get gl () { return fl },
    gml: new Map([['stdin', fl]])
  }
}

/**
 * 造一个真实 QQ 适配器 bot 的对象形状
 * @param {{groups?: any[], members?: object, friends?: any[], gml?: Map, fail?: any[], hang?: any[],
 *          friendUnavailable?: boolean, live?: {groups?: any, friends?: any, groupError?: string, friendError?: string}}} p
 */
function makeQQBot ({ groups = [], members = {}, friends = [], gml = null, fail = [], hang = [], friendUnavailable = false, live = null } = {}) {
  const calls = []
  const bot = {
    adapter: { id: 'QQ' },
    gl: new Map(groups.map(gid => [gid, {}])),
    gml: gml || new Map(),
    pickGroup: gid => ({
      getMemberMap: async () => {
        calls.push(String(gid))
        if (hang.map(String).includes(String(gid))) return new Promise(() => {})
        if (fail.map(String).includes(String(gid))) throw new Error('boom')
        return new Map((members[String(gid)] || []).map(uid => [Number(uid), {}]))
      }
    }),
    getGroupList: async () => {
      if (live?.groupError) throw new Error(live.groupError)
      if (live && 'groups' in live) return typeof live.groups === 'function' ? live.groups() : live.groups
      return groups
    },
    getFriendList: async () => {
      if (live?.friendError) throw new Error(live.friendError)
      if (live && 'friends' in live) return typeof live.friends === 'function' ? live.friends() : live.friends
      return friends
    }
  }
  if (!friendUnavailable) bot.fl = new Map(friends.map(qq => [qq, {}]))
  return { bot, calls }
}

/**
 * 装一个 Bot 桩（真实适配器放 10000，可选加 stdin 假 bot）
 * @returns {{calls: string[]}} calls 为 getMemberMap 的调用群号
 */
function setBot (opts = {}, { stdin = false } = {}) {
  const { bot, calls } = makeQQBot(opts)
  const bots = { 10000: bot }
  if (stdin) bots.stdin = stdinBot()
  globalThis.Bot = { bots }
  return { calls }
}

console.log('=== 并集与去重 ===')
{
  const { calls } = setBot({ groups: [111], members: { 111: ['2', '3'] }, friends: ['3', '4'] })
  const scope = await collectScope()
  check('群成员并入范围', scope.reachable.has('2'))
  check('好友并入范围', scope.reachable.has('4'))
  check('同时在群与好友只算一次', scope.reachable.size === 3, String(scope.reachable.size))
  check('群数与好友数分别计数', scope.groups === 1 && scope.friends === 2, JSON.stringify([scope.groups, scope.friends]))
  check('无缓存时逐个群取成员表', calls.length === 1 && calls[0] === '111', JSON.stringify(calls))
  check('取到成员表的群数', scope.memberGroups === 1, String(scope.memberGroups))
  check('群和好友名单都取得时可用于体检', scope.complete === true)
  check('范围记录真实适配器来源', scope.adapters.join(',') === 'QQ', JSON.stringify(scope.adapters))
}

console.log('=== 框架缓存优先 ===')
{
  const gml = new Map([[111, new Map([[9, {}]])]])
  const { calls } = setBot({ groups: [111], gml, friends: ['8'] })
  const scope = await collectScope()
  check('gml 命中时不请求成员表', calls.length === 0, JSON.stringify(calls))
  check('缓存里的成员也算进范围', scope.reachable.has('9'))
  check('缓存命中也算取到成员表', scope.memberGroups === 1)
}

console.log('=== 部分失败 ===')
{
  setBot({ groups: [1, 2], members: { 1: ['5'] }, fail: ['2'], friends: [] })
  const scope = await collectScope()
  check('单群失败只跳过该群', scope.reachable.has('5') && scope.reachable.size === 1, JSON.stringify([...scope.reachable]))
  check('失败群记进 failed', scope.failed.join(',') === '2', JSON.stringify(scope.failed))
  check('成功的群仍计数', scope.memberGroups === 1)
  check('残缺群成员表不能用于体检', scope.complete === false)
}

console.log('=== 好友缓存不可用时只供签到 ===')
{
  setBot({ groups: [1], members: { 1: ['5'] }, friendUnavailable: true })
  const scope = await collectScope()
  check('好友缓存缺失时标记不完整，仍保留群成员', scope?.complete === false && inScope(scope, 5))

  setBot({ groups: [1], members: { 1: ['5'] }, friends: [] })
  check('合法的空好友列表不影响体检', (await collectScope()).complete === true)
}

console.log('=== 缓存命中打断连续失败 ===')
{
  const gml = new Map([[2, new Map([[20, {}]])], [4, new Map([[40, {}]])]])
  setBot({ groups: [1, 2, 3, 4, 5], fail: ['1', '3', '5'], gml })
  const scope = await collectScope()
  check('三次间隔失败仍按成功的群过滤签到', scope?.memberGroups === 2 && scope.failed.join() === '1,3,5' &&
    !inScope(scope, 999) && inScope(scope, 20) && inScope(scope, 40) && !scope.complete)
}

console.log('=== 取不到范围 → null（不过滤） ===')
{
  setBot({ groups: [1, 2], fail: ['1', '2'], friends: ['7'] })
  check('全部群失败 → null', (await collectScope()) === null)
  setBot({ groups: [], friends: ['7'] })
  check('群列表为空 → null（不能只剩好友过滤）', (await collectScope()) === null)
  setBot({ groups: [1], members: { 1: [] }, friends: [] })
  check('成员表为空视为失败 → null', (await collectScope()) === null)
  setBot({ groups: [1], hang: ['1'], friends: [] })
  check('单群超时 → null', (await collectScope({ timeout: 30 })) === null)
}

console.log('=== 连续失败提前收手 ===')
{
  const { calls } = setBot({ groups: [1, 2, 3, 4, 5], fail: ['1', '2', '3', '4', '5'], friends: ['7'] })
  const scope = await collectScope()
  check('连续 3 个群失败 → 判定适配器未就绪（null）', scope === null)
  check('不再逐个群等超时（只试了 3 个）', calls.length === 3, JSON.stringify(calls))
}

console.log('=== stdin 假适配器不进入范围 ===')
{
  setBot({ groups: [111], members: { 111: ['2', '3'] }, friends: ['3', '4'] }, { stdin: true })
  const scope = await collectScope()
  check('有真实适配器时忽略 stdin 的假群', scope?.groups === 1 && scope.memberGroups === 1, JSON.stringify(scope && [scope.groups, scope.memberGroups]))
  check('stdin 假好友不进入范围', scope && !scope.reachable.has('stdin') && scope.reachable.size === 3, String(scope?.reachable.size))
  check('范围来源只记录真实适配器', scope?.adapters.join(',') === 'QQ', JSON.stringify(scope?.adapters))

  globalThis.Bot = { bots: { stdin: stdinBot() } }
  check('只有 stdin 时取不到 1 群 1 好友的假范围', (await collectScope()) === null)
}

console.log('=== strict：启动补签用实时名单 ===')
{
  setBot({
    groups: [999],
    friends: ['8'],
    members: { 111: ['2'] },
    live: { groups: [111], friends: ['9'] }
  })
  const scope = await collectScope({ strict: true })
  check('群名单用适配器实时接口而非缓存', scope?.groups === 1 && scope.reachable.has('2') && !scope.reachable.has('8'), JSON.stringify([...scope?.reachable || []]))
  check('好友名单用实时接口而非缓存', scope?.friends === 1 && scope.reachable.has('9'))
  check('实时名单齐全时 complete=true', scope?.complete === true)

  setBot({ groups: [1], members: { 1: ['2'] }, live: { groupError: '未连接' } })
  let err = null
  try { await collectScope({ strict: true }) } catch (e) { err = e }
  check('实时群列表失败 → 抛出未就绪', err?.code === 'scope_not_ready' && /群列表/.test(err.message), String(err?.message))

  setBot({ groups: [1], members: { 1: ['2'] }, live: { friends: () => null } })
  err = null
  try { await collectScope({ strict: true }) } catch (e) { err = e }
  check('实时好友列表非数组 → 抛出未就绪', err?.code === 'scope_not_ready' && /好友列表/.test(err.message), String(err?.message))

  setBot({ groups: [1], members: {}, fail: ['1'], live: { groups: [1], friends: [] } })
  err = null
  try { await collectScope({ strict: true }) } catch (e) { err = e }
  check('任一成员表读取失败 → 抛出未就绪', err?.code === 'scope_not_ready' && /群 1/.test(err.message), String(err?.message))

  setBot({ groups: [1], members: { 1: ['2'] }, live: { groups: [], friends: ['9'] } })
  check('实时群列表确为空白 → null（不过滤）', (await collectScope({ strict: true })) === null)
}

console.log('=== inScope ===')
{
  const scope = { reachable: new Set(['1001']) }
  check('没有范围时一律放行', inScope(null, '9999') === true)
  check('范围内的放行', inScope(scope, '1001') === true)
  check('数字 QQ 也能判', inScope(scope, 1001) === true)
  check('范围外的过滤', inScope(scope, '9999') === false)
}

finish()
