/**
 * 签到范围（modules/signin/scope.js）
 *
 * 口径：范围 = 机器人所在全部群的成员 ∪ 全部好友；取不到可信范围时返回 null，
 * 调用方必须按「不过滤」处理（宁可多签，不能一次成员表超时就全员跳过）。
 */
import { checker, importMod, installFrameworkStubs } from './_helper.mjs'

const { check, finish } = checker()
installFrameworkStubs()

const { collectScope, inScope } = await importMod('modules/signin/scope.js')

/**
 * 装一个 Bot 桩
 * @param {{groups?: any[], members?: object, friends?: any[], gml?: Map|null, fail?: any[], hang?: any[]}} p
 * @returns {{calls: string[]}} calls 为 getMemberMap 的调用群号
 */
function setBot ({ groups = [], members = {}, friends = [], gml = null, fail = [], hang = [] } = {}) {
  const calls = []
  globalThis.Bot = {
    getGroupList: () => groups,
    getFriendList: () => friends,
    get gml () { return gml },
    pickGroup: gid => ({
      getMemberMap: async () => {
        calls.push(String(gid))
        if (hang.includes(String(gid))) return new Promise(() => {})
        if (fail.includes(String(gid))) throw new Error('boom')
        return new Map((members[String(gid)] || []).map(uid => [Number(uid), {}]))
      }
    })
  }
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

console.log('=== 好友列表不可用时只供签到 ===')
{
  for (const getFriends of [undefined, () => { throw new Error('boom') }, () => null, () => '123', () => new Set([9])]) {
    setBot({ groups: [1], members: { 1: ['5'] } })
    Bot.getFriendList = getFriends
    const scope = await collectScope()
    check('好友列表缺失、异常或非数组时标记不完整，仍保留群成员', scope?.complete === false && inScope(scope, 5))
  }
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

console.log('=== inScope ===')
{
  const scope = { reachable: new Set(['1001']) }
  check('没有范围时一律放行', inScope(null, '9999') === true)
  check('范围内的放行', inScope(scope, '1001') === true)
  check('数字 QQ 也能判', inScope(scope, 1001) === true)
  check('范围外的过滤', inScope(scope, '9999') === false)
}

finish()
