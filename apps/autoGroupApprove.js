import { fileURLToPath } from 'url'
import path from 'node:path'
import chokidar from 'chokidar'
import plugin from '../../../lib/plugins/plugin.js'
import { getGroupApproveConfig } from '../components/groupConfig.js'
import { handleRequest } from '../modules/groupApprove/ApproveManager.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const pluginRoot = path.join(__dirname, '..')
const GROUP_CONFIG_PATH = path.join(pluginRoot, 'config', 'group_config.yaml')

/**
 * 配置与监听器的共享状态
 *
 * 框架对带 `accept()` 的插件是**每次事件 `new i.class(e)`**（`loader.js:293`），
 * 每个加群申请都会跑一遍构造函数。把 YAML 读取和 `chokidar.watch` 放在实例上，
 * 监听器就会随申请次数累积（且从不 `close()`）。
 *
 * 状态挂在 `globalThis` 上，热重载（模块重新求值）后也能复用同一个监听器。
 */
const STATE_KEY = '__axiuGroupApproveState'

function getState () {
  if (!globalThis[STATE_KEY]) {
    globalThis[STATE_KEY] = {
      config: getGroupApproveConfig(pluginRoot),
      watcher: null
    }
  }
  return globalThis[STATE_KEY]
}

/** 监听 group_config.yaml，变更时重载黑白名单（幂等：已启动则直接返回） */
function watchGroupConfig () {
  const state = getState()
  if (state.watcher) return
  try {
    state.watcher = chokidar.watch(GROUP_CONFIG_PATH, {
      ignoreInitial: true,
      awaitWriteFinish: { stabilityThreshold: 500, pollInterval: 100 }
    })
    state.watcher.on('change', () => {
      state.config = getGroupApproveConfig(pluginRoot)
      logger?.info('[Axiu-Plugin] 入群审核配置已重载')
    })
    state.watcher.on('unlink', () => {
      state.config = getGroupApproveConfig(pluginRoot)
      logger?.info('[Axiu-Plugin] 入群审核配置文件已删除，使用默认配置')
    })
  } catch (err) {
    logger?.warn('[Axiu-Plugin] 群配置监听启动失败:', err?.message)
  }
}

watchGroupConfig()

export class autoGroupApprove extends plugin {
  constructor() {
    super({
      name: '[Axiu-Plugin] 自动入群审核',
      dsc: '根据黑白名单自动处理加群申请，否则@其他管理员',
      event: 'request.group.add',
      priority: 10
    })
    // 兜底：模块级已启动，这里只为「热重载后实例先于模块初始化」的极端情况兜一下
    watchGroupConfig()
  }

  async accept(e) {
    await handleRequest({ e, groupConfig: getState().config })
  }
}