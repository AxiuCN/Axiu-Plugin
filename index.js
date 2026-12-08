import fs from 'node:fs';
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'util';
import gsCfg from './model/gsCfg.js';

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const readdir = promisify(fs.readdir);

logger.info('----Axiu-Plugin----');
logger.info('Axiu-Plugin初始化中...');

// ---- 配置初始化 ----
const configDir = path.join(__dirname, 'config')
const configFile = path.join(configDir, 'config.yaml')
const exampleFile = path.join(configDir, 'config.yaml.example')

if (!fs.existsSync(configFile) && fs.existsSync(exampleFile)) {
  fs.copyFileSync(exampleFile, configFile)
  logger.info('[Axiu-Plugin] 已从 config.yaml.example 创建配置文件')
}

// ---- 版本门 ----
// B 层之后 genshin 只剩 model/ 转发桩；如果它仍带 apps/，两边会同时注册同名命令，
// 用户会看到重复回答或「权限不足」这类怪现象。这里只告警，不阻断加载。
const genshinApps = path.join(process.cwd(), 'plugins/genshin/apps')
if (fs.existsSync(genshinApps)) {
  logger.warn('[Axiu-Plugin] 检测到 genshin 仍是旧版（自带 apps/）——命令会与 Axiu 重复；请更新 Genshin-Plugin 到转发门面版本。')
}

// 验证码配置初始化 + GT-Manual 启动
gsCfg.copyPath();
gsCfg.startGT();

const files = await readdir('./plugins/Axiu-Plugin/apps').catch((err) => {
  logger.error(err);
});

// 仅保留 .js，且 import 与 apps 赋值遍历同一数组，避免非 JS 文件导致索引错位
const appFiles = Array.isArray(files) ? files.filter((file) => file.endsWith('.js')) : [];

const ret = await Promise.allSettled(appFiles.map((file) => import(`./apps/${file}`)));

const apps = {};
for (let i in appFiles) {
  const name = appFiles[i].replace('.js', '');

  if (ret[i].status !== 'fulfilled') {
    logger.error(`载入插件错误：${logger.red(name)}`);
    logger.error(ret[i].reason);
    continue;
  }
  apps[name] = ret[i].value[Object.keys(ret[i].value)[0]];
}

// ---- 启动编排 ----
// 清理 / 查询池重建 / 签到断点重跑都在 modules/startup/，这里只负责发起，
// 不 await：单任务失败只记 warn，绝不拖住插件加载（框架 plugin_load_timeout 只有 60 s）。
import('./modules/startup/index.js')
  .then(({ runStartup }) => runStartup())
  .catch((err) => logger.warn(`[Axiu-Plugin][启动] 编排异常: ${err?.message ?? err}`))

logger.info('Axiu-Plugin载入成功 owo');
logger.info('----Axiu-Plugin----');

export { apps };
