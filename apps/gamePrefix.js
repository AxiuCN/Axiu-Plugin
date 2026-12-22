/** 新游戏命令前缀（沿用 kissnavel/genshin 的约定）
 *
 * 崩三 ! / ！、崩二 ¥ / ￥、未定 &、星布谷地 ， / ,，以及中文名/别名；
 * 框架只认 `*`（星铁）与 `%`（绝区零），其余游戏的符号与中文写法在这里统一改写为
 * 规范的 `#<短名><命令>` 并设置 `e.game`。只在后面紧跟 Axiu 自己的命令关键字时改写，
 * 避免抢走其它插件以同样符号开头的消息。
 */
import plugin from '../../../lib/plugins/plugin.js'
import { ACCOUNT_COMMANDS } from '../components/accountCommands.js'
import { GAME_MAP } from '../components/games.js'

/** 各新游戏的前缀写法（长名在前，避免被短名截胡） */
const PREFIX_DEFS = [
  { game: 'bh3', reg: /^#?(?:！|!|崩坏三|崩坏3|崩三)\s*/ },
  { game: 'bh2', reg: /^#?(?:￥|¥|崩坏学园2|崩坏2|崩坏二|崩二)\s*/ },
  { game: 'wd', reg: /^#?(?:&|未定事件簿|未定)\s*/ },
  { game: 'pet', reg: /^#?(?:，|,|星布谷地|星布)\s*/ }
]

export class GamePrefix extends plugin {
  constructor () {
    super({
      name: '[Axiu-Plugin] 游戏前缀',
      dsc: '新游戏命令前缀（! ¥ & ，与中文名）规范化',
      event: 'message',
      priority: -10001
    })
  }

  /**
   * 框架在规则匹配前调用；命中就改写 e.msg 并设置 e.game
   * @param {object} e 事件
   */
  accept (e) {
    const msg = e?.msg
    if (typeof msg !== 'string' || !msg) return
    for (const def of PREFIX_DEFS) {
      const match = def.reg.exec(msg)
      if (!match) continue
      const rest = msg.slice(match[0].length)
      const candidate = `#${GAME_MAP[def.game].short}${rest}`
      if (!ACCOUNT_COMMANDS.some(re => re.test(candidate))) return
      e.game = def.game
      e.msg = candidate
      return
    }
  }
}
