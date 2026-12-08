/**
 * 一次性磁盘清理 —— **整份文件都是临时的**，到期（2026-12-31）整体删除
 *
 * 只处理**已退役**的路径，不动仍在使用的子模块与用户数据：
 *   ① `pruneRetiredSubmodules()`：MihoyoBBSTools 的三处子模块残留
 *      （工作目录 / .git/config 段 / .git/modules 对象）
 *
 * 为什么需要：`git pull` 不会删除子模块的工作目录（它带自己的 .git，对主仓库是未跟踪内容），
 * 留着就是几十 MB 死代码 + 用户旧凭据副本。
 *
 * 到期处理方式（与 Atlas 的 LegacyCleanup 同一套口径）：
 * **删本文件 + `modules/startup/index.js` 里的一行 + `test/legacy-cleanup.test.mjs` + 各册对应段落**。
 */
import fs from 'node:fs'
import path from 'node:path'

/** 已退役的子模块（相对 bot 根） */
const RETIRED = {
  /** 子模块挂载点 */
  workDir: 'plugins/Axiu-Plugin/tool/MihoyoBBSTools/MihoyoBBSTools',
  /** git 的模块缓存目录 */
  modulesDir: 'plugins/Axiu-Plugin/.git/modules/tool/MihoyoBBSTools/MihoyoBBSTools',
  /** .git/config 里的段名 */
  configSection: 'submodule.tool/MihoyoBBSTools/MihoyoBBSTools'
}

/**
 * 从 .git/config 里摘掉指定子模块段（整段，含其后的缩进行）
 * @param {string} file
 * @param {string} section
 * @returns {boolean} 是否有改动
 */
function removeGitConfigSection (file, section) {
  if (!fs.existsSync(file)) return false
  let text
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch {
    return false
  }
  const lines = text.split(/\r?\n/)
  const out = []
  let skip = false
  for (const line of lines) {
    if (line.trim() === `[${section}]`) {
      skip = true
      continue
    }
    // 段内的缩进行（键值对）一起跳过；遇到下一个段头恢复
    if (skip && /^\s/.test(line) && line.trim() !== '') continue
    skip = false
    out.push(line)
  }
  const next = out.join('\n')
  if (next === text) return false
  try {
    fs.writeFileSync(file, next, 'utf8')
    return true
  } catch {
    return false
  }
}

/**
 * 清理已退役子模块的三处残留
 * @param {{root?: string}} [deps]
 * @returns {Promise<{removed: string[]}>}
 */
export async function pruneRetiredSubmodules (deps = {}) {
  const root = deps.root || process.cwd()
  const removed = []

  const workDir = path.join(root, RETIRED.workDir)
  try {
    if (fs.existsSync(workDir)) {
      fs.rmSync(workDir, { recursive: true, force: true })
      removed.push('workdir')
    }
  } catch (err) {
    logger?.warn(`[Axiu-Plugin][LegacyCleanup] 删除子模块工作目录失败: ${err.message}`)
  }

  const modulesDir = path.join(root, RETIRED.modulesDir)
  try {
    if (fs.existsSync(modulesDir)) {
      fs.rmSync(modulesDir, { recursive: true, force: true })
      removed.push('modules')
    }
  } catch (err) {
    logger?.warn(`[Axiu-Plugin][LegacyCleanup] 删除 .git/modules 失败: ${err.message}`)
  }

  try {
    if (removeGitConfigSection(path.join(root, '.git', 'config'), RETIRED.configSection)) {
      removed.push('gitconfig')
    }
  } catch (err) {
    logger?.warn(`[Axiu-Plugin][LegacyCleanup] 清理 .git/config 失败: ${err.message}`)
  }

  if (removed.length) {
    logger?.info(`[Axiu-Plugin][LegacyCleanup] 已清理退役子模块残留: ${removed.join(', ')}`)
  }
  return { removed }
}

/**
 * 启动任务入口
 * @param {{root?: string}} [deps]
 * @returns {Promise<{removed: string[]}>}
 */
export async function runLegacyCleanup (deps = {}) {
  try {
    return await pruneRetiredSubmodules(deps)
  } catch (err) {
    logger?.warn(`[Axiu-Plugin][LegacyCleanup] 清理异常: ${err.message}`)
    return { removed: [] }
  }
}
