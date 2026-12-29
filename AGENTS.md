# AGENTS.md

This file provides project-level guidance to AI coding agents (DSH) when working with code in this repository.

## 项目概况

Axiu-Plugin — 阿修自用 Yunzai-Bot v3 插件，ESM（`"type": "module"`），GPLv3。

> **迁移说明**：MCSM 面板管理功能已迁移到独立插件 [MCSM-Plugin](../MCSM-Plugin/)。

> **鸣谢**：感谢 [FurinaWai77](https://github.com/FurinaWai77) 为本项目提供代码审查与修复建议（审查基准 e9c4dae + 7fa4b3d - 88affaf），详见 `.dsh/已归档外部审核/Axiu-Plugin-code-review-handled.md` 处理归档；签到架构、过码桥接、计划式调度思路借鉴 [Lotus-Plugin](https://github.com/MOPELotus/Lotus-Plugin)，星铁抽卡记录同步思路参考其重制版 Lotus-ReFactor（本地副本位置见 `docs/private/本机工作区.md`，**该目录不入库**）。

当前提供自动入群审核、代发言、米游社过码、扫码登录、扫码互通、账号管理、体力查询、数据总览、札记查询、抽卡记录管理（含 UIGF 导入导出）、星铁终局挑战、原神终局挑战、米游社签到（JS 自实现，含社区与云游戏签到：云原神 / 云绝区零）、圣遗物/遗器总榜、排行榜定时刷新十五个功能，另有 `#Axiu帮助` 帮助图。

**新增功能**：在 `apps/` 下新建一个 `.js` 文件（export 一个继承 `plugin` 的 class），`index.js` 自动发现并加载，无需修改入口文件。

### 快速参考

| 功能 | 文件 | 事件 | 注册方式 | 权限 |
|------|------|------|---------|------|
| 星铁终局挑战 | `apps/challenge.js` | `message` | `rule[]`（`*末日` / `*混沌` / `*仲裁` / `*虚构` 6 条 + 排行 `*排名` 3 条） | all |
| 原神终局挑战 | `apps/challenge.js` | `message` | `rule[]`（`#深渊` / `#剧诗` / `#危战` 等 8 条 + 排行 `#排名` 3 条） | all |
| 自动入群审核 | `apps/autoGroupApprove.js` | `request.group.add` | `accept()` | — |
| 代发言 | `apps/proxySpeak.js` | `message` | `rule[]`（`#代`） | master |
| 米游社过码 | `apps/captchaHandler.js` | `mys.req.err` | `handler[]` | — |
| 扫码登录 | `apps/qrLogin.js` | `message` | `rule[]`（`#扫码` / `#刷新ck`），priority **-10000**（stoken 体系最前）；**账号类命令，不处理 `@`，只作用于发送者**。CK 与 SK 账号必须一致，手动刷新和自动续票均核对原绑定，保存 SK 前再次核对账号行，CK 与归属同事务提交，CK、SK 都成功后才广播 | all |
| 扫码互通 | `apps/bindInterop.js` | `message` | `rule[]`（`stoken=…` 串 / cookie 串，重组前核对原始账号字段，静默绑定、仅私聊，priority 400） | all |
| 云游戏授权 | `apps/cloudQr.js` | `message` | `rule[]`（`#云游戏扫码(登录\|登陆)` 及云原神/星铁/绝区零写法），priority **-10000** | all |
| 账号管理 | `apps/account.js` | `message` | `rule[]`（`#我的ck` / `#我的sk` / `#uid` / `#uidN`（仅 SK 时提示先登记） / `#绑定uid` / `#删除uidN`（只撤销本游戏手动登记，保留 CK 和 SK，UID 单独保存失败时恢复缓存，含 `#删除uid 1`、`#解绑uidN`）/ `#删除ck\|sk [N]`（不带序号删当前生效账号，归属明确、同账号有非空自有 SK 且无外部副本时才级联，删除命令不向下游传递，拒绝零序号、空加号和重复加号） / `#检查ck状态`；均带可选游戏组 `#`原神 / `*`星铁 / `%`绝区零 / `!`崩三 / `¥`崩二 / `&`未定 / `，`星布（也可写中文名），序号按分区），priority **-10000** | all |
| 新游戏命令前缀 | `apps/gamePrefix.js` | `message` | `accept()`（`! ¥ & ，` 与中文名 → `#崩三/#崩二/#未定/#星布` 并设 `e.game`，只改写 Axiu 命令） | — |
| 体力查询 | `apps/dailyNote.js` | `message` | `rule[]`（`#体力` / `#树脂` / `#星铁体力`；可用 `@` 查他人） | all |
| 数据总览 | `apps/roleIndex.js` | `message` | `rule[]`（`#探索` / `#宝箱` / `#成就` / `#尘歌壶` / `#家园` / `#声望`，6 条 rule 共用 1 个 fnc；可用 `@` 查他人） | all |
| 札记查询 | `apps/ledger.js` | `message` | `rule[]`（`#原石` / `#星琼` / `#札记` 可带月份；`#原石统计` / `#去年原石统计`；`#原石任务` 补录；前两组可用 `@` 查他人） | 任务仅 master |
| 原神抽卡记录 | `apps/gsGachaLog.js` | `message` | `rule[]`（`#更新抽卡记录` / `#更新小助手抽卡记录` / `#获取抽卡链接`）；**`#更新抽卡记录` 支持 `@` 他人**。凭据按目标 UID 匹配，群内存档错误不回显路径 | all |
| 星铁抽卡记录 | `apps/srGachaLog.js` | `message` | `rule[]`（`*更新星铁抽卡记录` / `*获取星铁抽卡链接`）；**`*更新星铁抽卡记录` 支持 `@` 他人**。已有卡池读档异常时保留原件并停止更新 | all |
| 抽卡记录导入导出 | `apps/gachaTransfer.js` | `message` | `rule[]`（`#导入记录` / `#导出记录`，星铁走 `*` 前缀；群聊需「强制」） | all |
| 全部抽卡记录 | `apps/gachaAllLog.js` | `message` | `rule[]`（`#全部记录` / `#全部抽卡记录`，星铁走 `*` 前缀；可用 `@` 查他人的本地记录；单池记录与统计归 miao）。四星间隔按剔除未知五星区间后的记录计算 | all |
| 兑换码 | `apps/exchange.js` | `message` | `rule[]`（`#兑换码` 四游戏查询；`#兑换码使用 <cdk>` 仅国际服） | all |
| 米游社签到 | `apps/signin.js`（批量链在 `modules/signin/batch.js`） | `message` + `task[]` | `rule[]`（`#签到` / `#签到状态` / `#全部签到` + 1 个定时任务）；有 CK 才签（原神 / 星铁 / 绝区零 / 崩坏3 / 崩坏学园2 / 未定事件簿 / 星布谷地，均国服，新游戏默认开；因缘精灵只在 `components/games.js` 占位），社区签到默认开、帖子任务默认关；云游戏（云原神 / 云绝区零）按「该游戏有 CK」参与，凭据由 v2 stoken 自动获取，云星铁不做。新游戏 region 用角色列表缓存（`model/mys/gameRegion.js`）。启动补签限当天有计划且已到最后一个计划点，锅巴保存时校验调度时间；批量只签「所在群成员 + 好友」（`signin.scopeFilter`），范围只认真实适配器（排除 stdin 假 bot），启动补签等适配器实时名单、超时回退全量，范围不完整不写 done；离群者跳过但保留凭据 | all（`#全部签到` 为 master） |
| 离群凭证体检 | `apps/credential.js` | `message` | `rule[]`（`#凭证体检` / `#清理离群凭证 [qq]` + `确认清理` / `#保留凭证 <qq>` / `#取消保留凭证 <qq>` / `#保留凭证列表`），priority 5。群成员、好友或保留名单读取不完整时暂停体检和清理，确认时重新核对离群名单及账号归属 | master |
| 圣遗物/遗器总榜 | `apps/artisRank.js` | `message` | `rule[]`（本群 `#圣遗物总榜` / `#遗器总榜` + 全局 `#全局圣遗物总榜` / `#全局遗器总榜`，星铁走 `*` 前缀，2 条 rule 共用一个 fnc） | all |
| 排行榜定时刷新 | `apps/rankRefresh.js` | `task[]` | `task[]`（`排行榜定时刷新`，cron 取 `rankRefresh.schedule`，默认关闭） | — |
| 插件帮助 | `apps/help.js` | `message` | `rule[]`（`#Axiu帮助` / `#阿修帮助` / `#记录帮助` / `#抽卡帮助`；主图 8 组 22 条，**主人发 `#阿修帮助` 额外连发一张主人指令图**，配置同 `resources/help/help-cfg.js` 的 `helpList` / `masterList`） | all |
| genshin 版本切换 | `apps/genshinSwitch.js` | `message` | `rule[]`（`#切换genshin` / `#关闭genshin切换提示`） | master |


**添加新功能最小步骤**：`apps/` 下新建 `.js` → export 继承 `plugin` 的 class → 重启即可（`index.js` 自动发现）。

## 文档索引（按需阅读，别一次全读）

| 想了解 / 要改的东西 | 先读 |
|---|---|
| 目录结构、分层职责、入口加载、启动编排（`modules/startup/`）、跨插件依赖、框架全局依赖、Redis 键 | [`docs/架构.md`](docs/架构.md) |
| 配置三层结构、`TEMPLATE_VARS`、群配置双格式、`AXIU_CONFIG_DIR` 重定向 | [`docs/配置.md`](docs/配置.md) |
| 米游社过码（captchaHandler / test_nine / GT-Manual） | [`docs/模块-过码.md`](docs/模块-过码.md) |
| 扫码登录、原神/星铁抽卡记录、星铁 CK 自动刷新 | [`docs/模块-扫码与抽卡.md`](docs/模块-扫码与抽卡.md) |
| 米游社签到（CK 驱动 / 游戏 + 社区 + 云游戏三条链路 / 锁与报告） | [`docs/模块-签到.md`](docs/模块-签到.md) |
| 账号管理（sk / ck / uid 三层、视图与删除命令、级联、序号） | [`docs/模块-账号管理.md`](docs/模块-账号管理.md) |
| 星铁终局挑战、原神终局挑战与两套排行榜 | [`docs/模块-挑战与排行.md`](docs/模块-挑战与排行.md) |
| 圣遗物/遗器总榜、排行榜定时刷新（miao 群排行摊平） | [`docs/模块-圣遗物总榜.md`](docs/模块-圣遗物总榜.md) |
| 入群审核、代发言、插件帮助 | [`docs/模块-审核与杂项.md`](docs/模块-审核与杂项.md) |
| 兑换码（act_id 发现、过期时间规则、国际服兑换） | [`docs/模块-兑换码.md`](docs/模块-兑换码.md) |
| compat 层（Genshin 模型兼容契约、真实消费面、逐模块差异、**版本门与一键切换**） | [`docs/compat.md`](docs/compat.md) |
| 命令归属、B 层删 genshin `apps/` 的影响范围与处置结论 | [`docs/命令归属与B层删除范围.md`](docs/命令归属与B层删除范围.md) |
| 回归套件的运行、前置与编写规范 | [`docs/测试.md`](docs/测试.md) |
| 待办与审核跟踪（第四轮 12 项、修复分批、未定口径） | [`docs/待办-审核跟踪.md`](docs/待办-审核跟踪.md) |
| 部署环境、盘符映射、本机工作区（**不入库**） | `docs/private/`（新克隆上不存在） |

账号兼容性回归需要同时检查 `components/accountCommands.js` 的完整命令匹配、`model/stokenStore.js` 的跨游戏选票，以及 `Users.games` 与 `AxiuGamePreferences` 的事务写入。与原版和转发版分别跑 `test/dual-install.mjs`。

## 约定

1. **ESM** — 全部 `import`/`export`
2. **路径统一** — `path.dirname(fileURLToPath(import.meta.url))` 获取 `__dirname`
3. **日志前缀与级别** — `[Axiu-Plugin]` 或 `[Axiu-Plugin][模块名]`；model 层沿用原 `[loveMys]`/`[米游社]` 前缀。级别只用 `info` / `warn` / `error`（框架等级是 info，`debug` 等于不输出）；**调试日志不进仓库**——排查时临时加、验证完还原
4. **事件注册** — `request.group.add` 用 `accept()`，`message` 用 `rule[]`，`mys.req.err` 用 `handler[]`
5. **容错加载** — `index.js` 使用 `Promise.allSettled`，单个 app 失败不影响整体
6. **文档入库范围** — `AGENTS.md` 与 `docs/`（除 `docs/private/`）**入库**，与代码一同评审提交；`docs/private/` 放部署环境与本机路径，**不入库**，因此入库文档只写占位（`<bot根>` / `<插件根>` / 假群号），且**不得依赖**它（新克隆上没有）；`CLAUDE.md` / `.claude/` / `.dsh/` 仍忽略
7. **model 层源自 loveMys-plugin** — 模型文件从 loveMys-plugin 复制而来，gsCfg.js 路径已调整为 Axiu-Plugin
8. **渲染缓存标识逐次唯一** — `components/render.js` 未显式传 `saveId` 时生成 `randomUUID()`，并在截图后删除生成的临时 HTML；**禁止**给 `saveId` 传固定值（宿主先同步写 HTML 再 `page.goto` 读取，固定标识会让并发渲染串图，扫码登录场景会造成账号错绑）
9. **回归套件** — 改到数据口径或共享链路时，同步补/更新 `test/` 下对应套件（`pnpm test`），见「## 测试」。
10. **配置写入** — 值经 `yamlValue()` 序列化、写盘前 `validateRendered()` 逐键验证、`writeConfigAtomic()` 原子替换；表单没提交的键沿用文件当前值；读不出来时允许保存救回但回执必须点明（见下面「配置写入口径」）。
11. **子代理须先批准** — 派发子代理（`subagent` / `workflow`）**必须先取得维护者明确同意**；未经同意一律自己做。维护者已多次要求克制使用（2026-10-05）。
12. **文档必须同步** — 功能 / 命令 / 配置变更时**必须同批更新文档**：`docs/` 对应模块文档、`README.md`（面向使用者）、本文件（快速参考）、`test/README.md`（套件表）。**文档落后于代码视为未交付**（2026-10-05 起）。文档站 `guide/yunzai/plugins/Guide-Axiu.md` 由维护者自行维护，不在本插件的交付范围内（2026-12-03 起）。
13. **缺素材自行补齐，不要试错** — 官方版式要用的图若 `resources/challenge/*/images/` 里没有，**先查离线缓存 `.dsh/h5/`**（官方 H5 全量：`images/` 目录里是文件，`bundle_*.js` / `ys-*.js` 里还有**内联 base64** 的 `data:image/png;base64,…`，对应 `n(模块号)` 调用，如危战模式行的 module `2513` / `2515`）。找得到就直接落地成文件、接进模板，**不要先拿占位图/大致尺寸反复试错**；命名沿用官方文件名前缀（`detail_best_bg.89877db7.png`）或语义名（`mode-orn-left.png`），并在 `docs/模块-挑战与排行.md` 的素材清单里登记来源（文件 or 模块号）。确实找不到再问维护者。
14. **接口字段一律走兜底取值** — 米游社的 uid 在这几个版本里换过字段名、也给过空串（`game_uid: ''`）。
    凡是从角色列表/接口响应里取 `uid`、昵称，一律用 `components/mysFields.js` 的 `pickUid()` / `pickNickname()`，
    **禁止**直接 `v.game_uid`。视图层合并接口数据时，显式字段（`uid` / `saveId`）必须写在 `...data` **之后**，
    否则接口给的空值会把我们的值顶掉（体力页踩过，见 `docs/模块-账号管理.md`）。
15. **genshin 原版页搬迁口径** — 体力（`html/player/daily-note-*`）、数据总览（`html/player/role-explore`）、账号列表（`html/user/uid-list`）、札记（`html/ledger/*`）四组页面是 **genshin 原版模板原样搬入**，版式不重新设计；数据层按原版函数移植（字段名与模板一一对应，别自造结构）。字体一律用插件自有的 `common/font/*.woff`：`body` 写 `"tttgbnumber", "HYWenHei-55W"…`（数字族在前、汉字族兜底），且 `tttgbnumber` 的 `@font-face` 必须带 `unicode-range`（它 0 个汉字，不限量会把中文也抢成数字体）；**汉字族 `HYWenHei-55W` 自己也要限量**（只认汉字与全角），**数字族 `tttgbnumber` 的 `unicode-range` 必须覆盖拉丁字母**（`U+0041-005A` / `U+0061-007A`）：它自带拉丁字形，英文（`ID:` / `Lv.` / 版权行）就该由它接住——原版 genshin 的 `#原石` 页 body 只写 `"tttgbnumber"`，那个顺眼的英文就是这个字形（2026-12 修）。**字体栈里只许出现插件 `common/font` 下真实存在的族**，别写 `Segoe UI` / `PingFang SC` 这类别人的字体（换台渲染机就静默回落）；这些页面不加载 `common.css`，`body` 漏写字体中文就落到浏览器默认字体；`html/layout/default.html`（体力原神页、札记月度页用）**带版权行、容器不写死 `height`**（用 `min-height`，否则页脚被 `overflow: hidden` 裁掉）；装饰图（角色头像、页头立绘）走 `components/miaoAssets.js`，缺 miao 时返回空串、不许阻断出图。改动这类页面先按模板字段写断言（`test/`），再渲染出图核对。**render 调用只传模板名与数据**：`_miao_path` / `headImg` / 两套 layout 由 `components/render.js` 统一注入，调用方再传就会出现「常量已删、调用处还在用」的运行期 ReferenceError（`test/render-assets` 第 7 节会拦）。


## 配置写入口径（改锅巴写入路径前先读）

1. **值一律经 `yamlValue()` 序列化**（`components/config.js`）：字符串 `JSON.stringify`（所以以 `*` 开头的 cron、含 `#` / `:` / 引号 / 换行的值都写不坏），数组与对象写单行 YAML。**禁止**把值裸拼进模板——`*/30 * * * * ?` 会被 YAML 当别名语法，整份配置随之读不出来（第四轮 #10）。
2. **写盘前必须验证**：渲染出的文本先 `YAML.parse`，再逐键比对「要写的值」与「解析回来的值」；任一不过就 `Result.error`，**一个字节都不写**。
3. **原子替换**：临时文件（与目标同目录、名字落在 `config/*.yaml` 这条 gitignore 规则内）+ `renameSync`，不留半截文件。
4. **表单没提交的键沿用文件当前值**，不许退回空串——那会把用户的值抹掉。
5. **文件本来就读不出来时允许救回**：面板照常返回参考默认值，保存后按参考默认值重写其余键，回执**必须点明**「其余键已按参考默认值重写」。错误文案只留「哪份文件 + 解析器原因的第一行」，**不带出错行原文**（那行常常是 `api.key`，等于把口令打进日志或弹窗）。**不新增面板横幅字段**（2026-10-05 决定）：只在 `logger.error` 与保存回执里提示。
6. **回归套件重定向**：`AXIU_CONFIG_DIR` 指向临时目录时配置读写都落在那里（`resolveConfigPath()` / `resolveGroupConfigPath()` 解析），生产不设这个变量。`test/guoba-write.test.mjs` 走的就是这条路，不碰仓库的 `config/`。

## 测试

回归套件在 `test/`（**入仓库**）：`pnpm test`（= `node test/run.mjs`，任意 cwd 可跑，缺前置打印「跳过」并 exit 0）。

```bash
cd app/plugins/Axiu-Plugin
pnpm test                          # 全量
node test/run.mjs --list           # 只列套件
node test/run.mjs --filter=signin  # 只跑文件名含 signin 的
```

约定：命名 `<主题>.test.mjs`（主题写被测行为）；路径一律经 `test/_helper.mjs` 推导，**禁止裸相对字面量与盘符**；框架全局用 `installFrameworkStubs()` 内存桩（不联网、不触真实 Redis）；临时产物只写 `test/.test-tmp/`；**断言必须能真的失败**——新增套件先临时还原被修代码确认转红再入库。

套件清单与逐套覆盖见 [`test/README.md`](test/README.md)；运行细节、前置与跳过、编写规范见 [`docs/测试.md`](docs/测试.md)。

e2e 只跑在云端：`.github/workflows/ci.yml` 引用公共 CI [Yunzai-Plugin-CI](https://github.com/AxiuCN/Yunzai-Plugin-CI)，两平台（ubuntu / windows）× Node 24/26 共四个 job（macOS 已从公共 CI 移除），
`ci/profile.mjs` 声明身份与 companion（`genshin` / `miao-plugin`），`test/e2e/*.e2e.mjs` 在真实框架 + 真实 OneBot 下验加载、消息与出图。
`pnpm test` **不会**跑 e2e。断言口径、失败排查与新增步骤见 [`docs/测试.md`](docs/测试.md) 的「e2e 与公共 CI」，场景清单见 [`test/README.md`](test/README.md)。

## 待办：审核跟踪（摘要）

- 第四轮审核（2026-10-04，基准 `e86fca9`）共 11 项 P2 + 1 项 P3，**已逐条回源码核实**；批 A（锅巴 #10/#11）、批 B（扫码 #1）、批 C（星铁抽卡 #2/#3）、批 D（排行 #5 上报总开关 + #4 并发收口）、批 E（刷新汇总 #6；#7 按「不支持外服」不做）、批 F（设备指纹 #8/#9/#12 + 日志级别）**已全部落地**（四轮 12 项闭环） → 明细见 [`docs/待办-审核跟踪.md`](docs/待办-审核跟踪.md)
- **并列排名 + 隐藏首查**（2026-10-05）：名次键决定名次（战斗/借出移出、只展示）、同键密集并列（1,1,2）、组内按首查先后、首查冻结不展示、名次键取本期最优；**部署后须执行一次 `#刷新…排行` / `*刷新…排行`** → 见 [`docs/模块-挑战与排行.md`](docs/模块-挑战与排行.md)
- **终局页 UI 评估**（2026-11-29，基准 `9a58c15`，三份包依次修订）：9 处已修——危战最佳纪录条（按官方 `.best-record` 690×60 / 内边距 32 / 勋章 72 / 难度>5 金 `#ffcc33`）、收尾分割线（74→40，且只在「单人 + 有赋光」时渲染）、两段赋光间距（`.plus-block` 不再覆盖 `tw-mt-4`）、赋光标题字号（28→26）、模式行两侧装饰改用官方内联图（解出 `mode-orn-left/right.png`）、剧诗「已强化」角标、联动角色 105 档底图、深渊出战榜兜底字段、页头长昵称重叠（左栏不收缩 + 昵称省略号 + 16px 间隔）；**#10 幕卡 1px 无法复现不处理、#11 数字字体维持现状**。**1.5 倍出图（1125 = 官方 375×3）已取证但决定不做**：布局零变化已由 `scripts/check-dpr-layout.mjs` 证明（23 项 rect 逐位相同），但它需要渲染器级设备像素比——改框架会让插件在干净框架上失效，改 CSS zoom 又要重算画布口径，故留作已知缺陷；将来框架支持时，接入只需在 `render.js` 透传一个字段 + 三处查询各加一个参数 → 回归 `test/challenge-gs-layout.test.mjs`（61 条）→ 明细见 [`docs/待办-审核跟踪.md`](docs/待办-审核跟踪.md)
- 未定口径：① ~~#4 的并发收口~~ → **已决（批 D）**：上报与重置共用一把按玩法（base type）的重置锁，锁序固定 resetLock → uidLock；`rebuildAll()`（`#刷新…排行`）一并纳入同一把锁；② ~~两处设备实现是否合并~~ → **已合并**（抽出 `model/mys/deviceFp.js` 共享实现，键名/兜底/注册判据仍按调用方注入，`test/` 零改动）。已决：**#7 不做**（插件只支持国服/B 服，外服判定不在范围）。未统一：两处注册判据 `1[0-9]` vs `18`（仅 10 位 `1x` UID 分歧，实际几乎不触发）
