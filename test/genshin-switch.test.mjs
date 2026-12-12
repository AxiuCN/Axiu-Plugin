/**
 * genshin 切换（model/genshinRepo.js 的 switchToOurRepo + apps/genshinSwitch.js）
 *
 * 覆盖：
 * - 已是特化版 → already，不动磁盘
 * - 已有旧备份 → 拒绝，原目录不动
 * - 正常路径：备份 → 浅克隆 → 换位，head 带回
 * - 克隆失败：清掉临时目录并把备份移回原位（不能留下空的 plugins/genshin）
 * - 备份目录不可建（被文件占位）→ busy
 * - 命令层：规则、权限、回执文案
 */
import fs from 'node:fs'
import path from 'node:path'
import { importMod, installFrameworkStubs, checker, tmpDir, pluginRoot } from './_helper.mjs'

installFrameworkStubs()
const { check, finish } = checker()

const repo = await importMod('model/genshinRepo.js')

const sandbox = path.join(tmpDir, 'genshin-switch')
/** 每个用例一个独立沙箱：<case>/plugins/genshin + <case>/plugins/genshin.bak */
function stage (name) {
  const root = path.join(sandbox, name, 'plugins')
  fs.rmSync(path.dirname(root), { recursive: true, force: true })
  const dir = path.join(root, 'genshin')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'index.js'), '// old customized genshin')
  return { root, dir, backup: path.join(root, 'genshin.bak') }
}

const oursGit = async args => (args.join(' ').includes('remote get-url') ? repo.REPO_URL + '\n' : 'main\n')

console.log('=== 已是特化版 ===')
{
  const { dir, backup } = stage('already')
  fs.mkdirSync(path.join(dir, '.git'))
  const touched = []
  const res = await repo.switchToOurRepo({
    dir,
    backup,
    runGit: async args => { touched.push(args[0]); return oursGit(args) }
  })
  check('回 already', res.code === 'already', JSON.stringify(res))
  check('不备份、不克隆', !fs.existsSync(backup) && touched.join(',').includes('remote'))
}

console.log('=== 已有旧备份 ===')
{
  const { dir, backup } = stage('backup-exists')
  fs.mkdirSync(path.join(backup, 'genshin'), { recursive: true })
  const res = await repo.switchToOurRepo({
    dir,
    backup,
    runGit: async () => { throw new Error('不该走到 git') }
  })
  check('回 backup-exists', res.code === 'backup-exists', JSON.stringify(res))
  check('原目录没动', fs.readFileSync(path.join(dir, 'index.js'), 'utf8').includes('old'))
}

console.log('=== 正常切换 ===')
{
  const { dir, backup } = stage('done')
  fs.mkdirSync(path.join(dir, 'config'))
  fs.writeFileSync(path.join(dir, 'config', 'custom.yaml'), 'enabled: true')
  const calls = []
  const runGit = async (args, opts) => {
    calls.push(args.join(' '))
    const cmd = args.join(' ')
    if (cmd.includes('remote get-url')) return 'https://github.com/community/Genshin.git\n'
    if (cmd.includes('rev-parse --abbrev-ref')) return 'main\n'
    if (args[0] === 'clone') {
      const target = args[args.length - 1]
      fs.mkdirSync(target, { recursive: true })
      fs.writeFileSync(path.join(target, 'index.js'), '// axiu facade')
      fs.mkdirSync(path.join(target, '.git'))
      return ''
    }
    if (cmd.includes('rev-parse --short')) return 'abc1234\n'
    return ''
  }
  const res = await repo.switchToOurRepo({ dir, backup, runGit })
  check('回 done 并带 head', res.code === 'done' && res.head === 'abc1234', JSON.stringify(res))
  check('新目录是特化版', fs.readFileSync(path.join(dir, 'index.js'), 'utf8').includes('axiu'))
  check('原配置同时出现在新目录和备份', [dir, path.join(backup, 'genshin')].every(root =>
    fs.readFileSync(path.join(root, 'config', 'custom.yaml'), 'utf8') === 'enabled: true'))
  check('旧目录进备份', fs.readFileSync(path.join(backup, 'genshin', 'index.js'), 'utf8').includes('old'))
  check('备份位置符合 genshin.bak/genshin', fs.existsSync(path.join(backup, 'genshin', 'index.js')))
  check('浅克隆', calls.some(c => c.startsWith('clone --depth 1')))
  check('没留下临时目录', !fs.existsSync(path.join(path.dirname(dir), '.genshin.new')))
}

console.log('=== 克隆失败要回滚 ===')
{
  const { dir, backup } = stage('clone-fail')
  const runGit = async args => {
    const cmd = args.join(' ')
    if (cmd.includes('remote get-url')) return 'https://github.com/community/Genshin.git\n'
    if (cmd.includes('rev-parse --abbrev-ref')) return 'main\n'
    if (args[0] === 'clone') {
      fs.mkdirSync(args[args.length - 1], { recursive: true })
      const err = new Error('failed')
      err.stderr = "fatal: unable to access 'https://github.com/AxiuCN/Genshin-Plugin.git/': timeout"
      throw err
    }
    return ''
  }
  const res = await repo.switchToOurRepo({ dir, backup, runGit })
  check('回 clone-failed 且带首行原因', res.code === 'clone-failed' && res.message.includes('unable to access'), JSON.stringify(res))
  check('原目录已还原', fs.existsSync(path.join(dir, 'index.js')) && fs.readFileSync(path.join(dir, 'index.js'), 'utf8').includes('old'))
  check('临时目录已清', !fs.existsSync(path.join(path.dirname(dir), '.genshin.new')))
}

console.log('=== 备份目录建不出来 ===')
{
  const { dir, backup } = stage('busy')
  fs.writeFileSync(backup, 'not a dir')
  const res = await repo.switchToOurRepo({
    dir,
    backup,
    runGit: async args => (args.join(' ').includes('remote get-url') ? 'https://github.com/community/Genshin.git\n' : 'main\n')
  })
  check('回 busy', res.code === 'busy', JSON.stringify(res))
  check('原目录没动', fs.existsSync(path.join(dir, 'index.js')))
}

console.log('=== 命令层接线 ===')
{
  const src = fs.readFileSync(path.join(pluginRoot, 'apps/genshinSwitch.js'), 'utf8')
  check('切换命令是 master', /#切换genshin/.test(src) && /fnc: 'switchGenshin', permission: 'master'/.test(src))
  check('关闭提示是 master', /fnc: 'muteNotice', permission: 'master'/.test(src))
  check('已是特化版回「你已切换」', src.includes("'你已切换'"))
  check('备份冲突文案', src.includes('已有旧备份，请先改名或删除'))
  check('占用文案', src.includes('目录被占用，请停 bot 后再试'))
  check('成功回执带备份路径与重启提示', src.includes('plugins/genshin.bak/genshin') && src.includes('请重启 bot 生效'))
  check('关闭提示回执', src.includes('已关闭 genshin 切换提示'))
  check('两种标记都写', src.includes("'switched'") && src.includes("'muted'"))
}

finish()
