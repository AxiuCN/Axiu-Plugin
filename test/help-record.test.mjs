/**
 * 记录帮助（apps/help.js 的 #记录帮助 + resources/help/record.*）
 *
 * 覆盖：
 * - 命令正则：原神/星铁前缀都能命中，不误吃 #记录 之类的其它命令，#Axiu帮助 不受影响
 * - 内容结构：区块标题/内容行齐全、行内命令高亮取值合法、没有残留模板语法
 * - 模板编译：art-template 真实编译，区块与命令都以原始 HTML 输出（不被转义）、CSS 链接存在
 * - 空数据：blocks 为空或缺标题时不抛错（命令只会出一张空卡片，不会报错崩掉）
 *
 * 不联网、不出图。
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { appRoot, checker, importMod, installFrameworkStubs, pluginRoot } from './_helper.mjs'

const { check, finish } = checker()
installFrameworkStubs()
// help.js 用框架注入的全局 plugin 基类，测试里给个最小实现
if (!globalThis.plugin) {
  globalThis.plugin = class {
    constructor (options = {}) { Object.assign(this, options) }
  }
}

const resRoot = path.join(pluginRoot, 'resources', 'help')
const tplPath = path.join(resRoot, 'record.html')
const cssPath = path.join(resRoot, 'record.css')

const require = createRequire(path.join(appRoot, 'package.json'))
const tplModule = require('art-template')
const template = tplModule.default || tplModule

/** 编译模板；返回 { ok, html, error } */
const compile = (data) => {
  try {
    const html = template.compile(fs.readFileSync(tplPath, 'utf8'), { filename: tplPath, cache: false })({
      _res_path: path.join(pluginRoot, 'resources').replace(/\\/g, '/'),
      pluResPath: path.join(pluginRoot, 'resources').replace(/\\/g, '/') + '/',
      defaultLayout: path.join(pluginRoot, 'resources', 'common', 'layout', 'default.html'),
      sys: { copyright: 'test' },
      ...data
    })
    return { ok: true, html }
  } catch (err) {
    return { ok: false, error: err?.message ?? String(err) }
  }
}

/* ==================== 【1】命令正则 ==================== */

console.log('【1】命令正则')
const { HelpApp } = await importMod('apps/help.js')
{
  const app = new HelpApp()
  const fncOf = (msg) => app.rule.find(r => new RegExp(r.reg).test(msg))?.fnc
  check('#记录帮助', fncOf('#记录帮助') === 'recordHelp', fncOf('#记录帮助'))
  check('#抽卡帮助', fncOf('#抽卡帮助') === 'recordHelp', fncOf('#抽卡帮助'))
  check('#星铁记录帮助（*记录帮助 被框架标准化）', fncOf('#星铁记录帮助') === 'recordHelp', fncOf('#星铁记录帮助'))
  check('#原神记录帮助', fncOf('#原神记录帮助') === 'recordHelp', fncOf('#原神记录帮助'))
  check('#记录 不匹配', fncOf('#记录') === undefined, String(fncOf('#记录')))
  check('#记录帮助一下 不匹配', fncOf('#记录帮助一下') === undefined, String(fncOf('#记录帮助一下')))
  check('#Axiu帮助 仍走主帮助', fncOf('#Axiu帮助') === 'help', fncOf('#Axiu帮助'))
  // #记录帮助 与 genshin apps/gcLog.js(priority 300) 同名，本插件必须更早执行才轮得到
  check('priority 早于 genshin gcLog(300)', app.priority < 300, String(app.priority))
}

/* ==================== 【2】内容结构 ==================== */

console.log('\n【2】内容结构（help-cfg.js 的 recordHelp）')
const cfgMod = await importMod('resources/help/help-cfg.js')
const cfg = cfgMod.recordHelp
{
  check('有标题与副标题', !!cfg?.title && !!cfg?.subTitle, JSON.stringify({ t: cfg?.title, s: cfg?.subTitle }))
  check('区块数量足够（否则说明内容被删空）', Array.isArray(cfg?.blocks) && cfg.blocks.length >= 3, String(cfg?.blocks?.length))

  const badTitle = cfg.blocks.filter(b => !b?.title).length
  const badLines = cfg.blocks.filter(b => !Array.isArray(b?.lines) || b.lines.length < 2).length
  check('每个区块都有标题', badTitle === 0, `${badTitle} 个缺标题`)
  check('每个区块至少两行内容', badLines === 0, `${badLines} 个内容不足`)
  check('有「推荐」标记', cfg.blocks.some(b => b.tag === '推荐'))

  const lines = cfg.blocks.flatMap(b => b.lines)
  const cmds = lines.flatMap(line => [...String(line).matchAll(/<span class="cmd">([^<]*)<\/span>/g)].map(m => m[1]))
  check('行内高亮了命令', cmds.length >= 8, String(cmds.length))
  check('高亮内容都是命令（# 或 * 开头，可带参数）', cmds.every(c => /^[#*]\S/.test(c)), cmds.filter(c => !/^[#*]\S/.test(c)).join('|'))
  check('没有残留模板语法（{ { / <% ）', !lines.some(l => /\{\{|<%/.test(String(l))), lines.filter(l => /\{\{|<%/.test(String(l))).join('|'))

  const all = lines.join('\n')
  for (const cmd of ['#扫码登录', '#更新抽卡记录', '#导入记录', '#导出记录', '*更新星铁抽卡记录']) {
    check(`提到了 ${cmd}`, all.includes(cmd))
  }
  check('主帮助里也列出了 #记录帮助',
    cfgMod.helpList.some(g => g.list.some(i => i.title === '#记录帮助')))
}

/* ==================== 【3】模板编译 ==================== */

console.log('\n【3】模板真实编译')
{
  const res = compile(cfg)
  check('编译成功', res.ok === true, res.error)
  const html = res.html || ''
  check('标题与副标题进入 HTML', html.includes(cfg.title) && html.includes(cfg.subTitle), html.slice(0, 120))
  check('每个区块标题都渲染', cfg.blocks.every(b => html.includes(b.title)), cfg.blocks.map(b => b.title).join('|'))
  check('推荐标签渲染成 record-tag', html.includes('<span class="record-tag">推荐</span>'))
  check('命令高亮以原始 HTML 输出（未被转义）', html.includes('<span class="cmd">#导入记录</span>') && !html.includes('&lt;span'), html.includes('&lt;span') ? '被转义' : '')
  check('没有残留模板语法', !html.includes('{{'), (html.match(/\{\{[^}]*\}\}/) || [''])[0])
  check('版式链接到 index.css 与 record.css（同一套深色卡片）',
    html.includes('/help/index.css') && html.includes('/help/record.css'))
  check('引用的两份样式表都存在',
    fs.existsSync(path.join(resRoot, 'index.css')) && fs.existsSync(cssPath))
}
{
  const res = compile({ title: '抽卡记录帮助', subTitle: '', blocks: [] })
  check('空区块不抛错', res.ok === true, res.error)
  check('空区块不渲染卡片', !/class="cont-box"/.test(res.html || ''), (res.html || '').includes('cont-box') ? '仍有卡片' : '')
}
{
  const res = compile({})
  check('缺标题也不抛错（命令最多出一张空图）', res.ok === true, res.error)
}

/* ==================== 【4】样式口径 ==================== */

console.log('\n【4】样式')
{
  const css = fs.readFileSync(cssPath, 'utf8')
  check('.record-line 有定义', /\.record-line\s*\{/.test(css))
  check('.record-tag 有定义', /\.record-tag\s*\{/.test(css))
  check('.cmd 有定义', /\.cmd\s*\{/.test(css))
  check('模板没有引用图片（记录帮助只用文字）', !/src=/.test(fs.readFileSync(tplPath, 'utf8')))
}


console.log('=== 帮助图：主图 / 主人图 ===')
{
  const { helpList, masterList } = await importMod('resources/help/help-cfg.js')
  const titles = list => list.flatMap(g => g.list.map(i => i.title)).join(' ')
  const mainTitles = titles(helpList)
  const masterTitles = titles(masterList || [])

  check('主图 7 个板块', helpList.length === 7, String(helpList.length))
  check('主人图 5 个板块', (masterList || []).length === 5, String((masterList || []).length))
  check('排行榜单独成板块（方便以后加玩法）', helpList.some(g => g.group === '排行榜'))
  check('日常查询把体力/札记/总览/兑换码收在一起',
    helpList.some(g => g.group === '日常查询' && /#体力/.test(titles([g])) && /#原石/.test(titles([g])) && /#探索/.test(titles([g])) && /#兑换码/.test(titles([g]))))
  check('终局挑战原神/星铁合并成一个板块', helpList.some(g => g.group === '终局挑战' && g.list.length === 2 && /#深渊/.test(titles([g])) && /\*末日/.test(titles([g]))))
  check('排行榜板块含圣遗物/遗器总榜', helpList.some(g => g.group === '排行榜' && /圣遗物总榜/.test(titles([g]))))
  check('主图不出现主人专属命令', !/#全部签到|#代@|#切换genshin|#初始化签到环境|#签到名单列表/.test(mainTitles), mainTitles.slice(0, 120))
  check('主人图包含这些命令', /#全部签到/.test(masterTitles) && /#代@/.test(masterTitles) && /#切换genshin/.test(masterTitles), masterTitles.slice(0, 120))
  check('账号与登录含云游戏扫码与删除 ck/sk',
    helpList.some(g => g.group === '账号与登录' && /#云游戏扫码登录/.test(titles([g])) && /#删除ck/.test(titles([g]))))
  check('兑换码写作 #*%兑换码', helpList.some(g => /#\*%兑换码/.test(titles([g]))))
  check('不再出现已退役的 #注册自动签到', !/#注册自动签到/.test(mainTitles))
  check('主图条目数不膨胀（≤ 24 条）', helpList.reduce((n, g) => n + g.list.length, 0) <= 24, String(helpList.reduce((n, g) => n + g.list.length, 0)))

  const src = fs.readFileSync(new URL('../apps/help.js', import.meta.url), 'utf8')
  check('主人判定后才多发一张（if (e.isMaster)）', /if \(e\.isMaster\)/.test(src))
  check('帮助命令至少两次 reply（主图 + 主人图）', (src.match(/await e\.reply\(/g) || []).length >= 2)
  check('不再用 auth=master 过滤（主人图独立配置）', !src.includes("group.auth === 'master'"))
}

finish()
