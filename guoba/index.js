/**
 * guoba.support.js 的实现 —— 只做聚合：pluginInfo + schemas + 配置读写入口
 *
 * 配置读写（模板渲染 / 写前校验 / 原子替换 / 群规则原形态）全部在 ./config-handler.js，
 * 这里只负责把各功能模块的 schema 拼起来，加字段时改对应的 `guoba/<模块>.js`。
 */
import path from 'node:path'
import { fileURLToPath } from 'url'
import * as qrLoginMod from './qrLogin.js'
import * as groupApproveMod from './groupApprove.js'
import * as captchaMod from './captcha.js'
import * as signinMod from './signin.js'
import * as challengeMod from './challenge.js'
import * as proxySpeakMod from './proxySpeak.js'
import * as rankRefreshMod from './rankRefresh.js'
import { getConfigData, setConfigData } from './config-handler.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const PLUGIN_DIR = path.join(__dirname, '..')

export function supportGuoba () {
  return {
    pluginInfo: {
      name: 'Axiu-Plugin',
      title: '阿修插件',
      author: '@阿修Axiu',
      authorLink: 'https://github.com/AxiuCN',
      link: 'https://github.com/AxiuCN/Axiu-Plugin',
      isV3: true,
      isV2: false,
      description: '自动入群审核、代发言、米游社过码、米游社签到',
      icon: 'mdi:robot-outline',
      iconColor: '#1677ff',
      iconPath: path.join(PLUGIN_DIR, 'resources/images/Axiu.ico')
    },
    configInfo: {
      schemas: [
        ...qrLoginMod.getSchema(),
        ...signinMod.getSchema(),
        ...captchaMod.getSchema(),
        ...challengeMod.getSchema(),
        ...groupApproveMod.getSchema(),
        ...proxySpeakMod.getSchema(),
        ...rankRefreshMod.getSchema()
      ],

      getConfigData,
      setConfigData
    }
  }
}
