/**
 * Genshin-Plugin 仓库识别与切换
 *
 * 判定只看仓库身份（origin + 分支），不看目录结构：
 *   origin 归一化后等于 `axiucn/genshin-plugin` 且分支是 `main` → 视为阿修特化版。
 * 判定结果写 `data/genshin/verified.json`，之后启动只查这个文件，不再调 git（避免拖慢启动）。
 *
 * `#切换genshin` 的做法是「整目录备份 + 重新浅克隆」，不做 checkout/pull：
 * 备份成 `plugins/genshin.bak/genshin/`（框架只扫一层，里面的 index.js 不会被加载）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = path.resolve(__dirname, '..')
const PLUGINS_DIR = path.resolve(PLUGIN_ROOT, '..')

/** 阿修特化的 Genshin-Plugin */
export const REPO_URL = 'https://github.com/AxiuCN/Genshin-Plugin.git'
/** 归一化后的仓库标识（大小写不敏感比较） */
export const REPO_ID = 'axiucn/genshin-plugin'
export const REPO_BRANCH = 'main'

const execFileAsync = promisify(execFile)

/** 默认 git 执行器（3 秒超时；克隆单独给长超时） */
async function defaultRunGit (args, { cwd, timeout = 3000 } = {}) {
  const { stdout } = await execFileAsync('git', args, { cwd, timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024 })
  return String(stdout || '')
}

/**
 * 把各种写法的仓库地址归一化成 `owner/repo`（小写）
 * @param {string} url
 * @returns {string}
 */
export function normalizeRepo (url = '') {
  const raw = String(url).trim()
  if (!raw) return ''
  let pathname = raw
  const scp = /^[^@/]+@[^:]+:(.+)$/.exec(raw)
  if (scp) {
    pathname = scp[1]
  } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    try {
      pathname = new URL(raw).pathname
    } catch {
      pathname = raw
    }
  }
  return pathname.replace(/^\/+/, '').replace(/\.git$/i, '').replace(/\/+$/, '').toLowerCase()
}

/** genshin 插件目录（测试可用 AXIU_GENSHIN_DIR 重定向） */
export function genshinDir () {
  return process.env.AXIU_GENSHIN_DIR || path.join(PLUGINS_DIR, 'genshin')
}

/** 备份目录：`plugins/genshin.bak`（测试可用 AXIU_GENSHIN_BACKUP_DIR 重定向） */
export function backupRoot () {
  return process.env.AXIU_GENSHIN_BACKUP_DIR || path.join(PLUGINS_DIR, 'genshin.bak')
}

/** 状态目录：`data/genshin`（测试可用 AXIU_GENSHIN_STATE_DIR 重定向） */
export function stateDir () {
  return process.env.AXIU_GENSHIN_STATE_DIR || path.join(PLUGIN_ROOT, 'data', 'genshin')
}

/** 标记文件：存在即跳过检测与提示 */
export function markerPath () {
  return path.join(stateDir(), 'verified.json')
}

/**
 * 读标记
 * @returns {object|null}
 */
export function readMarker () {
  try {
    return JSON.parse(fs.readFileSync(markerPath(), 'utf8'))
  } catch {
    return null
  }
}

/** 标记文件是否存在（只看存在性，不解析内容） */
export function hasMarker () {
  return fs.existsSync(markerPath())
}

/**
 * 写标记（三种来源共用同一个文件，避免「已确认」和「已关闭」两份文件互相矛盾）
 * @param {'detected'|'switched'|'muted'} reason
 * @param {object} [extra]
 * @returns {object}
 */
export function writeMarker (reason, extra = {}) {
  const value = { reason, at: new Date().toISOString(), ...extra }
  fs.mkdirSync(stateDir(), { recursive: true })
  fs.writeFileSync(markerPath(), JSON.stringify(value, null, 2), 'utf8')
  return value
}

/**
 * 识别仓库状态
 * @param {{dir?: string, runGit?: Function}} [deps]
 * @returns {Promise<{state: 'missing'|'not-repo'|'ours'|'other'|'unknown', origin?: string, branch?: string}>}
 */
export async function inspectRepo ({ dir = genshinDir(), runGit = defaultRunGit } = {}) {
  if (!fs.existsSync(dir)) return { state: 'missing' }
  if (!fs.existsSync(path.join(dir, '.git'))) return { state: 'not-repo' }
  try {
    const origin = String(await runGit(['remote', 'get-url', 'origin'], { cwd: dir })).trim()
    const branch = String(await runGit(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir })).trim()
    const ours = normalizeRepo(origin) === REPO_ID && branch === REPO_BRANCH
    return { state: ours ? 'ours' : 'other', origin, branch }
  } catch {
    return { state: 'unknown' }
  }
}

/** 取错误首行（回执里只放一行，不带堆栈） */
function firstLine (err) {
  const text = String(err?.stderr || err?.message || err || '')
  return text.split(/\r?\n/).map(s => s.trim()).filter(Boolean)[0] || '未知错误'
}

/**
 * 切换到阿修特化版：备份 → 浅克隆 → 换位
 *
 * 失败一律回滚：克隆/换位出错时把备份移回原位，绝不留下空的 `plugins/genshin`。
 * @param {{dir?: string, backup?: string, runGit?: Function}} [deps]
 * @returns {Promise<{ok: boolean, code: 'already'|'done'|'backup-exists'|'busy'|'clone-failed'|'swap-failed', head?: string, backup?: string, message?: string}>}
 */
export async function switchToOurRepo ({ dir = genshinDir(), backup = backupRoot(), runGit = defaultRunGit } = {}) {
  const info = await inspectRepo({ dir, runGit })
  if (info.state === 'ours') return { ok: true, code: 'already' }

  const target = path.join(backup, 'genshin')
  if (fs.existsSync(target)) return { ok: false, code: 'backup-exists' }

  const existed = fs.existsSync(dir)
  const restore = () => {
    if (!existed) return
    try {
      fs.renameSync(target, dir)
    } catch { /* 交给回执里的路径说明 */ }
  }

  if (existed) {
    try {
      fs.mkdirSync(backup, { recursive: true })
      fs.renameSync(dir, target)
    } catch (err) {
      return { ok: false, code: 'busy', message: firstLine(err) }
    }
  }

  const temp = path.join(path.dirname(dir), '.genshin.new')
  fs.rmSync(temp, { recursive: true, force: true })
  try {
    await runGit(['clone', '--depth', '1', '--branch', REPO_BRANCH, REPO_URL, temp], {
      cwd: path.dirname(dir),
      timeout: 120000
    })
  } catch (err) {
    fs.rmSync(temp, { recursive: true, force: true })
    restore()
    return { ok: false, code: 'clone-failed', message: firstLine(err) }
  }

  try {
    const config = path.join(target, 'config')
    if (existed && fs.existsSync(config)) fs.cpSync(config, path.join(temp, 'config'), { recursive: true })
    fs.renameSync(temp, dir)
  } catch (err) {
    fs.rmSync(temp, { recursive: true, force: true })
    restore()
    return { ok: false, code: 'swap-failed', message: firstLine(err) }
  }

  let head = ''
  try {
    head = String(await runGit(['rev-parse', '--short', 'HEAD'], { cwd: dir })).trim()
  } catch { /* HEAD 只是回执装饰，取不到不影响结果 */ }

  return { ok: true, code: 'done', head, backup: existed ? target : '' }
}
