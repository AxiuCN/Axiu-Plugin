/**
 * 一次性磁盘清理（modules/startup/tasks/legacyCleanup.js）
 *
 * 整份实现都是临时机制（2026-12-31 到期），但「删错了」的代价是用户数据，
 * 所以按目标路径逐条钉死：
 * - 三处残留（工作目录 / .git/modules / .git/config 段）都能清掉
 * - 幂等：第二次跑什么都不做
 * - 只摘目标段，.git/config 里别的段原样保留
 * - 目标不存在时是空操作
 */
import fs from 'node:fs'
import path from 'node:path'
import { importMod, installFrameworkStubs, checker, tmpDir } from './_helper.mjs'

installFrameworkStubs()
const { check, finish } = checker()

const { pruneRetiredSubmodules } = await importMod('modules/startup/tasks/legacyCleanup.js')

const root = path.join(tmpDir, 'legacy-cleanup-root')
fs.rmSync(root, { recursive: true, force: true })

const workDir = path.join(root, 'plugins/Axiu-Plugin/tool/MihoyoBBSTools/MihoyoBBSTools')
const modulesDir = path.join(root, 'plugins/Axiu-Plugin/.git/modules/tool/MihoyoBBSTools/MihoyoBBSTools')
const gitConfig = path.join(root, '.git/config')

fs.mkdirSync(path.join(workDir, 'sub'), { recursive: true })
fs.writeFileSync(path.join(workDir, 'sub', 'leak.txt'), 'old credential')
fs.mkdirSync(modulesDir, { recursive: true })
fs.writeFileSync(path.join(modulesDir, 'objects'), 'x')
fs.mkdirSync(path.dirname(gitConfig), { recursive: true })
fs.writeFileSync(gitConfig, [
  '[core]',
  '\trepositoryformatversion = 0',
  '[submodule.tool/MihoyoBBSTools/MihoyoBBSTools]',
  '\turl = https://example.invalid/x.git',
  '\tactive = true',
  '[remote "origin"]',
  '\turl = https://example.invalid/main.git',
  ''
].join('\n'), 'utf8')

console.log('=== 首次清理 ===')
{
  const res = await pruneRetiredSubmodules({ root })
  check('三处残留全部清掉', res.removed.sort().join(',') === 'gitconfig,modules,workdir', JSON.stringify(res.removed))
  check('工作目录已删除', !fs.existsSync(workDir))
  check('.git/modules 已删除', !fs.existsSync(modulesDir))
  const cfg = fs.readFileSync(gitConfig, 'utf8')
  check('目标段已摘掉', !cfg.includes('MihoyoBBSTools'))
  check('别的段原样保留', cfg.includes('[core]') && cfg.includes('[remote "origin"]') && cfg.includes('main.git'))
}

console.log('=== 幂等 ===')
{
  const res = await pruneRetiredSubmodules({ root })
  check('第二次跑什么都不做', res.removed.length === 0, JSON.stringify(res.removed))
}

console.log('=== 目标不存在 ===')
{
  const empty = path.join(tmpDir, 'legacy-cleanup-empty')
  fs.rmSync(empty, { recursive: true, force: true })
  fs.mkdirSync(empty, { recursive: true })
  const res = await pruneRetiredSubmodules({ root: empty })
  check('空目录是空操作', res.removed.length === 0, JSON.stringify(res.removed))
}

finish()
