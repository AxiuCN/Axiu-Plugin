/**
 * genshin 版本门（modules/startup/tasks/genshinGate.js + model/genshinRepo.js）
 *
 * 覆盖：
 * - 仓库识别的四种状态与地址归一化
 * - 标记文件既代表「已确认」也代表「已关闭提示」，存在即跳过（不调 git）
 * - 是特化版 → 写标记、不提示；不是 → 私聊 master，同一进程只提示一次
 * - 文案逐字来自 .dsh/文案.md（本机有副本时整串比对）
 */
import fs from 'node:fs'
import path from 'node:path'
import { importMod, installFrameworkStubs, checker, tmpDir, pluginRoot } from './_helper.mjs'

const stateRoot = path.join(tmpDir, 'genshin-gate-state')
fs.rmSync(stateRoot, { recursive: true, force: true })
process.env.AXIU_GENSHIN_STATE_DIR = stateRoot

installFrameworkStubs()
const { check, finish } = checker()

const repo = await importMod('model/genshinRepo.js')
const { genshinGate } = await importMod('modules/startup/tasks/genshinGate.js')
const { GENSHIN_SWITCH_NOTICE } = await importMod('components/genshinNotice.js')

const makeRepo = name => {
  const dir = path.join(tmpDir, 'genshin-gate', name)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  return dir
}
/** 假 git：origin 与分支可指定，throwOn 让它抛错 */
const fakeGit = ({ origin = '', branch = '', throwOn = '' } = {}) => async args => {
  const cmd = args.join(' ')
  if (throwOn && cmd.includes(throwOn)) throw new Error('git failed')
  if (cmd.includes('remote get-url')) return origin + '\n'
  if (cmd.includes('rev-parse')) return branch + '\n'
  return ''
}

console.log('=== 地址归一化 ===')
{
  check('https 带 .git', repo.normalizeRepo('https://github.com/AxiuCN/Genshin-Plugin.git') === 'axiucn/genshin-plugin')
  check('https 不带 .git', repo.normalizeRepo('https://github.com/AxiuCN/Genshin-Plugin') === 'axiucn/genshin-plugin')
  check('scp 形式', repo.normalizeRepo('git@github.com:AxiuCN/Genshin-Plugin.git') === 'axiucn/genshin-plugin')
  check('大小写不敏感', repo.normalizeRepo('https://GitHub.com/axiucn/genshin-plugin.git') === 'axiucn/genshin-plugin')
  check('空串', repo.normalizeRepo('') === '')
}

console.log('=== 仓库识别 ===')
{
  const missing = await repo.inspectRepo({ dir: path.join(tmpDir, 'genshin-gate', 'nope') })
  check('目录不存在 → missing', missing.state === 'missing')

  const plain = makeRepo('plain')
  check('没有 .git → not-repo', (await repo.inspectRepo({ dir: plain })).state === 'not-repo')

  const ours = makeRepo('ours')
  fs.mkdirSync(path.join(ours, '.git'))
  check('origin + main → ours',
    (await repo.inspectRepo({ dir: ours, runGit: fakeGit({ origin: repo.REPO_URL, branch: 'main' }) })).state === 'ours')

  const otherBranch = makeRepo('other-branch')
  fs.mkdirSync(path.join(otherBranch, '.git'))
  check('分支不是 main → other',
    (await repo.inspectRepo({ dir: otherBranch, runGit: fakeGit({ origin: repo.REPO_URL, branch: 'dev' }) })).state === 'other')

  const otherOrigin = makeRepo('other-origin')
  fs.mkdirSync(path.join(otherOrigin, '.git'))
  check('origin 不是我们的 → other',
    (await repo.inspectRepo({ dir: otherOrigin, runGit: fakeGit({ origin: 'https://github.com/other/Genshin.git', branch: 'main' }) })).state === 'other')

  check('git 报错 → unknown',
    (await repo.inspectRepo({ dir: ours, runGit: fakeGit({ throwOn: 'remote' }) })).state === 'unknown')
}

console.log('=== 标记文件 ===')
{
  fs.rmSync(stateRoot, { recursive: true, force: true })
  let called = 0
  const counted = async (...args) => { called++; return fakeGit({ origin: repo.REPO_URL, branch: 'main' })(...args) }

  repo.writeMarker('muted')
  check('写标记后 hasMarker 为真', repo.hasMarker() === true)
  // 显式给 waitForAdapter：万一有人删了标记短路，也不该在这条用例里等满 10 分钟
  const skipped = await genshinGate({ dir: makeRepo('marked'), runGit: counted, waitForAdapter: async () => false })
  check('标记存在 → 直接跳过', skipped.skipped === 'marked', JSON.stringify(skipped))
  check('跳过后一次 git 都不调', called === 0, String(called))
  fs.rmSync(repo.markerPath())

  const missing = await genshinGate({ dir: path.join(tmpDir, 'genshin-gate', 'absent'), runGit: counted, waitForAdapter: async () => false })
  check('没装 genshin → 跳过', missing.skipped === 'missing', JSON.stringify(missing))
}

console.log('=== 是特化版：写标记、不提示 ===')
{
  fs.rmSync(stateRoot, { recursive: true, force: true })
  const dir = makeRepo('ours-gate')
  fs.mkdirSync(path.join(dir, '.git'))
  let notified = 0
  const res = await genshinGate({
    dir,
    runGit: fakeGit({ origin: repo.REPO_URL, branch: 'main' }),
    waitForAdapter: async () => true,
    notify: async () => { notified++; return true }
  })
  check('判定为 ours', res.ok === true && res.state === 'ours', JSON.stringify(res))
  check('写了 detected 标记', repo.readMarker()?.reason === 'detected', JSON.stringify(repo.readMarker()))
  check('不打扰 master', notified === 0, String(notified))
}

console.log('=== 不是特化版：提示 master，同进程只提示一次 ===')
{
  fs.rmSync(stateRoot, { recursive: true, force: true })
  const dir = makeRepo('other-gate')
  fs.mkdirSync(path.join(dir, '.git'))
  const texts = []
  const deps = {
    dir,
    runGit: fakeGit({ origin: 'https://github.com/community/Genshin.git', branch: 'main' }),
    waitForAdapter: async () => true,
    notify: async text => { texts.push(text); return true }
  }
  const first = await genshinGate(deps)
  check('提示发出', first.notified === true && texts.length === 1, JSON.stringify(first))
  check('提示内容用的就是那段文案', texts[0] === GENSHIN_SWITCH_NOTICE)

  const second = await genshinGate(deps)
  check('同一进程不重复提示', second.skipped === 'notified' && texts.length === 1, JSON.stringify(second))
  check('不写标记（下次启动还要提示）', repo.hasMarker() === false)

  // 重置同进程标记，单独验「适配器没就绪」这一档
  globalThis[Symbol.for('axiu.genshinGate')].notified = false
  let notifiedBeforeReady = 0
  const noAdapter = await genshinGate({
    ...deps,
    waitForAdapter: async () => false,
    notify: async () => { notifiedBeforeReady++; return true }
  })
  check('适配器没就绪 → 跳过且不发', noAdapter.skipped === 'no-adapter' && notifiedBeforeReady === 0, JSON.stringify(noAdapter))
}

console.log('=== 文案逐字 ===')
{
  const must = [
    '[Axiu-Plugin] 当前 Genshin-Plugin 不是 AxiuCN/Genshin-Plugin 的 main',
    '· genshin 原生链路加固',
    '· Cookie 失效自动刷新',
    '· genshin 原生命令归属统一',
    '· Atlas-Plugin 的角色别名扩展（假如你有装）',
    '· 切换会把整个目录备份到 \\plugins\\genshin.bak',
    '· 切到阿修特化版，请发送：#切换genshin（备份 + 重新拉取，完成后请重启 bot）',
    '· 本条消息在bot每次启动时都会发送，为了避免骚扰，决定不切换阿修特化版请发送：#关闭genshin切换提示'
  ]
  for (const line of must) check('含：' + line.slice(0, 18) + '…', GENSHIN_SWITCH_NOTICE.includes(line))

  const copy = path.join(pluginRoot, '.dsh', '文案.md')
  if (fs.existsSync(copy)) {
    const want = fs.readFileSync(copy, 'utf8').replace(/\r\n/g, '\n').trim()
    check('.dsh/文案.md 整串一致', GENSHIN_SWITCH_NOTICE.replace(/\r\n/g, '\n').trim() === want)
  }
}

finish()
