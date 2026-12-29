# Changelog

## 3.1.3

- **修复签到启动补签把 stdin 假适配器当真实范围**（`modules/startup/adapter.js` / `modules/signin/scope.js` / `modules/signin/batch.js` / `modules/startup/tasks/signinResume.js`）：`waitForAdapter` 只认真实适配器，不再被 stdin 控制台假 bot 触发；签到范围按真实适配器分别读取（排除 stdin 假群、假好友、假成员），离群凭证体检同步受益；启动补签改用适配器实时名单等可信范围（默认 10 分钟），超时回退为全量补签；范围不完整时不写当日 `done`，下次启动仍可补。
- 测试：`signin-scope` 39 条、`signin-resume` 31 条、`signin-batch` 26 条补充 stdin 假 bot 排除、strict 实时名单、超时回退全量、范围不完整不写 done 用例；`credential-command` 的桩改为适配器注册表；全量 77 套通过。

## 3.1.2

- **修复剧诗第 9 幕等敌人过多导致幕头错位**（`resources/challenge/GS/role.html` / `role.css`）：幕头敌人图标最多显示 6 个，超出部分显示 `+N` 计数；标题与敌人图标不收缩、不折行，图标固定 40px，避免「第 N 幕」被挤成两行压到完成时间上。
- **修复终局主角元素固定显示风主**（`modules/challenge/gsQuery.js` / `resources/challenge/GS/role.html` / `hard.html`）：角色元素改用接口条目上的 `element`（剧诗每幕、危战每队；主角随共鸣变化，同一账号不同玩法可能不同），缺失才回落 miao 默认元素；修正主角始终显示为风主的问题。
- **统一跨游戏 SK 选取与账号兼容**（`components/accountCommands.js` / `model/stokenStore.js` / `model/qrUser.js` 等）：跨游戏同 UID 时按 `stuid` 与游戏定位 SK；同步保存新游戏的手动登记与主 UID、保留区服补拉结果；账号命令匹配抽到 `accountCommands.js`，`gamePrefix` 只改写真实存在的账号命令（`!签到` 等不再被改写）；修复旧账号重绑、删除与新游戏兼容问题。
- 测试：`challenge-template` 增至 67 条（9 个敌人最多渲染 6 个图标 + `+3`、恰好 6 个无计数、防挤压 CSS 静态断言、剧诗/危战角色卡优先用接口 element）；`other-games` 等账号与 SK 回归同步；全量 67 套通过。

## 3.1.1

- **修复 3.1.0 审核问题**：新游戏命令前缀不再改写签到命令（`!签到` 等不再变成不存在的 `#崩三签到`）；`#检查ck状态` 只在旧游戏中选 UID 有效的角色做深度校验，不再拿新游戏 UID 顶替。
- **SK 跨游戏 UID 撞号保护**：扫码归档与 `stoken()` 写入共用 `pickStokenKey()`，同一 `game + uid` 复用原键、撞号时后写条目落 `<game>:<uid>`；`deleteSk` / `deleteStokenEntry` 按 `stuid` 定位并删除同账号条目；`QrUser.getStoken()` 按 `game + uid` → `stuid` → `uid` 匹配，旧版没有 `game` 字段的记录与账号视图同口径按 `region` 推断游戏（`prod_*` → sr，其余 → gs），不再把旧星铁记录当成新游戏同 UID 的 SK。
- **注册表与缓存收尾**：`GAME_MAP` / `GAME_BIZ` 改为无原型对象；`qrUser.seachUid` 的国服 biz 由注册表 `cnGameBizList()` 生成；region 缓存只给新游戏写入。
- 测试：`other-games` 扩到 67 条（前缀不改写签到、旧游戏 UID 无效不跨游戏、跨游戏同 UID 写入/删除/读取、旧无 `game` 字段记录按 region 识别、region 缓存回源）；新增 `signin-other-games` 27 条（四款新游戏真实 `/sign` 模拟请求、验证码重放与失败分支）；全量 67 套通过。

## 3.1.0

- **新增崩坏3 / 崩坏学园2 / 未定事件簿 / 星布谷地的凭证管理与签到**（国服）：新增 `components/games.js` 游戏注册表（7 个活跃游戏 + 因缘精灵占位 `PLANNED_GAMES`），key / 命令前缀 / game_biz / UID 规则沿用 kissnavel/genshin 约定；新游戏只收国服 biz。
- **凭证层**：`MysUser.reqMysUid` 放开新游戏的国服角色（崩坏3 / 崩坏学园2 / 未定事件簿 / 星布谷地），按游戏校验 UID（崩坏学园2 6~8 位、未定事件簿 8~9 位、星布谷地 9 位、崩坏3 8~10 位）；角色列表的 `region` 写入 `Axiu-Plugin:game-region:<game>:<uid>` 缓存；`qrUser.seachUid` 扫码 SK 归档扩到 7 个国服 biz；`#我的ck` / `#我的sk` / `#uid` / `#检查ck状态` 与账号图分区同步新游戏。
- **命令前缀**：新增 `apps/gamePrefix.js` 的 `accept()`，支持社区约定的 `!`（崩坏3）、`¥`（崩坏学园2）、`&`（未定事件簿）、`，`（星布谷地）及中文名/别名，改写为 `#崩三` 等规范命令并设置 `e.game`；`#绑定uid` 的格式提示按游戏给出。
- **签到**：`GAME_INFO` 补 4 个新游戏的 act_id、接口路径（`/event/luna/bh3|bh2|nxx|hyg`）与请求头（崩坏3/崩坏学园2/未定事件簿用 webstatic 活动页 Referer 且无 signgame，星布谷地 signgame=hyg）；`signin.games` 新增 `bh3 / bh2 / wd / pet` 且默认全开，锅巴与三层配置模板同步；报告与 `#签到状态` 自动多出新游戏行；新游戏 region 用缓存（缺失时签到前按账号补拉一次角色列表，不做 UID 历史回填）。
- 测试：新增 `other-games` 46 条（注册表、UID/落库/region 缓存、账号视图、签到接口与请求头、报告、前缀 accept、SK 归档、默认开关）；全量 66 套通过。

## 3.0.5

- **手动打码页点一次即可验证，成功后按钮关闭当前网页**（`model/GT-Manual/assets/`）：页面加载时就取 gt / challenge 并初始化极验，`点击验证` 不再需要先点一次「准备」；验证成功后原按钮变为可点的 `已验证，请回到聊天窗口`，再点它关闭当前网页（被浏览器拦截时用 `window.open('', '_self')` 再试一次）。
- **手动打码页接入胡桃背景图**（`model/GT-Manual/assets/Hutao_Hyacinthsora.webp`，由 `resources/images/` 移入，未裁剪）：资源白名单新增该图（`image/webp`）；`body` 背景 `70% center / cover no-repeat`（`cover` 等比缩放不拉伸，竖屏手机取到幽灵与胡桃脸）。
- **页脚改为插件版权行**：由 `components/pluginVersion.js` 的 `buildCopyrightText()` 注入版本号（`Created By TRSS-Yunzai vX & Axiu-Plugin vY`），去掉 `Copyright GT-Manual`；页脚改为深色玻璃胶囊，避免在背景图上看不清。
- **液态玻璃视觉**：卡片改浅色磨砂（半透明白 + `backdrop-filter: blur(18px)`）、按钮改深色玻璃胶囊（含 hover / active / disabled / focus-visible）、进度条同步换色；含 `-webkit-backdrop-filter`、`@supports not` 实色回退与 `prefers-reduced-motion`。
- 测试：`gt-manual-guard` 增补页面脚本静态断言（加载即取参、ready 触发 verify、成功后文案与关闭行为）、背景图路由/类型与 70% center / cover、页脚版权行、玻璃样式与回退；全量 65 套通过。

## 3.0.4

- **签到范围改为「机器人所在群的成员 + 全部好友」**（`modules/signin/scope.js`）：批量签到（定时 / `#全部签到`）先求并集再签，范围外的人不建实例、不发请求、不进分母，凭据保留，回群或加好友后自动恢复；手动 `#签到` 不受限。单群取成员表失败只跳过该群（20 秒超时），连续 3 个群失败或群列表为空 / 并集为空时**不按范围过滤**（宁可多签，不能一次超时把所有人跳过）。新增 `signin.scopeFilter`（默认开）。不与 kh-plugin 的 Redis 成员记录联动——那份是「曾在群」的身份历史，退群后不清，当在群判据会漏判。
- **离群凭证体检与清理**（`modules/signin/credentialAudit.js` + `apps/credential.js`）：定时签到顺手扫一遍「有 SK / CK 但既不在任何群、也不是好友」的人，只在主人报告追加一行，**永不自动删除**；命令 `#凭证体检` / `#清理离群凭证[QQ]`（回「确认清理」60 秒内有效）/ `#保留凭证<QQ>` / `#取消保留凭证<QQ>` / `#保留凭证列表`。清理只删自有 SK 文件与名下 CK，Users 行与手动登记的 UID 保留；保留名单存 `data/credential-keep.json`。
- **清理离群前复核名单**（`apps/credential.js` / `modules/signin/credentialAudit.js` / `modules/signin/scope.js`）：群成员或好友列表不完整时暂停体检与清理；确认清理时重新核对离群名单与账号标识，发生变化则不执行并提示重发命令；保留名单文件损坏时停止读写，不再按空名单处理。
- **星铁抽卡导入 / 同步防重复**（`model/srGacha.js` / `model/mys/gachaTransfer.js` / `model/mys/gachaStore.js`）：写入任何卡池前先按本地存档规则校验全部待写明细，格式不符直接拒绝；修正导入与同步的重复计数。
- **签到失败与汇总日志落盘**（`modules/signin/batch.js`）：`[签到][失败]` / `[签到][汇总]` 由 `info` 改为 `mark`（框架 command appender 只收 mark 及以上，之前线上日志看不到失败明细），汇总追加 `games=` / `bbs=` / `cloud=` 三段占比。
- **手动打码页点击验证立刻提示「验证信息已失效」**（issue #3 后续）：`GET /GTest/register/:key` 原来直接 `res.send(tmp[key])`，而自托管 `script.js` 按 `{ data: {...} }` 取值，结构对不上必进失效分支。现在该接口也走 `GT_Manual.send()` 统一信封；页面与资源加载、nginx 反代本身无问题。
- **帮助图主人页更新**：`签到管理` 去掉已退役的 `#初始化签到环境` / `#注册所有群签到` / `#签到名单列表`，换成 `#全部签到` 与三条离群凭证命令。
- 测试：新增 `signin-scope`、`credential-audit`、`credential-command` 等套件，`gt-manual-guard` 补统一信封断言；全量 65 套通过。

## 3.0.3

- **账号绑定改为同一事务**（PR #9）：绑定时先用独立对象校验角色，再在同一事务内保存凭据与账号归属；归属冲突或写库失败时保留原账号，扫码只成功保存 CK 时提示重试、暂不广播成功。
- **星铁抽卡存档保护**（PR #9）：先读完六个支持的卡池再逐池写入，兼容 UTF-8 BOM；读取失败或存档损坏时停止更新，不再把旧档当空池覆盖。
- **原神抽卡按目标 UID 选凭据**（PR #9）：手动登记的 UID 缺少匹配凭据时停止请求；更新失败回执在群内隐藏目标 UID 与文件路径。
- **四星统计口径**（PR #9）：统一排除未知五星所属区间——按从新到旧输入 `4 3 3 3 4 3`，未出为 0 抽、平均间隔 3 抽。
- **启动补签与锅巴调度校验**（PR #9）：补签先确认当天有计划且最后一个计划点已到，避免周/月计划在无安排的日期补跑；锅巴保存前用框架调度器解析下一次触发，拒绝空白、越界或无法触发的计划并保留原配置。
- **私聊二维码消息不再带 `@` 段**（issue #8）：OneBot v11 私聊禁止 at 元素（`retcode 1400`），`#扫码登录` / `#云游戏扫码登录` / 「前置二维码未扫描」原本会把整条消息发失败。新增 `components/atSegment.js` 的 `withAt()`：私聊只发内容、群聊保留 at，三处同源。
- 测试：新增 `private-at` 10 条（私聊/群聊/无 segment/三处接线）；全量 62 套通过。

## 3.0.2

- **更新抽卡记录支持 `@` 他人**：`#更新抽卡记录` 与 `*更新星铁抽卡记录` 现在可以 `@某人` 更新对方的记录——事件身份换成目标（用对方自己的 stoken / CK / UID），数据写进 `data/gachaJson/<对方QQ>/` 或 `data/srJson/<对方QQ>/`，频率锁按对方 QQ 上；`@` 时忽略消息里的 UID 后缀，避免拿 A 的 UID 配 B 的 CK。实现见 `components/targetUser.js` 的 `rebindTargetEvent()`：本人路径原样返回 `e` 且不触碰 `e.user`，`@` 路径返回事件副本并清空 `uid`。小助手链接导入与 `#获取抽卡链接` 仍按操作者本人处理（链接里的 authkey 与 `@` 目标不一定配套）。
- **云游戏提示文案调整**：`CLOUD_TIP` 改为一句话说明「默认开启、bot 会用你的 sk 扫码登录云游戏、收到云游戏登录通知是正常现象」。
- 测试：`target-user` 12 → 28（重绑助手行为 + 两个更新命令的接线断言）；`cloud-auth` 的提示断言改为引用 `CLOUD_TIP` 常量；全量 59 套通过。

## 3.0.1

- **锅巴配置读写拆出独立层**：`guoba/index.js` 收缩为 pluginInfo + schemas 聚合（300 → 52 行），模板渲染 / 写前校验 / 原子替换 / 群规则读写全部搬到 `guoba/config-handler.js`；面板只做配置，不注册 `actions`、不挂自定义页（2026-12-14 决定）。
- **签到版块与报告群改用选择控件**：`signin.bbs.gids` 改多选 `Select`（1 / 2 / 5 / 6 / 8 固定选项）、`signin.reportGroups` 改 `GSelectGroup`（从机器人所在群选）；**配置文件里仍存逗号串**，读时转数组，老脚本直接传字符串也照收。
- **cron 字段改用 EasyCron**：`signin.schedule` / `rankRefresh.schedule` 认 5 段（分 时 日 月 周）或 6 段（含秒），面板给出下次触发说明；模板里 7 段（带年份）在面板上去掉年份位、保存时压成 6 段；段数既不是 5 也不是 6 时拒绝保存并点明当前段数。`rankRefresh` 默认 cron 由 `0 40 4 * * ? *` 改为 `0 40 4 * * ?`。
- **安全（CodeQL #5 / #12）**：`apps/ledger.js` 的入参正则去掉嵌套量词（`([0-9]|[一二…]+)*` → 单层），消除指数回溯；`model/GT-Manual/GT-Manual.js` 的静态资源白名单改用 `Object.hasOwn` + `path.basename`，堵住原型链名字与目录穿越。另把三处测试里的 host 子串判断改成 URL 解析 / 整串正则（#9 / #10 / #11）。
- **修 `@` 别人更新面板时拿错账号**：`compat/mys/mysInfo.js` 的 `getSelfUid` 原来只取发送者的账号，`#mys更新面板 @某人` 会用发送者的 CK 查发送者自己的角色，再把数据写进目标 player，目标最后只拿到列表兜底图。现在 `e.at` 存在时改用**目标账号**的 CK / UID，并补回「无消息文本直接返回 false」的护栏；目标未绑 CK 时返回 false，不回落到发送者。
- 测试：`guoba-write` 46 → 64（多选字段往返、cron 7 段去年份位 / 5-6 段往返 / 段数不对拒绝、控件与「不注册 actions」断言）；`compat-contract` 112 → 119（本人 / @ 目标 / 无 msg / 目标无 CK）；`ledger` 28（新增 ReDoS 回归）；`gt-manual-guard` 45（白名单补 constructor / __proto__ / toString）；全量 59 套通过。

## 3.0.0

> 2.7.0 ~ 2.12.1 是 3.0 的预发布迭代：功能面在这几版里逐块落地，本版只做收口与文档整理。以下按主题汇总，逐版明细见下方各节。

**架构：从 genshin 插件里独立出来**

- **模型层自持**（2.7）：新增 `model/db`（`Users` / `MysUsers` / `UserGames`，与 genshin 共用同一份库）与 `model/mys`（`NoteUser` / `MysUser` / `DailyCache`），CK 绑定、查询鉴权、`mysApi`、抽卡存储全部自己实现，不再调用 genshin 的代码。
- **compat 兼容层**（2.8）：按契约向生态提供 genshin `model/` 的 API 形状，ZZZ-Plugin / TianRu-plugin 等第三方无需改动即可继续工作。
- **B 层落地**（2.11.0）：genshin 侧删除 `apps/`，命令全部由本插件提供；新增启动编排（`modules/startup/`）承担清理、查询池重建与签到补跑。

**功能：新增与重写**

- **扫码与账号体系**（2.9 ~ 2.11）：扫码结果广播与接住（生态互操作 + 回环防护）、**stoken（sk）/ CK / UID 三层凭据管理**（genshin 只有 CK + UID，没有 sk 层）、`#绑定uid` 与 `#删除uidN`、删除命令的无序号口径、查询类命令支持 `@` 查他人。
- **签到**（2.10 ~ 2.12）：改为 JS 自实现（移除 Python / MihoyoBBSTools），判定门换成「有 CK 才签」；断点续跑（逐人落 Redis、跳过已完成、7 段 cron 兼容）。云游戏（2.12）：凭据改用 v2 stoken 自动获取、扫码退为兜底；云绝区零接入（2.12.1），云星铁按版本一次性补满 10 小时、不做每日签到。
- **抽卡记录**：官方接口增量 + 提瓦特小助手全历史 + UIGF / SRGF 导入导出 + `#全部记录` 合并视图。
- **终局挑战与排行**：原神（深渊 / 剧诗 / 危战）与星铁（末日 / 虚构 / 忘却 / 仲裁）完整自实现，群排行支持多维名次键、密集并列与首查排序；圣遗物 / 遗器总榜摊平 miao 的群排行。
- **数据查询**：体力、数据总览、札记三组页面沿用 genshin 原版模板搬迁，数据层自持。
- **其它**：兑换码（act_id 自动发现）、入群审核、代发言、云游戏授权、test_nine / GT-Manual 过码。

**收口**

- **帮助图**：主图收口为 7 组 24 条，主人指令单独一张图；命令表不再铺满帮助图。
- **README 重写**：面向使用者重排，命令细节收进 `<details>` 折叠；**账号体系（扫码登录 / sk / ck / uid）提到功能最前并单列「与 genshin 的差异」**，不再归在 genshin 功能里；补依赖说明、文档索引、交流群与鸣谢。
- 版本进入 3.0.0：功能集稳定，后续以兼容性维护与文档为主。

## 2.12.1

- **云绝区零接入签到**：与云原神同构的自动凭据（v2 stoken 自扫码）+ 信封缓存，参与条件同样是「该账号有绝区零 CK」；新增 `signin.cloud.zzz`（默认开）与锅巴开关，报告各自一行（`云原神 N 个UID` / `云绝区零 N 个UID`）。钱包在 `cg-nap-api.mihoyo.com/nap_cn/cg/wallet/wallet/get`（nap 那套头），**没有弹窗通知接口**——发放判定走 `send_freetime` 与二次读差值，已在上限时自然判「不加时长」，掉下来之后次日读钱包补发。
- **云星铁不做每日签到，并纠正 2.12.0 的混淆**：畅玩卡（`play_card`）与免费时长（`free_time`）是**两套机制**，三家都有畅玩卡；差别在免费时长——云原神 / 云绝区零每天 15 分钟，**云星铁是每个版本一次性补满 10 小时（600 分钟）**，日常读钱包永远没有增量，做成签到只是空转。（2.12.0 里「600 来自畅玩卡」的说法作废，以本条为准。）
- 测试：`cloud-auto` 45 → 52（云绝区零信封 `ai=12`/`bi=nap_cn` 与 si、建码 passport `d47umitaylmo`、换票打 nap-sdk、钱包走 cg-nap-api 且不发通知请求）；`signin-cloud` 67（注册表按两款断言、runner 循环接线）；`signin-report` 61（两款分别计数与分行、`#签到状态` 点名）；`signin-runner-users` 20；全量 59 套通过。

## 2.12.0

- **云原神签到不再需要手工扫码**：用已存的米游社 v2 stoken「自扫自的登录码」换云游戏凭据——`web/createQRLogin(token_type=4)` → `app/scanQRLogin` + `app/confirmQRLogin`（App 身份 + stoken 冒充本人确认）→ `web/queryQRLoginStatus` 拿网页会话 → `combo/granter/login/webLogin` 换 combo 信封。`#扫码登录` 过的账号直接能签，`#云游戏扫码登录` 退为兜底（stoken 过期 / 风控 / 未实名时仍可用）。2026-12-14 真机取证：五步全 `retcode 0`，无实名要求、无 `x-rpc-aigis`，一轮三游戏 15 个请求未触发频控。
- **信封缓存**：换票一次要打 5 个请求，现在把 `ai=..;ci=..;oi=..;ct=..;si=..;bi=..` 存进 `data/cloud/<QQ>.yaml` 的 `tokens:` 键（按 stuid + 游戏），签到先读缓存，只有钱包回 `-100` 才重换一次；缓存与旧扫码会话互不覆盖，老存档不用迁移。
- **这条链不调用 `webVerifyForGame`**：stoken 在那里一律 `-100`，正是先前判「stoken 换不出云游戏票」的原因——换成自扫码才有解。
- **云原神参与条件改为「该账号有原神 CK」**：没有原神 CK 的人（只玩星铁 / 绝区零）不再参与云原神签到，既不进分母也不发请求；参与后凭据按「缓存 → v2 stoken 自扫码 → 旧扫码会话」取，缓存回 `-100` 才重换一次。
- **云星铁 / 云绝区零的「不可自动化」结论作废，但本期不接每日签到**：同一条自扫码链实测两款换票与钱包读取全部 `retcode 0`（12-07 的结论只对 `v2/login` + mdk token 成立）。**不接的原因不是拿不到票**——12-14 三款钱包原始返回显示，星铁 / 绝区零的 `free_time=600` 来自畅玩卡（`play_card`：`3天后到期` / `2天后到期` 试用卡、`status.msg` = 你已购买畅玩卡），云原神才是 `未开通 + 287` 靠每日 15 分钟攒起来的；星铁本身按版本上线即补满，日常读钱包看不到增量，做成签到只是空转。无卡账号是否有每日赠送尚未取证，有证据再接。
- 测试：`signin-runner-users` 15 → 20，新增云原神参与条件两条（只有星铁 CK → 不参与且零请求、有原神 CK + 有效 sk → 自动绑定并写入信封缓存）。
- 测试：新增 [`test/cloud-auto.test.mjs`](test/cloud-auto.test.mjs) 45 条（五请求形状、实名 / 未确认 / 风控 / stoken 失效 / 会话串号边界、缓存复用、`-100` 重换、旧会话兜底、信封落盘与老存档共存）；`cloud-auth` 62（写盘 0600 按四处断言、runner 接线改认 `stuid` 并补自动链）；全量 59 套通过。

## 2.11.15

- **帮助图重构：主图收口到 7 组 24 条**：账号与登录 / 米游社签到 / 日常查询 / 抽卡记录 / 终局挑战 / 排行榜 / 自动功能。只列主路径命令，别名与低频子命令（`#绑定uid`、`#删除uidN`、`#检查ck状态`、`#获取抽卡链接` 等）不进图，靠命令自己的回执引导。
- 账号板块补齐 `#云游戏扫码登录`（云原神 / 云星铁 / 云绝区零）与 `#删除ck` / `#删除sk`；删掉已退役的 `#注册自动签到`。
- 体力、札记、数据总览、兑换码合进「日常查询」，兑换码写作 `#*%兑换码`（三个前缀分别对应原神 / 星铁 / 绝区零）。
- 终局挑战原神、星铁合并成一个板块（两行），不再各占一个板块。
- **排行榜单独成板块**（原神四种、星铁四种 + `#圣遗物总榜` / `#遗器总榜`），以后加玩法只补后缀，不动结构。
- **主人指令单独一张图**：主人发 `#阿修帮助` 连发两张（主图 + 主人图），非主人只收到主图；主人图 5 组 8 条（签到管理 / 数据补录 / 代发言 / 排行维护 / 版本切换），不再靠 `auth` 字段做隐藏式过滤。
- 测试：`help-record` 37 → 52，新增两图结构、板块合并粒度、云游戏与删除命令、退役命令不得回潮、条目数上限、主人判定后才多发一张等断言。

## 2.11.14

- **`#全部记录` 五星卡片铺满整行**：卡片原来固定 70px 宽 + 8px 间距，1500px 两栏后每栏约 690px，8 个卡片只占 616px，行尾留一条空档。改成 `grid` + `repeat(auto-fill, minmax(70px, 1fr))`（间距 10px、卡片宽随列宽、头像 70px 居中、卡高 88px），满行由 `1fr` 填满，行尾不再空白；只有个别五星的池（如集录池）仍按列对齐，不会被拉伸。
- **`#原石`（月度札记）补版权行**：它用的 `resources/html/layout/default.html` 照搬原版、没有页脚。现在 layout 内加 `.logo` + `{{@sys.copyright}}`，并把这两页的固定高度（札记 650px、体力 365px）改成 `min-height`——否则底部那行版权会被 `overflow: hidden` 裁掉。
- **英文不再吃中文黑体的西文字形**：`HYWenHei-55W`（汉仪文黑）自带拉丁字母，`ID:` / `Lv.` / 版权行的 `Created By` 都被它接管，和 `tttgbnumber` 的斜体数字摆在一行里不搭。- 现在给汉字族加 `unicode-range`（只认汉字与全角），并让数字族的 `unicode-range` 覆盖拉丁字母：数字与英文都走 `tttgbnumber`（原版 genshin 的 `#原石` 页 body 只写它，那版英文就是这个字形）、汉字走 55W。八份搬迁页（体力/探索/账号列表/札记/统计）统一，字体栈里只出现插件内真实存在的族。
- 测试：`render-assets` 22 → 27，新增五条（汉字族限量 + 西文族兜底、默认版式带版权行、用它页面的容器不写死 `height`、`#全部记录` 五星列表用自适应网格、卡片宽随列宽）。变异验证：删掉汉字族 `unicode-range` / 版权行 / 网格 → 4 条红。

- **查询类命令支持 `@` 查他人**：`#原石` / `#星琼` / `#札记`、`#体力` / `#树脂`、`#探索` 那六条、`#全部记录` 现在都会先看 `@`（终局挑战本来就支持），用被 @ 者本人的 CK 查他本人的数据；`@` 自己等同本人查询。**账号类命令**（`#刷新ck` / `#我的ck` / `#uid` / `#删除ck`）仍然只用发送者，不处理 `@`。
- **失败文案不再甩内部标识**：原来会回「未找到与 UID 100027197 绑定的 CK，请「#扫码登录」」——UID 是查询中间产物，让用户扫码更是错的方向（他可能只是 `@` 了别人）。现在按「谁的问题」分流：本人没绑账号才引导扫码；绑了但该游戏没角色，提示先在游戏里登录一次或 `#刷新ck`；`@` 他人一律只说「对方没绑定 / 对方账号下没查到角色」。`noteFailureText` 同步去掉 UID 与 retcode。
- **`#刷新ck` 成功后有回执**：原来成功绑定的分支一条消息都不往 `sendMsg` 里写，最后整条命令静默；现在回一条「CK 刷新完成：N 个账号」。
- **CK 查找兜底**：`checkUidBing` 增加第三参 `qq`——该 QQ 名下只有一个带 CK 的米游社账号、且该账号在这个游戏下没有任何 UID 记录时用它（`uids` 登记缺口的场景，现场就是「有 CK 却报无 CK」）；账号里已记录该游戏角色但不含此 UID 时仍拒绝，不串号。
- 测试：新增 [`target-user`](test/target-user.test.mjs)（12 条：`@` 解析、文案矩阵、不出现 UID）；`note` 45 → 48；`user-auth` 22 → 25。
- **修「更新插件打断签到后不再补跑」（真因：7 段 cron）**：`signinResume.missedToday()` 把配置里的 `signin.schedule` 原样交给 `node-schedule`，而锅巴模板默认给的是 **7 段**（`0 0 5 * * ? *`，带年份位）。node-schedule 吃 7 段不抛错，而是返回 `nextInvocation` 为空的 job，于是「今天是否错过」永远判成「没到点」——**只要配 7 段，断点补跑一次都不会触发**。框架自己的定时任务不受影响，因为 `lib/plugins/loader.js` 注册时就把 cron 截到了前 6 段。现在判定也按同一口径截断，并在解析不出下次触发时打一条 warn，不再静默咽回去。现场：12-13 05:00 签到跑到 05:11:54 被 MCSM 更新重启打断，05:12:38 重启后没有任何补跑活动。
- **补跑与签到的关键节点日志改用 `mark`**：线上日志只落盘 `MARK/WARN/ERROR`，`logger.info` 一条都不留（当天 1048 条 MARK、0 条 INFO），所以「续跑跳过 N 人」「签到开始/结束」「补跑结束」这些全看不到。`signinResume` 改为 `mark` 优先，`batch.js` 的续跑/开始/结束三条改 `mark`。

## 2.11.13

- 与原版 genshin 并存时，绑定后再次查询可读到最新的三款游戏主 UID 和手动登记记录。转发版继续共用账号缓存。原版缺少 miao 时，Axiu 仍可独立运行。
- 删除当前 UID 或 CK 后，各游戏独立重选主 UID。没有可用角色时清空选择，列表和 @ 查询随之更新。
- `#uid` 标出仅有 SK 的角色。按序号切换时提示先登记 UID 或扫码登录。登记后可用 `#删除uidN` 单独撤销登记并保留 SK。
- 修复 genshin 转发入口更新抽卡记录时误判有效链接、失败时回复为空的问题。

## 2.11.12

- **修「@ 别人查面板后，自己 `#uid` 里多出对方的 UID」**：`userAuth.getUid()` 原来先判断 `e.uid`，而 miao 解析出目标 uid 后会回写 `e.uid`（`getTargetUid` 的 `e.uid = uid`）。于是同一轮里第二次取 UID（面板刷新、服务选择等）就命中「命令参数」分支，对**发送者**执行 `autoRegUid(对方 uid)` → A 的用户行被写上 B 的 UID。现在 `e.at` 分支放到最前面：@ 别人的查询只读对方 UID、**不写任何库**；`e.uid` / 消息内 UID 的自登记只对「本人查询」生效。
- 顺带：@ 场景不再为发送者创建空的 `Users` 行（`NoteUser.create(e)` 移到 at 分支之后）。
- 测试：`account-model` 加一组 4 条断言（初始无 UID → @ 取到对方 UID → 回写 `e.uid` 后再取仍是对方 → **A 名下没有对方 UID**），套件 106 → 110。变异验证：把 `e.at` 分支挪回 `e.uid` 之后 → 1 条红（`A 名下没有被写上对方的 UID 100000999`）。

## 2.11.11

- **修 `#uid` 每行都显示「暂无uid信息，可通过更新面板获取信息」（真因：import 路径多一层）**：`apps/account.js` 的 `fillProfiles()` 用 `import('../../../miao-plugin/models/index.js')`，从 `apps/` 往上三层已经到 **bot 根**，于是指向 `<bot根>/miao-plugin/…`（不存在）→ 抛错被 `catch` 吞掉 → 昵称/等级一个都没填上，模板只能走占位分支。**面板抓过也一样**，因为数据读都没读到。改成 `'../../miao-plugin/models/index.js'`（= `<plugins>/miao-plugin/…`）。顺带给这个 catch 加一条一次性 `warn`，别再无日志静默降级。
- **模板显示条件放宽**：原来是 `{{if uid.name && uid.level}}`，而 miao 写进 `data/PlayerData/<game>/<uid>.json` 的数据里 `level` 常常为空（线上抽查：`100000000~100000003` 是 `name=极限面板/核爆面板…`、`level=""`；`101062830` 才是正常的 `name=星街彗星 level=60`）。现在只要有 `name` 就显示，`Lv.` 仅在有等级时拼接。
- **测试**：`config-import-paths` 升级为 [`import-paths`](test/import-paths.test.mjs)，覆盖面从「框架配置」扩到「框架配置 + `miao-plugin/...`」，只认 `import()` / `from '...'` 里的相对引用（避开 `path.resolve(pluginRoot, '../x')` 这类运行时拼路径），共 18 条；变异验证：把 `apps/account.js` 的路径退回多一层的写法 → 2 条红。`account-model` 加两条模板断言（显示条件只看 `name`、`Lv.` 有条件拼接），套件 104 → 106。

## 2.11.10

- **`#uid` 空态文案改为只引导扫码**：原来写「暂无uid，请发送CK或通过 `*绑定123456789` 来绑定UID」，把已不推荐（且带游戏前缀的）绑定写法当主路径。现在只说「暂无uid，请发送 「#扫码登录」 来绑定UID」——与全插件其它提示的措辞一致。
- 测试：`account-model` 加两条模板静态断言（空态只出现 `#扫码登录`、不再出现「请发送CK或通过」；无面板数据的分支文案仍在）。

## 2.11.9

- **修「数字也被换成了 55W」**：2.11.7 / 2.11.8 把 `body` 的汉字族排到了第一位，于是体力页标题行 `ID：2100xxxxx 12-10 01:46 星期四`、札记日期、账号 UID 这些**数字**都被 `HYWH-65W` 接走（它自带数字字形），数字体 `tttgbnumber` 完全没生效。现在改成：给 `tttgbnumber` 的 `@font-face` 加 `unicode-range`（只认数字 `0-9`、`%`、`/`、`:`、`.`、`-`、`+`、括号与全角变体），`body` 字体栈改为 `"tttgbnumber", "HYWenHei-55W", system-ui…` —— 同一行里数字走数字体、汉字走汉仪文黑，两者各取所需。八份搬迁页统一按此口径。
- **修探索页「地区探索」百分号颜色/字号**：`%` 由 `.num span` 染成 `#7f858a` 且缩成 9px，和同一格的数字像两段文字（原版整串是同一个字体、同一个颜色）。现在 `.num .unit` 与数字同族、`color` 与 `font-size` 都 `inherit`。
- 测试：`note` / `role-index` / `render-assets` 的字体断言改为新口径（数字族在前、`unicode-range` 必须存在、单位继承颜色字号）。变异验证：去掉 `unicode-range` → 2 条红；`body` 换回汉字族在前 → 2 条红；单位恢复灰 9px → 1 条红。

## 2.11.8

- **把 2.11.7 的字体口径铺到全部搬迁页**：`ledger-gs.css` / `ledger-count-gs.css` / `ledger-count-sr.css` / `uid-list.css` 要么 `body` 只写 `"tttgbnumber"`（193 个字形、0 个汉字），要么压根没有 `font-family`，中文一律落到浏览器默认字体；`ledger-sr.css` 的 `body` 还是 `PingFangSC-Medium`、两块 `uid_*` 是插件里没有文件的 `MiSans-*`。现在这五份 CSS 都补上 `@font-face "HYWenHei-55W" → common/font/HYWH-65W.woff`，`body` 统一 `"HYWenHei-55W", "tttgbnumber", system-ui…`，局部 `MiSans-*` / `PingFang` 也都以 HYWH 打头（原字体名保留在后面，装了就还能用）。
- 至此**八个 genshin 原版搬迁页**（体力 / 数据总览 / 账号列表 / 札记四组）字体口径一致：正文汉仪文黑、数字 `tttgbnumber`，且每份 CSS 自带 `@font-face`（这些页面不加载 `common.css`）。
- 测试：`render-assets` 21 → 22，新增一条跨页断言——八份 CSS 必须都有指向 `HYWH-65W.woff` 的 `@font-face`、且 `body` 的字体栈以 `HYWenHei-55W` 打头（少一份就点名报出来）。变异验证：把三份 CSS 的 `body` 字体删掉 → 1 条红（逐个列出缺的页）。

## 2.11.7

- **修探索页表头 / 小标签没有字体**：`.tab_lable`（数据总览 / 七圣召唤 / 地图探险）、`.lable`、探险行这些中文既没有 `font-family`、页面也不加载 `common.css`，`body` 更没声明字体，于是全部落到浏览器默认字体（数字却是 `tttgbnumber`，两套混排）。现在 `role-explore.css` 注册 `HYWenHei-55W`（`common/font/HYWH-65W.woff`）并把它放到 `body` 第一位，数字仍走 `tttgbnumber`。**原版同样缺**（原版 CSS 无该声明、原版 layout 也无 `common.css`），这属于补齐不是回退。
- **修体力页中文没有字体**：`daily-note-gs.css` 的 `body` 只写了 `font-family: "tttgbnumber"`（该字体 193 个字形、0 个汉字、无 fallback），所以树脂/委托/派遣等中文全是浏览器默认字体。现在 `body` 换成 `"HYWenHei-55W", "tttgbnumber", system-ui…`，纯数值列 `.item .right` 单独保留 `tttgbnumber`（数字观感不变）。
- **星铁体力页统一到同一口径**：`*` 规则本来就是汉仪文黑，但 `body` 写的是 `PingFangSC-Medium`、两块 `uid_*` 写的是 `MiSans-*`（这两个字体插件里根本没有文件），等于局部没有字体；现在三处都以 `HYWenHei-55W` 打头。
- 测试：`note` 40 → 45、`role-index` 42 → 46，各加一组字体静态断言（`@font-face` 指向插件自有 woff、`body` 第一优先、数字列仍是 `tttgbnumber`、不再只写缺文件的 MiSans/PingFang）。变异验证：探索页去掉 body 字体 → 1 条红；体力页退回 `tttgbnumber` → 1 条红；星铁页退回 PingFang → 1 条红；去掉数字列字体 → 1 条红。

## 2.11.6

- **扫码后绝区零角色也会归档 stoken**：`seachUid()` 原来只查 `hk4e_cn` / `hkrpg_cn`，任何账号的绝区零角色都不会写进 `data/stoken/<qq>.yaml`——纯绝区零账号表现为「完全没有 stoken」，混合账号表现为「少了绝区零那条」，CK 过期后都只能重扫码。现在三个 biz 都查。
- **条目显式记 `game`，不再靠 region 猜**：绝区零的 region 也是 `prod_*`，旧判据 `gameOfRegion()` 会把它当成星铁（`#我的sk` 里标成「星穹铁道」）。现在 `seachUid` 写入 `game: 'gs'|'sr'|'zzz'`，`gameOfRegion(region, game)` 优先用它，旧文件没有该字段时回退原前缀判据（行为不变、无需迁移）。
- **顺带修 `seachUid` 的 uid 取值**：原来直接读 `s.game_uid`，字段换名或给空串时会把角色静默丢掉（违反「接口字段走 `pickUid`」的约定）；现在统一 `pickUid()`，取不到时记 warn 跳过，不写空键。
- 测试：新增 `qr-seachuid.test.mjs` 17 条（三游戏归档、`game` 字段、纯绝区零账号、uid 缺失与换名兜底、旧数据回退）。变异验证：去掉 `nap_cn` → 9 条红；不写 `game` → 4 条红；`gameOfRegion` 忽略 `game` → 2 条红；退回读 `game_uid` → 2 条红。

## 2.11.5

- **新增 `#绑定uid`**（`*绑定uid` / `%绑定uid` / `#绑定 123456789` 同样有效）：只登记 UID（`type: 'reg'`），不建立 CK——原版 genshin 就有这条命令，之前只有「消息里带 UID 时自动登记」这一条暗道。口径仍是**不鼓励只绑定**：回执写明「这是只绑定 UID、不含登录状态」并引导 `#扫码登录`。位数不对（非 8~10 位）给格式提示而不是静默；`docs/模块-账号管理.md` 里「不出现 `#绑定uid` 教学」这条口径同步改成「入口保留但不鼓励」。
- **删除命令兼容原版写法**：`#删除uid 1`（空格 / 加号分隔）与 `#解绑uid1` / `#解绑ck1` / `#解绑stoken1` 现在都等价于原来的严格写法。此前按原版习惯打字会「命令没反应」。
- **删 sk 不再越界销毁别人名下的 CK**：`deleteSk()` 原先把全局账号行取来再 `delMysUser()`，于是「QQ 有 sk 条目、但该账号的 CK 记在另一个 QQ 名下」（双绑或扫码后 CK 绑定被拒的残留）时，会把对方的账号记录一起删掉。现在只连带删**自己名下**那份，否则只删 sk 并记 warn。
- **归属查询失败改为「放行 + 写明」**：`findOwnersByLtuid()` 查不到归属时按「无归属」放行（不让数据库抖动卡死正常绑定），日志明确写「已按无归属放行（该账号可能被两个 QQ 绑定）」，不再让人误以为拦截生效。
- 测试：`account-model` 81 → 102 条（兼容写法与 `#绑定uid` 的正/负例、绑定只登记不建 CK、删 sk 的边界用 DB 行断言——实例缓存会掩盖 destroy）、`user-model` 36 → 38 条（fail-open 挂载与日志文案）。变异验证：删 sk 退回旧级联 → 1 条红；日志去掉「放行」→ 1 条红；删除命令退回严格写法 → 6 条红。

## 2.11.4

- **修云原神 `over_num` 在弹窗已读时丢失**：`findGrantInPeriod()` 原来只回 `num`，报告里的「其中 X 分钟未到账」取自**未读**弹窗；弹窗发过即变已读，于是 `num` 对、`over` 变 0。现在按周期记录一并带回 `over`，`signCloudGame` 用它出文案。
- **修 `webVerifyForGame` 拼出重复 Cookie 字段**：服务端会重复下发 `aliyungf_tc` 这类同名 cookie，原先 `[ck, ...extra].join('; ')` 不去重，发给 `webLogin` 的会话里会有两份同名字段；改调授权链同一套 `mergeCookies()`（后者覆盖前者）。
- **收紧云游戏会话存档权限**：`data/cloud/` 目录 0700、`<QQ>.yaml` 0600（原先随 umask 生成 755/644），与 `data/stoken/` 对齐。
- **明确两处设备号刻意不同**：授权按 QQ + `axiu-cloud-web-`（扫码前拿不到 stuid），签到按 stuid + `axiu-cloud-`。签到在设备号不一致下已实测成功，**不做统一**（改了等于给已授权账号换设备指纹）；删掉 `cloudDeviceId()` 那句「与签到链路同口径」的误导注释，补 `signinDeviceId()` 显式导出，并用断言把「两者不同」钉住。
- 测试：`signin-cloud` 58 → 64（已读弹窗的 `over_num`、Set-Cookie 同名去重）、`cloud-auth` 55 → 60（设备号刻意不同 + 落盘权限，含 Windows 下的静态兜底）。变异验证：`over` 退回只读未读列表 → 1 条红；Set-Cookie 退回字符串拼接 → 2 条红；去掉 `mode` → 2 条红。

## 2.11.3

- **修 `#uid` 头像不随游戏**：`facePool()` 把 miao 的 `meta-gs` 与 `meta-sr` 合成了一个池子，于是原神行可能顶一张星铁角色的脸、星铁行也可能拿到原神角色。现在按游戏分池（`facePool(game)`），`toUidListView()` 按行所属游戏发牌：原神只用 `meta-gs`、星铁只用 `meta-sr`、绝区零只用 ZZZ-Plugin 的方形头像；该游戏没有可用图时留白，不跨游戏借。
- **修 Windows CI 上 `account-model` 全线转红（15 条）**：新增的规则提取断言按 `\n` 切源码，而 Windows 检出是 CRLF，行尾多一个 `\r` 让 `const RE_uid = /.../i` 这类行尾锚定的匹配全落空（只剩 3 条内联规则，5 条里少 2 条）→ 15 条断言连带失败。改为 `split(/\r?\n/)`。本机复现：把 `apps/account.js` 转成 CRLF 且用旧切法 → 15 条红；换新切法 → 全绿。
- **修 `#刷新ck` 按 uid 重复换票**：stoken YAML 是按游戏 UID 存的，一个米游社账号有原神 + 星铁两个角色就有两条；原实现逐 uid 换票，同一份 stoken 换了两轮（多两次 Passport 请求、多两次写库、多两次角色列表查询）。现在走 `listSkAccounts()` 按 stuid 聚合，每个账号只换一次票，转发消息每块标「账号 <stuid>（UID: …）」。
- **修查询路径不吃换票失败冷却**：`refreshAndRetry`（MysApi 查询触发）原先只写失败缓存不读，接口抖动时几十个请求各换一次票；现在与 `refreshCkByLtuid`（签到）共用同一份 10 分钟缓存。
- **修单个坏 stoken 文件拖垮全局查找**：`getBingStoken()` 原先直接 `YAML.parse` 每个文件且无逐文件兜底，一个坏文件就让整轮查找抛错、`findStokenByLtuid` 连带放弃外部目录——表现成「所有人 CK 到期都不再自动续」。现在逐文件走 `readStokenFile()`（自带 try/catch），坏的那条只丢一条。
- **修社区版块 gids 分割笔误**：`split(/[,，s]+/)` 把 `\s` 写成了 `s`，空格 / 换行分隔的 gids 不会被拆开（当前配置都是数字所以没炸）。
- 新增 `test/refresh-ck.test.mjs` 13 条：按账号聚合的换票次数、坏文件容错、冷却覆盖查询路径；变异验证：按 uid 分组 → 5 条转红，去掉冷却 → 1 条转红，退回裸 `YAML.parse` → 4 条转红。`signin-runner-users` 补 2 条 gids 分割静态断言（改回笔误即转红）。

## 2.11.2

- **修 `*uid` / `%uid` 等带游戏前缀的账号命令全部「没反应」**：框架在派发前会把 `*` / `%` / `星铁` / `绝区零` 改写成 `#星铁` / `#绝区零` 字面量并设好 `e.game`，而 `apps/account.js` 的 5 条规则是 `^#uid(\d*)$` 这种**不带游戏组**的写法，改写后一条都匹配不上——`*uid` / `*删除uid1` / `*删除ck` / `*我的ck` / `#星铁检查ck状态` 全部静默失败（原版 genshin 的正则里有 `(原神|星铁|绝区零|…)?`，所以原版没这问题）。5 条规则统一补可选游戏组，新增 `cmdGame()` 按「显式游戏名 > `e.game` > 原神」取分区。
- **`#uid` 回退原版的分区序号**：此前为让三件删除命令共用一个号，把行号改成了全图连续（`rows.length + 1`）。代价是①与原版/生态习惯不一致（`*uid1` 本应是星铁第 1 条）②某个游戏新增一条会让后面所有游戏的号整体位移。现在**每个分区各自从 1 起**（与原版模板 `{{idx+1}}` 同口径）：`#uidN` / `#删除…N` 指该分区第 N 条，不带前缀 = 原神、`*` = 星铁、`%` = 绝区零；删除不带序号时，写了游戏名就只认该分区、不跨区兜底。**语义断代**：`#删除ck2` 由「全图第 2 行」变为「原神第 2 行」。`account-model` 48 → 81 条（分区序号、跨区不串、5 条规则的正/负例）；变异验证：序号退回全局 → 2 条转红，`RE_UID` 去掉游戏组 → 5 条转红。e2e 新增 `09-uid-prefix`：真实框架下发 `*uid` / `*我的ck`，验改写后仍被接住。

## 2.11.1

- **修主人汇总从没发出去（路径深度）**：`modules/signin/batch.js` 与 `modules/startup/tasks/genshinGate.js` 里 `import('../../../lib/config/config.js')` 用的是搬迁前的深度——`modules/` 下要到 bot 根需 4 层、`modules/startup/tasks/` 下需 5 层，实际解析到不存在的 `plugins/lib/config/config.js` 与 `Axiu-Plugin/lib/config/config.js`，异常被 catch 成一行 warn。后果：定时签到的「开始今日签到（N 个账号）」与 master 私聊汇总自 `6a707c3`（抽出启动层）起**一次都没发出**（群报告走插件自己的 `signin.reportGroups`，所以群里看起来一切正常），genshin 版本提示同样发不出去。两处深度改正，并新增 `test/config-import-paths.test.mjs`（11 条）：按文件真实位置静态解析全部 `lib/config/config.js` 相对引用，必须一致落在 `<bot根>/lib/config/config.js`；变异验证：把 genshinGate 退回旧深度 → 2 条转红。
- **修数据库故障被当成「今天没人签」**：`signAllUsers()` 读用户表失败时原先把异常吞成空数组，批量层无法区分「空库」与「读失败」，照样写当日 `done`，于是当天再也不会补跑（启动补跑只认这个标记）。现在读库失败直接抛出，批量层记 `ok:false`、不写 done、不发报告；启动补跑失败记 warn 并返回 `ok:false`（原来还会打「补跑结束：0 个账号」）。新增 `test/signin-db-failure.test.mjs` 13 条，含对照组「真空表仍正常结束并写 done」；变异验证：把 runner 退回 `return list` → 9 条转红。

## 2.11.0

- **B 层落地：Genshin-Plugin 退化为模型转发门面**。它的 `model/` 只留 9 个转发桩（`gsCfg` / `user` / `gachaLog` / `base` + `mys/{NoteUser,MysUser,MysApi,MysInfo,DailyCache}`），实现全部在 Axiu `compat/`；`apps/`（19 个文件）与其余 27 个 `model/` 文件删除。命令不再由 genshin 提供，全部归 Axiu（分档见 `docs/命令归属与B层删除范围.md` 第 5 节：`#十连`/`#定轨` 放弃，`#充值记录`/`#公告` 暂不做，随之消失）。
- **为什么是转发而不是直接删**：框架 `lib/plugins/runtime.js` 固定 import `model/{gsCfg,user,gachaLog,mys/*}`；`ZZZ-Plugin`、`TianRu-plugin` 直接 import，`abyss-queue` 按路径探测；`miao-plugin` 虽不 import，但读 `Yz:genshin:mys:qq-uid:` 与 `genshin:user-cfg:` 两个键。桩保留这些路径与形状，第三方不用改。
- **新增版本门（告警式）**：加载时若检测到 `plugins/genshin/apps/` 仍存在（旧版 genshin），记一条 `warn` 提示两边命令会重复，不阻断加载。
- **修 `#体力` 失败吞原因**：`fetchNote()` 从「返回 false」改为返回 `{ ok, uid, game, retcode, message }`，命令层把每个 UID 的 `retcode` / `message` 写进日志并按类型回执——登录态失效（`-100` / `-1001` / `-111` / `-114` / `10001`）提示重新扫码，其它错误直接显示 retcode 与接口 message；渲染失败也不再算「没数据」。此前无论 CK 失效还是接口报错都回同一句「未获取到体力数据，请扫码」，无法定位。`test/note.test.mjs` 20 → 30 条（失败文案分类、`fetchNote` 失败形状、命令层不再吞错；变异验证：把失败分支退回 `return false` 会让 2 条转红）。
- **修 miao 别名回调递归爆栈**：`compat/gsCfg.getRole` 走 miao 的 `Character.get`，而 miao 的 `MetaData.getId` 未命中时会回调 `AvatarCard` 注册的 aliasFn，又回头调 `gsCfg.getRole`——形成 `RangeError: Maximum call stack size exceeded`（现场两次 unhandled）。现在新增 `_getRole(txt)`（只查 `MetaData.data` / `alias` 两张表，不触发回调链；miao 优先用它），并给 `getRole` 加重入保护；`compat-contract` 101 → 106 条（复刻 miao 的 aliasFn，未命中写法必须立即返回且不抛错）。
- **角色别名扩展：Atlas 优先、miao 兜底**：`compat/gsCfg._getRole` 先问 Atlas 别名 API（契约 v2 `resolveCanonical(txt,'gi',{type:'character'})`，聚合 miao / ZZZ / 预设 / 用户自定义四层），规范名再经 miao 的表验证（miao 只认自己的名字）；Atlas 未装/未收录则退回 miao 的 `data`/`alias`，都查不到返回**空对象**（miao 的回调直接读 `.name`，返回 `false` 会 TypeError）。Atlas 加载失败会在启动时 warn 并退回 miao，不静默。
- **补记递归的真实触发条件**：`#阿罗夏面板` 这类**带后缀的整串**在 miao 表里查不到 → `MetaData.getId` 走 aliasFn（`阿罗夏` 本身是查得到的，单独输入不触发）→ 旧实现在 `getRole` 里又调 `Character.get`，成环爆栈。星铁侧无此问题：miao 只给 `gs.char` 注册 aliasFn。
- **修 CI 两个已知失败**：① `export_time` 固定东八区（`formatTime` 改用 `cstParts`，v4 头里本来就写着 `timezone: 8`；此前用宿主本地时区，UTC runner 上整体差 8 小时），`gacha-transfer` 末尾加「TZ=UTC 子进程复跑」的判别断言（本机 UTC+8 也能抓到回归）；② e2e 私聊场景改发 `#我的sk` / `#我的cookie`——`#我的ck` 与前一场景群消息同文本，会被 TRSS 的 1 秒同文本节流丢弃（`checkLimit` 跑在 `dealEvent` 之前，`e.isPrivate` 尚未赋值，私聊也进该分支；框架自带 `#状态` 同样被丢，与插件无关）。该行为记入 `docs/测试.md`。
- **修 `#体力` / `#探索` 遇验证码直接失败**：这两条命令直连 `MysApi.getData`，绕开了 genshin `MysInfo.get` 里的 `checkCode`，于是 `1034`（Geetest 验证码）被当成普通失败。新增 `model/mys/captcha.js`（`queryWithCaptcha` / `isCaptchaRetcode`）：命中 1034/10035 交给 `mys.req.err` 过码并采用重放结果，过码不可用则回退原响应；回执把验证码单列一类（不再显示「接口无响应」）。同时 `MysApi` 不再向米游社发 `x-rpc-device_fp: undefined`（取不到指纹就不带该头）。新增 `test/captcha-query.test.mjs` 15 条，`note.test` 30 → 32 条。
- **修手动打码页打不开验证码（issue #3）**：页面原先所有 css/js 都指向第三方 `https://img-hut.top/gt/`，该站点已整体 404，于是页面空白、验证码不加载。现在 `style.css` / `script.js` 由本插件自托管（`model/GT-Manual/assets/`，经 `GET /GTest/assets/:file` 白名单下发），页面改为原生 DOM（去掉 jQuery），极验 `gt.js` 取官方 CDN。`gt-manual-guard` 30 → 42 条（资源白名单、目录穿越、页面不再引用 img-hut、不再引 jQuery）。
- **修接口 uid 变空导致页面/签到丢账号**：米游社角色列表开始返回 `uid` 字段，而 `game_uid` 可能是空串；直接读 `game_uid` 的四处（`MysUser.reqMysUid`、`checkCkStatus`、`qrUser.seachUid`、`noteView`）会把 uid 丢成空，签到与 `#uid` 跟着空。新增 `components/mysFields.js`（`pickUid` / `pickNickname`，多字段名兜底 + 8~10 位形态校验）并接入上述读点；`reqMysUid` 取不到 uid 时改为**告警跳过**而不是静默丢弃。视图合并顺序统一为「接口数据在前、显式 `uid` 在后」。新增 `test/mys-uid-fallback.test.mjs` 17 条。
- **四个页面改用 genshin 原版模板**：体力（`daily-note-gs/sr`）、数据总览（`role-explore`）、账号列表（`uid-list`）、札记（`ledger-gs/sr` + `ledger-count-gs/sr`）的 HTML/CSS 原样搬入 `resources/html/`，数据层按原版 `noteData` / `noteSr` / `dealData` / `ledgerCountData` 移植整形，字段名与模板逐一对齐；自研的 `resources/{note,uid,ledger,role-index/explore,role-index/areas}` 删除。之前这些页面按自设计数据结构渲染，模板名对不上原版页面，出图是空白或不完整。
- **札记图表与素材本地化**：`script/g2plot.min.js`（G2Plot 2.x UMD，约 1.0 MB）随模板搬入，饼图/柱状图不依赖网络；星铁页的星琼图标原指向 `webstatic.mihoyo.com` 的远程地址（该 URL 一旦失效页面就白一块），换成本地 `StarRail/img/other/hcoin.png`；页头底图用 `img/roleIndex/namecard/*`，地区图沿用 `img/other/`。
- **`#uid` 行号改全局序号**：原版模板按分区序号（每个游戏从 1 开始）编号，而删除命令用的是全图序号，移植后模板改读 `uid.no`，图上第 N 行与 `#删除uidN` 始终对齐。
- **渲染默认值收口**：`components/render.js` 统一注入 `_miao_path` / `headImg` / 两套 layout（`html/layout/{default,genshin}.html`），页脚统一 `{{@sys.copyright}}`（原版 layout 只印框架名，与插件其它页面口径不一致）；新增 `components/miaoAssets.js`，按 miao 的目录约定探测角色头像与页头立绘，缺 miao 时返回空串、不阻断出图。
- **星铁体力页派遣头像不再破图**：接口给的是角色 id（`1001` 之类），原版直接塞进 `src` 会出破图；现在按 id 查 miao 的角色头像，查不到落回占位图（`StarRail/img/role/派遣头像.png`）。
- 测试：`ledger` / `ledger-stats` 重写为新视图契约（25 / 28 条），`role-index` 21 → 32、`note` 38 → 40、`account-model` 27 → 37；全量 **45 套全绿**。
- **修 `#体力` 崩在 `MIAO_RESOURCE is not defined`**：模板换版时把 `apps/dailyNote.js` 里的 `MIAO_RESOURCE` 常量删了，调用处还在传 `{ ...result.view, _miao_path: MIAO_RESOURCE }`，于是命令一进渲染就 `ReferenceError`（`_miao_path` 早已由 `components/render.js` 统一注入）。改为直接传 `result.view`；`apps/gachaAllLog.js` 同款冗余一并去掉。新增 `test/render-assets.test.mjs` 第 7 节做**调用口径巡检**：render 实参里不许出现 `_miao_path`、`MIAO_RESOURCE` 必须自己定义、静态模板名必须存在（动态模板按前缀查）。变异验证：把这一行改回旧写法，该节转红。
- **修 `#uid` 图里的空白行**：库里残留着接口给过的空串 / 半截 uid（`game_uid` 为空串那阵写进去的），`buildAccountView` 照单全收，渲染出来就是「有行、UID 空」的空白行。新增 `components/mysFields.js` 的 `isValidUid()`（8~10 位纯数字），ck / sk / 注册三类来源都过滤非法 uid。这是**显示层兜底**：写入端（`reqMysUid`）已在上一批改为告警跳过，历史脏数据仍需重绑或 `#刷新ck` 才会被覆盖。`account-model` 27 → 41 条（新增 4 条空 uid 过滤断言）。
- **云原神判定改按 04:00 周期（关键修正）**：米游社的「今天」从东八区 04:00 起算，原先按自然日比对会把 04:00 前的发放算到前一天、也会把「本周期已发」误判成「没发」。新增 `periodStart()` / `findGrantInPeriod()`，把**未读 + 已读**两个列表合起来按周期比对 `created_at`。真机验证：87849947 的两条未读记录（12-07 22:44、12-08 05:51）在 12-09 02:00 应判「本周期已发放 15 分钟」，修复前判「不加时长」。
- **确认发放由 `wallet/get` 触发**：12-08 05:51 的发放正落在当天 `#全部签到`（05:48–07:08）窗口内，此前「wallet 不触发发放」的结论作废；同周期重复请求无增量属正常。
- **云原神默认开启**：`signin.cloud.genshin` 默认值 false → true（授权即参与，没授权的账号算未参与、不进分母、不 @）。
- **云原神判定补「已读弹窗」**：每日 15 分钟发过之后弹窗会变已读，只查未读永远判「未获得」。新增 `findGrantToday()` 按 `created_at`（东八区）比对今天，并把它接进 `signCloudGame`；报告仍只写「加时长 / 不加时长 / 失败」。真机探测（授权账号）确认：`wallet/get` 与 `gamer/api/login` 都**不会**触发发放，云原神没有可自动化的签到接口，15 分钟只能由用户真正登录云游戏获得——结论与实测写进 `docs/模块-签到.md` 8.6.1。
- **数据总览失败不再只说「未取到数据」**：`index` 失败时日志带 `retcode` 与 `message`，回执按类型区分（登录失效提示重新扫码、验证码提示过码、其余带 retcode）。真机复现：`index` 返回 1034，`createVerification` 正常，说明卡在过码求解而不是接口本身。
- **长任务加开始通知**：单人 `#签到` 先回「正在签到，请稍候…」；`#全部签到` 先回「开始今日签到（N 个账号）...」；定时任务向 master 私聊与各 `reportGroups` 发同一句。人数取「筛出有 CK 的用户之后」的真实参与数（0 人则不发通知、只记日志），不再让用户对着几十秒到一小时的静默猜。
- **修过码链：一个 challenge 只解一次，重试换新挑战**。`model/loveMys.js` 的 `solveGeetest` 原来会在求解器内部拿同一个 `gt/challenge` 重试 3 次——challenge 是一次性的，第 2 次开始 geetest 只返回错误体，本地 test_nine 服务 `crack.py` 解析 `["data"]` 直接 `KeyError` → 500；线上 00:04 那次社区签到就是这么丢的。现在求解只做一次，重试交给调用方：游戏由 `signOne` 下一轮 `sign` 拿新 gt/challenge，社区由 runner 重新 `runBbs`（重新 `createVerification`）。用授权账号实测：连发两次 `createVerification` 得到两个**不同**的 challenge，证明这是唯一正确的重试方式。
- **过码失败日志带原始响应**：通道返回 200 但没解出来时（`status=success / data.result=fail / msg=unknown exception`），日志不再只写 `retcode=?`；另外把「识别完成[]（模型没识别出目标）」与「同挑战重复提交导致的 500」两种情形写进 `docs/模块-过码.md`，排查先看服务端 `test_nine` 日志。
- **云原神报告改成只写观测到的事实**：`加时长 / 不加时长 / 失败`，不再断言「今天已签」（日志里只有 `free_time` 未增加这一条证据，无法区分已签、未触发与风控拦截）。
- **社区过码补 uid**：社区调用求解时没传 uid，导致 `[米游社接口][getFp][]` / `[test_nine][]` 里身份为空；现在用该账号任一游戏 UID 兜底，日志空值统一显示 `-`。
- **签到报告按受众重做（群 / master / 个人三层）**：群报告只发本群成员口径的统计 + 云游戏提示 + 「需重新扫码」人名（末尾 @ 本人），不再把别群的人写进本群；master 私聊只发全局汇总并指向日志；个人 `#签到` 只说自己。**任何面向用户的文案都不再带 retcode / 接口原文**（`(-100)`「请登录后重试」这类只进日志）。
- **用户口径改三分类**：完成 / 部分成功 / 失败；云游戏未授权 = 未参与（不算失败），验证码与接口抖动按最终结果算（过码成功即成功）。「需重新扫码」是失败里的一个子集，只给 sk/CK 换票失败的人，用于 @ 与提示。
- **账号级短路**：同一 `ltuid` 首次换票失败后，本轮后续 UID / 社区不再尝试（昨晚 16 个账号被换了 59 次空票），统一记 `needsRescan`；`ckRefresh.refreshCkByLtuid` 的并发锁改为返回**真实结果**（原来等待者恒拿到 `null`），并加 10 分钟换票失败缓存。
- **发送节奏**：先 master 再各群，任意两个目标之间随机 3–7 秒（昨晚 07:07 三条群报告因连续投递被适配器判失败）；报告不再切条。
- **云游戏参与门槛改「授权即参与」**：只有 `data/cloud` 里有会话的账号才尝试云签到，未授权的人不进云原神分母、不 @（目录名保持 `data/cloud` 不变）。
- **修定时签到「用户 0 人」**：`modules/signin/runner.js` 从 `model/db/index.js` 取的是 `{ default: UserDB }`，而该模块只有具名导出 → `UserDB` 为 undefined，`findAll` 抛错后被 catch 吞成空数组，于是每天的报告都是「用户 0 人｜完成 0｜失败 0」并留一行 `读取用户表失败`。改为具名导入；新增 `test/signin-runner-users.test.mjs`（7 条，含「空用户表不产生 error 日志」——把导入退回旧写法会让 4 条转红）。
- **修报告发往 `NaN`**：`masterQQ` 里的 `stdin`（TRSS 控制台模式占位符）被 `Number()` 成 `NaN`，适配器报 `user_id: expected a positive integer`。新增 `components/targets.js`（`numericIds` 只留正整数、`chunkText` 按行切条），签到报告与排行刷新汇总都改走它；没有数字 master 时记 info 并跳过，不再尝试发送。
- **恢复旧实现的报告粒度**：2.10.2 重写时把报告收成了计数文本，这次按旧实现（`b315902^`）补齐——失败明细**按用户分组**（每人最多 20 条，超出折叠）、**成功明细只发 master 私聊**（社区带「可领 N 米游币」、云原神带分钟数）、**群聊 @ 失败用户**（数字 QQ 且在群成员表内，否则文本）、两者都带**版权行**；私聊长报告按 1500 字切条发送。
- **配置恢复两个旧键**：`signin.notifyGroup`（默认 true，群通知总开关）与 `signin.randomDelayMin`（默认 0，定时签到随机延迟上限）；`defSet` / `config.yaml.example` / `components/config.js` 默认值 / 锅巴表单项与模板变量映射一并补齐，`docs/配置.md` 里原本悬空的两个模板变量由此对上。
- **社区米游币进报告**：`model/signin/bbsSign.js` 的 `runBbs()` 返回 `points`（来自 `can_get_points`），供报告显示。
- 测试：`signin-report` 更新到 45 条（分组报告、`@` 判据、目标过滤、切条、接线约束），新增 `signin-runner-users` 7 条；全量 **46 套全绿**。
- 验证：`pnpm test` 46 套全绿（含依赖 genshin 的 `sr-device-timeout`）；9 个转发桩逐个 import 冒烟通过；四个新页面用离线渲染探针实际出图核对（原神/星铁各一张）。**未验证**：真实 bot 启动与命令回归（开发机无 Redis）。
- **修跨日后「没有 CK」的假性失败（关键）**：查询池（哪条 CK 查过哪个 UID）落在按日过期的 Redis 键 `Yz:cache:<game>:<serv>-MM-DD:query-detail`，只有扫码登录 / `#刷新ck` 会写，插件启动时也没重建。跨日之后池子是空的，而 `checkUidBing()` 走 `getByQueryUid(uid, game, true)`（只认 UID 本人的 CK），未命中就直接 false —— `#体力` / `#探索` / `#原石` 一起回「未获取到数据」，账号与 CK 其实都在库里。真机证据：CK 12-08 23:21 刷新（写进 12-08 的键），12-09 00:15 起三条命令全部失败，00:54 的提交之前就已发生。现在 `onlySelfCk` 未命中时由新增的 `MysUser.findCkByDb()` 扫账号表兜底并回填池子（不联网），`index.js` 启动时另跑一次 `MysInfo.initUserCk()` 预热；`onlySelfCk=false` 的分配语义不变。
- **失败口径分清「没 CK」与「没数据」**：`#探索` / `#原石` 在 UID 有绑定但没 CK 时改为打日志 `无可用 CK uid=…`（此前静默 `continue`，日志只剩一句「未取到数据」，这次排查绕了远路）并回执 `未找到与 UID xxx 绑定的 CK，请「#扫码登录」`。
- **修 CI 红**：`signin.cloud.genshin` 默认改 true 之后，e2e `01-signin-status` 仍在断言「云游戏：关闭」，四个 job 全挂在同一条；断言改为「云游戏：云原神 开启」+「#云游戏扫码登陆」（CI 无授权 → 未授权），`test/README.md` 的场景表同步。
- 测试：新增 `test/mys-user-pool.test.mjs` 11 条（池空兜底、回填后不再扫表、无归属/CK 为空不凑数、分配路径不扫表、跨游戏 UID 不认）；变异验证：把兜底改回 `return false` 会让 6 条转红。全量 **47 套全绿**。
- **抽出启动层 `modules/startup/`**：`index.js` 只保留配置初始化、版本门告警、`gsCfg` 初始化与 `apps` 加载；一次性 / 跨重启的工作交给编排器（`runStartup()` 不 await，单任务失败只告警，顺序为 清理 → 查询池 → 签到补跑）。任务表 `TASKS` 里为 `genshinVersionGate`（版本门 + 主人通知）与 `masterNotify`（启动结果汇总）留了注释位，下次做时加一行即可。
- **每日签到断点重跑**：重启 / 崩溃 / 更新导致当天 05:00 那次没跑时，启动后补一次。判定不解析 cron，而是问 node-schedule「下一次触发是否还落在今天」；跑过的痕迹是 Redis 的 `Axiu:signin:state:<日期>`（成功结束才写，崩了不写）；补跑**静默**——不发开始通知、不发报告，只写日志与标记；用 `lock: 'try'` 不排队；只在启动时检测，不设运行中 / 过期阈值。开关 `signin.resumeMissed` 默认开（四处配置同步）。
- **批量链路抽到 `modules/signin/batch.js`**：锁 → 随机延迟 → 开始通知 → 报告 → 运行标记合成 `runBatchSignin({ reason, silent, lock, onStart })`，定时 / `#全部签到` / 启动补跑共用；`apps/signin.js` 退回命令层。`test/signin-report` 与 `test/review-b-fixes` 的源码断言随之改读新文件。
- **临时清理进启动层**：`model/LegacyCleanup.js` → `modules/startup/tasks/legacyCleanup.js`（仍是**整份文件临时**，2026-12-31 到期整体删除），调用点只剩 `TASKS` 里的一行。
- 测试：新增 `startup-orchestration` 9 条、`signin-resume` 19 条、`signin-batch` 8 条、`legacy-cleanup` 7 条；变异验证——去掉 done 判定 / 去掉失败隔离 / 漏清 `.git/config` 分别让对应断言转红。全量 **51 套全绿**。
- **断点续跑：每人一条结果落 Redis**。此前 `logResults()` 只在整轮结尾调用一次，崩溃即整轮明细一起消失，也说不清断在谁。现在每人开始前写游标 `Axiu:signin:cursor:<日期>`、完成后写结果 `Axiu:signin:results:<日期>`（Hash，field=qq，只存 `{qq, games, bbs, cloud}`）；续跑读出已完成的人交给 `signAllUsers({ skipQq })` 跳过，报告按**当日累计**合并（`mergeSigninResults`，同一个人以后写的为准）。`skipped`（无 CK / 云游戏未授权）算完成；残留游标不做超时判断，只用于日志「上次断在谁」。
- **`#全部签到` 保持「本轮」口径**：不读已完成、不跳过、不合并、也不写当日结果，避免手工补签污染定时口径。
- **锁改挂 `globalThis[Symbol.for('axiu.signin.lock')]`**：热重载会重新 import `lock.js`，模块级锁被重置会让新实例以为没人在跑，出现双跑。
- 测试：`signin-batch` 8 → 19 条（崩溃后已完成的落盘、续跑跳过、当日累计合并、手动本轮口径、合并规则）；变异验证——去掉 `skipQq` 传递 / 去掉合并分别让对应断言转红。
- **启动层加 genshin 版本门**：`plugins/genshin` 不是 `AxiuCN/Genshin-Plugin` 的 `main` 时，私聊 master 提示可直接切到特化版（正文逐字取自维护者文案，含「社区改版可能更强，谨慎选择」）；是特化版则写 `data/genshin/verified.json`，之后启动只查这个文件、不再调 git。判定只看 `origin` + 分支，不看目录结构。
- **`#切换genshin`**：整目录备份到 `plugins/genshin.bak/genshin`（备份里的 `index.js` 在第二层，框架不会加载），再 `--depth 1` 浅克隆我们的 main 换位；克隆/换位失败一律回滚，不留空的 `plugins/genshin`；已有旧备份直接拒绝。`#关闭genshin切换提示` 写同一个标记文件（三种来源共用，避免两份文件语义冲突）。
- **移除 index.js 里的内联版本告警**：检测逻辑整体进启动任务 `genshinGate`，`index.js` 只保留加载与编排。
- 测试：新增 `genshin-gate` 32 条、`genshin-switch` 23 条（含克隆失败回滚、文案整串比对）；`startup-orchestration` 改为四条任务。全量 **53 套全绿**。
- **`#uid` 头像不再空白**：视图层从来没给 `face` 赋值（`toUidListView` 只转 `row.face`，而行数据里没有这个字段），模板对非绝区零行拼出来的是目录本身。现在每次出图重新洗牌发牌：原神/星铁用 miao 的 `meta-gs` / `meta-sr` 角色头像，绝区零用 ZZZ-Plugin 下载的 `images/nanoka/square_avatar`（跳过 1 字节占位文件）；同一张图内不重复、每次渲染顺序不同，对应插件没装时留白。不再为头像逐个 UID 打 `index` 接口，省掉每行一次请求与过码风险。模板改成直接吃绝对路径，去掉 `zzz_face` 特判。
- **修数据总览「部分字掉进系统字体」**：`tttgbnumber` 只含数字/拉丁，而 `{{item.num}}` / `{{line.text}}` 里混着「级」「未解锁」「第12幕」这类中文，汉字单独回落系统字体。新增 `splitNumUnit()` 把「纯数字 / 数字+级或%」拆成 `{num, unit}`，其余整串当文本；模板把单位与文本放进 `.unit` / 文本节点用正文字体渲染，数字仍走数字字体。
- 测试：`role-index` 32 → 42 条（拆分规则 7 条 + 视图字段口径）、`account-model` 41 → 48 条（发牌器不重复/池空留白、占位文件过滤、绝对路径、绝区零行头像）。
- **探索上限表对齐到 2026-12 数据**：`resources/role-index/limits.yaml` 全量更正——成就 1844→1909、角色 121→125、冰神瞳 140→230、传送点 839→882、奇馈 416→436、华丽 410→423、珍贵 1073→1105、精致 3372→3467、普通 3838→3915。同日实测确认：交互地图的 `point_count` 只覆盖它标出的点位，宝箱总数（含一次性秘境 / 任务 / 活动副本）不能在图上累加，所以宝箱仍按米游社口径手更；地图可用于交叉验证秘境 / 神瞳 / 奇馈。每日抓取的 Action 按维护者决定**暂缓**，触发规则记在 `docs/架构.md`。
- **版本停在 2.11.0，不进 3.0.0**：B 层是结构变更（minor），但产品侧还有一批待修 bug，未到能用的程度；3.0.0 等这批修完再评估。

## 2.10.4

- **接入云端 CI（当时六组合矩阵；macOS 后由公共 CI 移除，现为四组合）**：新增 `.github/workflows/ci.yml`（引用公共 CI `AxiuCN/Yunzai-Plugin-CI`，三平台 × Node 24/26）、`ci/profile.mjs`（合成身份 + `genshin` / `miao-plugin` 两个 companion，`master`）、`test/e2e/` 九个场景。e2e 验的是真实框架下的加载、真实 OneBot 消息与真实渲染出图，全部离线、不用任何凭据；`pnpm test` 不受影响。
- **新增 9 个 e2e 场景**：插件加载（`apps/` 下每个 app 都必须无 `载入插件错误`，清单从源码现读）、`#签到状态` 默认口径（含「云游戏：关闭」）、群聊 `#我的ck` 不外泄、私聊空态、`#uid` 空库文本引导、`#删除uid` 入参守卫、主人 `#代` 用法提示、`#Axiu帮助` 与 `#记录帮助` 出图。
- 文档：`test/README.md` 增加 e2e 场景表与口径，`docs/模块-圣遗物总榜.md` 去掉盘符与「服务器」这类部署口径（入库文档只写行为），`docs/测试.md` 增加「e2e 与公共 CI」（三层划分、为什么不本地一键跑、失败看哪四个 artifact、新增场景步骤、红了先归因不许改断言），`AGENTS.md` 测试段补 e2e 与 CI，`README.md` 加 CI 徽章。
- 顺带修正 `README.md` 安装说明里的子模块路径：`tool/MihoyoBBSTools` 已退役，现为 `tool/test_nine/test_nine`（旧命令在新克隆上会报「did not match any file(s)」）。

## 2.10.3

- **云绝区零下线，只支持云原神**：`CLOUD_GAMES` 只注册 `genshin`；`signin.cloud.zzz` 配置、锅巴项、报告与 `#签到状态` 的云绝区零行、runner 分支全部移除。云绝区零的客户端取证已完成（`app_id 12` / `channel_id 1` / `appKey 8844b676…` / si 算法），但换票要的是 mdk 账号登录 token，通行证会话换不出来（`webLogin` 12 种组合全 `-114`，`v2/login` 三种 token 全 `-114`），判定不可自动化，等未来 PR；结论与接入步骤写在 `docs/模块-签到.md` 8.4.2。
- **修 `#扫码登录` 被云游戏授权抢走**：云游戏授权的正则此前把 `#扫码登录` / `#登录` 也算了进去，与 `apps/qrLogin.js` 同为 priority -10000 且先注册，导致普通扫码登录收不到命令；现在云游戏正则要求出现「云」，普通扫码指令归还 `qrLogin`。新增 `test/command-conflict.test.mjs`（24 条）守边界。
- 测试：删除 `cloud-zzz` 套件，`signin-cloud` 补「只启用云原神」四条断言（`CLOUD_GAMES` / 配置 / runner / 参数表）；全量 43 套全绿。

## 2.10.2

- **签到三条链路按 MihoyoBBSTools 重排**（基准：本地 .dsh/MihoyoBBSTools，对照 mihoyobbs.py / gamecheckin.py / login.py / setting.py）。此前是「拿它的常量、套我们已有的 model 层」，只抄了盐值和接口地址，没抄控制流，导致请求头分工、验证码来源、重试头、节流、设备号整片偏离。
- **游戏签到按 gamecheckin.py 判定**：retcode 0 且 data.success === 0 才是成功（原来不看 success，success === 1 的验证码态会被误报成「签到成功」）；验证码的 gt / challenge 由 luna/sign 响应直接给出，重放带 x-rpc-challenge / x-rpc-validate / x-rpc-seccode 三个头并等 6–15 秒；info 非 0 一律按 CK 问题换票重试；first_bind 提示先手动签到。
- **绝区零走自己的域名与区服**：act-nap-api.mihoyo.com/event/luna/zzz/{home,info,sign}，不再和其它游戏共用 takumi 域；区服标识按游戏取（原神 cn_gf01 这类，星铁与绝区零 prod_*，此前 zzz 被塞了 cn_gf01）；只有原神、绝区零带 x-rpc-signgame，星铁不带。
- **社区请求头按 mihoyobbs.py 分工**：任务列表用网页头 + 账号 cookie（不带 DS / client_type），帖子列表 / 看帖 / 分享 / 版块签到 / 点赞全部用 App 头 + stoken cookie（stuid;stoken;mid）。此前帖子和分享走的是网页头。
- **社区 1034 走 bbs 域挑战**：misc/api/createVerification?is_high=true → 解 gt/challenge → misc/api/verifyVerification → data.challenge → 带 x-rpc-challenge 重放 signIn，最多两次尝试；点赞 1034 同样重试一次。此前用的是 loveMys 的游戏记录域挑战，域不对，验证必然被拒。
- **社区 -100 区分两种含义**：任务列表 -100 是 cookie_token 过期 → 换票重试一次；版块签到 -100 是 stoken 失效 → 报「登录失效」并中断，不删用户凭据。
- **CK 刷新只换 cookie_token**：refreshCkByLtuid() 改成解析现有 cookie → 替换 cookie_token(_v2) → 旧名与 v2 同值 → 拼回（同 update_cookie_token），login_ticket / ltoken 等字段原样保留；此前的整体覆盖会丢字段，所以当时只能不落库。
- **节流新增 signin.pace（默认开）**：每个 UID / 游戏 / 版块之间等 2–8 秒，过码重放前等 6–15 秒，帖子任务每个动作之间等 2–8 秒，对齐 wait() 与 time.sleep(random.randint(2, 8))。
- **过码求解恢复有限重试**：同一挑战最多试 3 次（间隔 1.5 秒），通道偶发 500 / 超时返回 `false` 时不再一次打空就整条社区失败；外层 `captcha.js` 仍只调一次，总请求数 ≤3，不会重演 3×3=9 连。失败日志会写明是「请求失败」还是 retcode/message。
- **云游戏链路改为通用骨架（只启用云原神）**：新增 `model/signin/cloudGame.js`（`CLOUD_GAMES` 参数表 + 换票 + si 签名 + 钱包/通知 + 判定），`cloudGenshin.js` 退化为固定 `gameKey` 的薄包装；`#云绝区零token` 与 `apps/cloudZzz.js`、`model/signin/cloudZzz.js` 手填路径下线。云绝区零参数虽已取证，但凭据无法从会话派生，未启用（见 2.10.3）。
- **云原神弹窗文案认「每日登陆奖励」**：线上真实文案是「每日登陆」（登陆），此前只匹配「每日登录」，于是弹窗明明在（未读 1 条）却被判「未获得」。2026-12-07 用真实账号取证：`wallet` 的 `free_time` 已发到 74、`send_freetime` 为 0，正读通知已空、**已读**列表第一条就是 `{"num":15,"over_num":0,"msg":"每日登陆奖励","func_type":9}`；`gamer/api/login` 返回 0（data 只有 `new_user`）且再读钱包不变，说明发放凭据只有这条弹窗。现在 `每日登[录陆]` 都认。
- **云原神存档 cookie 清洗**：服务端会下发同名覆盖与空值清 cookie（`ltoken=;`），且同一会话的不同响应会重复下发同名 cookie（WAF 的 `aliyungf_tc` 每次一个值）——此前存档里会出现两份同名项。现在 `cookieFromSetCookie`、候选拼接（`mergeCookies`）、校验后合并 set-cookie、存档读写全部按名去重（后者覆盖）并丢空值。
- **云原神判定补钱包二次读**：弹窗没有、`send_freetime` 为 0、但 `free_time < 600` 时，15 分钟可能已并进 `free_time`——同 MHYY / MiyoQian 等 3–6 秒再读一次，按 `free_time` 增量报成功，两次都没涨才判「未获得」；同时每次打一条 `free_time / send_freetime / 通知条数` 的 info 日志。
- **过码适配收缩为「只解不建挑战」**：model/signin/captcha.js 只保留 gt + challenge → validate（loveMys 新增 solveGeetest，通道仍是 test_nine / 2captcha），挑战由 luna 响应或 bbs 域各自创建；**一个挑战只解一次**，重试放在换新挑战那一层（重复提交同一个 gt/challenge 会被通道判无效）。
- **云原神签到判定用「每日登录奖励」弹窗**：云原神没有独立签到接口——每日 15 分钟是登录即发，wallet/get 既是读取也是触发。真正能证明发放的是弹窗通知（口径取自 MHYY 与我们自己的抓包；MihoyoBBSTools 走的是 send_freetime + 二次读，两者不同）。over_num > 0 仍算成功并点明超出 600 分钟上限的部分未到账；列表为空判「今天已领」；通知接口异常才退回钱包的 send_freetime。
- **云原神改为扫码授权（新增 `#云原神扫码登陆`）**：`webVerifyForGame` 认的是**网页登录会话**——2026-12-07 真机实测，`exchange` / `verifyCookieToken` / `verifyLtoken` / `genAuthKeyByCookieToken` 全部 OK，但 stoken / cookie_token 派生的 cookie 打 `webVerifyForGame` 一律 `-100`（试遍账号 ck、stoken ck、两者拼接、仅 v1、仅 v2、app_id 两种、client_type 24/22/2、device_fp、x-rpc-token、换 origin），直接打 `webLogin` 是 `-114`。现在改用云原神自己的 app_id（`c76ync6mutq8` / client_type 24）扫一次码：Confirmed 时用 `tokens[]` 与 `Set-Cookie` 组候选 cookie 逐个过 `webVerifyForGame`，通过的会话存 `data/cloud/<QQ>.yaml`（按 stuid），签到直接复用；会话失效报「请重发 #云原神扫码登陆」且不删存档。`webVerifyForGame` 下发的 set-cookie 继续合并带进 `webLogin`（否则 -114）。三家参考实现（MihoyoBBSTools / MHYY / MiyoQian）在这一步都是让用户手填 combo_token，本条是自研。
- **设备号统一为 UUID v3 且按账号固定**：社区 / 游戏 / 云原神都用 uuid3(NAMESPACE_URL, 'axiu-<模块>-<ltuid>')，与 MihoyoBBSTools get_device_id() 同算法；此前社区用 md5、云原神每个请求随机 uuid4。
- **失败信息带步骤**：社区失败会写明是「任务列表」还是「某版块」，并带上 retcode。
- 测试：signin-luna 19 → 32 条（success 语义、绝区零域名、三头重放、first_bind），signin-bbs 22 → 53 条（两套头分工、bbs 域挑战、-100 两种含义、点赞重试、runner 接线、求解重试接线），signin-cloud 11 → 42 条（弹窗解析含线上「每日登陆」文案、set-cookie 传递、凭据候选、设备号稳定、钱包二次读、辅助函数自洽），cloud-auth 41 → 48 条（另含候选 cookie 去重与存档清洗），signin-report 19 条，新增 cloud-auth 41 → 54 条（候选 cookie 组装、逐份校验、落盘往返、同名去重与合并、指令与 runner 接线）、cloud-zzz 30 条（token 校验、钱包与通知判定、二次读、combo 存取、指令接线）；全量 43 套全绿。

## 2.10.1

- **云原神签到判定改用「每日登录奖励」弹窗**：云原神没有独立签到接口——每日 15 分钟是登录即发，wallet/get 既是读取也是触发。真正能证明发放的是弹窗通知 {"num":15,"over_num":0,"msg":"每日登录奖励"}（与 MihoyoBBSTools / MiyoQian / MHYY 三份实现对照，其中读 notification 的是 MHYY）。现在改为读 gamer/api/listNotifications：over_num > 0 仍算成功并点明超出 600 分钟上限的部分未到账，列表为空判「今天已领」，通知接口异常才退回钱包的 send_freetime。
- **验证码链路接线**：游戏签到与社区版块签到命中 1034 / 10035 时，走 model/signin/captcha.js → loveMys.geetest()（test_nine / 2captcha / 手动），拿到 challenge 后带 x-rpc-challenge 重试，次数取 signin.captchaRetries。签到是直接 fetch、不走 MysApi，所以不触发 mys.req.err，过码是单独适配的；定时任务无 e 时手动打码不可用，自动通道不受影响；帖子任务（点赞 / 分享）不重试。
- **社区签到请求头对齐 MihoyoBBSTools（真机反馈修复）**：任务列表走网页头时不再带 DS / client_type（多了会被判「登录失效」）；版块签到补齐 x-rpc-verify_key、x-rpc-device_id / device_name / device_model、x-rpc-client_type: 2 与 x-rpc-h265_supported，设备号按 cookie 里的 ltuid 派生。原神签到成功而社区报「登录失效」不是 CK 问题，是这两个头不对。
- **云原神换票补 set-cookie（-114 修复）**：webVerifyForGame 下发的通行证 cookie 必须带到 webLogin，否则返回 -114 登录状态失效；requestJson 现在返回 setCookie，signCloudGenshin 用合并后的 cookie 换票。
- **社区 -100 先换 cookie_token 再重试（对齐 MihoyoBBSTools）**：mihoyobbs.py get_tasks_list() 接到 -100 时并不认为 sk 失效，而是调 login.update_cookie_token() 用 stoken 换一个新 cookie_token 写回 cookie 再重试一次。签到现在同口径：社区报登录失效 → refreshCkByLtuid 换票 → 重试一次。这也解释了「原神签到成功、社区却说不登录」——luna 认 ltoken，社区认 cookie_token。
- **云原神 -114 归为凭据失效**：webVerifyForGame 会话校验失败或 webLogin 返回 -114 时按 ckExpired 处理，交给上层刷新 CK 重试（此前只认 -100/-1001，-114 被当普通失败而不刷新）。
- **CK 刷新支持外部 stoken 目录**：findStokenByLtuid() 在自有目录找不到 stuid 时，再去 xiaoyao / xhh 目录只读查找——用这些插件扫码登录的用户，sk 只在对方目录里，原来会「找不到 stoken 所以不刷新」。
- **失败信息带步骤**：社区失败会写明是「任务列表」还是「某版块」，方便定位。
- 测试：signin-cloud 11 → 24 条（弹窗解析与判定、超出上限、通知请求头、set-cookie 传递、-114 归类），signin-bbs 22 → 37 条（1034 重试带 challenge、请求头口径、solveChallenge 的重试与异常），signin-luna 19 → 21 条（challenge 透传），interop-broadcast 35 条（外部 stoken 整批读取）；全量 41 套全绿。

## 2.10.0

- **签到改为 JS 自实现，移除 Python / MihoyoBBSTools**：`apps/mysSignin.js`、`modules/mysSignin/*`、`model/mysSignin/*`、`components/signinLogger.js`、`defSet/MihoyoBBSTools_config.yaml` 与 `tool/MihoyoBBSTools/`（子模块 + 桥接脚本）全部移除；`.gitmodules` 摘掉该子模块条目，目录里只留一份退役说明。
- **判定门换成「用户有对应 CK 才签」**：不再有注册步骤与 `{qq}_n.yaml`，直接读框架用户库的 CK 与 `uids`，没有 CK 的跳过（不计失败）。命令收缩为 `#签到` / `#签到状态` / `#全部签到`，删掉 6 条围绕 profile 的注册类命令与 `#初始化签到环境`。
- **失败判定改看 retcode**：`0` 成功、`-5003` 已签、`10001`/`-100` 用 stoken 换票重试一次、`1034`/`10035` 记验证码失败；不再依赖「本次签到失败」这类文本标记。
- **社区签到默认开启、帖子任务默认关闭**：版块签到（`bbs.gids` 默认 `5,2`）默认执行；看帖 / 点赞 / 取消点赞 / 分享四个任务默认关，可在锅巴里单独打开。
- **云原神链路（新增）**：`stoken → exchange → webVerifyForGame → combo/granter/login/webLogin → si 组装 → wallet/wallet/get`，不需要手工抓包填 token；`-100 TOKEN_INVALID` 时自动重换一次。默认关闭（`signin.cloud.genshin`）；云绝区零与国际服未做（`nap_cn` 的 combo app_id / SDK 域未取证）。
- **退役子模块清理**：新增 `model/LegacyCleanup.js`（临时机制，2026-12-31 到期），启动时清理 `tool/MihoyoBBSTools/MihoyoBBSTools` 工作目录、`.git/config` 残留段与 `.git/modules` 对象；`git pull` 不会自动删子模块工作目录。
- **配置**：`signin:` 段键名整批更换（`games` / `bbs` / `cloud` / `reportGroups` / `captchaRetries`），老配置文件缺键时由 `mergeSigninConfig()` 补默认值；锅巴面板与 `config/config.yaml.example` 同步。
- 测试：新增 `signin-luna` / `signin-bbs` / `signin-cloud` / `signin-report` 四个套件，删除 `signin-runner-marks` / `signin-refresh-report`，改写 `review-a/b/c/d`、`mys-cookie`、`forward-msg`、`guoba-write`、`artis-rank` 里的旧签到断言；全量 **41 套全绿**。

## 2.9.0

- **扫码结果广播（生态互操作）**：`#扫码登录` 绑定完成后按生态既有约定广播一次登录结果——伪造一条 `message.private.friend`（`stoken=…`）用 `Bot.em` 发回去。这是 TRSS-Plugin `Apps/miHoYoLogin.js` 的 `makeMessage()` 一直在用的做法，xiaoyao 这类插件靠自己的「粘贴即绑定」规则接住，不需要任何跨插件 API（[components/broadcast.js](components/broadcast.js)）。**只发 stoken 串**：cookie 串没有插件按「cookie 绑定」接，却会被 genshin 的 accept、xiaoyao 的 `cloudToken` 与 Axiu 自己的监听器碰到，等于制造多处「绑定外放」；CK 由 Axiu 直接写共享库。
- **接住别人的登录**：新增 `apps/bindInterop.js`（priority 400）+ `model/mys/qrInterop.js`。`stoken=…` 串走「换票（dst=2 拿 ltoken、dst=4 拿 cookie_token）→ `bindCk` 建 CK → `seachUid` 查角色并保存 stoken」；cookie 串先归一化再绑（`*_v2` 优先——TRSS 的 v2 分支只有 `ltuid_v2=`，按老写法 `getLtuid` 取不到账号）。**全程静默**：绑定期间吞掉 `e.reply`，成功失败都不回执；只收私聊，群聊里的凭据串直接放行。
- **stoken 体系入口统一 `-10000`**：`apps/qrLogin.js`（`#扫码登录` / `#刷新ck`）从 500、`apps/account.js`（`#我的ck` / `#我的sk` / `#uid` / `#删除uid|ck|sk` / `#检查ck状态`）从 5 一起提到 **-10000**，压过 xhh(-666)、TRSS(10)、xiaoyao(50)、genshin(100~7000)。此前这四条 stoken 面的命令在装了 xhh 或 xiaoyao 的机器上**永远轮不到 Axiu**（`#扫码登录` / `#刷新ck` 被 xhh 与 xiaoyao 抢、`#我的stoken` / `#删除stoken` 被 xiaoyao 抢）。监听端刻意留在 400（xiaoyao 之后），保证广播仍先让 xiaoyao 绑。
- **删除命令的无序号口径按设计实现**：`#删除ck` / `#删除sk`（含 `#删除stoken`）不带序号时删「当前生效 UID 所属账号」（原神 → 星铁 → 绝区零取第一个有主 UID 的），此前代码一律回「请带上序号」，与文档设计不符；`#删除uid` 仍要求点名。删 sk 后命令**放行给下游插件**（`return false`），让 xiaoyao 等各自清理副本——否则 stoken 读取回退链会把对方那份读回来，出现「删了又复活」。
- **回环防护**：广播事件带 `axiuBroadcast` 标记。Axiu 自己发的广播在监听侧直接放行（`return false`），留给 xiaoyao / genshin 按各自规则去绑；别人的广播由 Axiu 接管（`return true`），避免同一份凭据被多个插件重复绑定、各回一条消息。
- **stoken 读取优先级**：`stokenStore.getUserStoken()` 改为「自有目录命中即返回，未命中才回退」，回退顺序 `xiaoyao` → `xhh` → `xhh-TL`，并新增 `getUserStokenWithSource()` 带出命中来源。外部来源**只读不写**——往别人的插件目录落凭据属于越权。
- **`#刷新ck` 不广播**：凭据已经写进共用 DB 与自有 stoken 目录，每次刷新都广播只会给别人的绑定流程添噪声。
- 测试：新增 `interop-broadcast`（29 条：广播事件形状、回环防护、静默、`*_v2` 凭据解析、stoken 优先级），全量 39 套全绿；变异已验证（去掉回环防护 → 3 红、自有不优先 → 2 红、不写广播标记 → 2 红）。

## 2.8.0

- **compat 层（Genshin 模型兼容）**：新增 `compat/`，按契约向生态承诺 genshin `model/` 的 API 形状。`NoteUser` / `MysUser` / `DailyCache` / `MysApi` **直接转发** Axiu 自有类（契约测试断言与自有类是同一个类）；`base` / `User` / `GachaLog` / `GsCfg` / `MysInfo` 为重写或门面，见 [`docs/compat.md`](docs/compat.md)。
- **按契约全覆盖、按本地样本定优先级**：目标是整个 TRSS-Yunzai 生态的 8 个模块 / 18 个方法；本地实测确认 ZZZ-Plugin（`NoteUser` / `User` / `MysApi`）与 TianRu-plugin（`NoteUser` / `GachaLog`）正在调用，历史版本的 xiaoyao / StarRail / xhh 等调用面按契约 P0/P1 一并保留。
- **渲染层降级（P2）**：`base.renderImg` / `base.screenData` 明确抛「不提供 genshin 的 HTML 模板」，避免第三方拿到 `undefined` 后静默出空图。
- **`GachaLog` 存储层复用**：继承自有 `gachaStore`（同路径 / 同 JSON 结构 / 同 authkey 键），`checkUrl()` 按 genshin 语义返回 **boolean**，补 `mergeGachaData`。
- **`MysInfo` 门面**：实现 `getUid` / `getSelfUid` / `init` / `get` / `checkUidBing`，以及 **`checkCode`**——miao 的 `models/MysApi.getData` 会把结果交给 `runtime.getMysInfo()` 的实例处理验证码（B 层转发后即本类），缺了它 miao 遇验证码会静默跳过。`checkCode` 覆盖 1034/10035 过码（委托 `mys.req.err`）、各类错误码提示、`character` 的 `data.list→avatars`、`ckUser.addQueryUid` 来源记录；`get()` 的返回值也统一过 `checkCode`（单条与批量）；**CK 失效只提示不删 CK**（Axiu 的 `MysApi` 内部已有 ckRefresh 自动换票）。与 genshin 的其余差异是取 UID 静默、无公共 CK 池。
- **`GsCfg` 配置自持**：读 `compat/defSet/<app>/<name>.yaml`（自带 `mys/set.yaml`）+ `plugins/genshin/config/<app>.<name>.yaml` 用户覆盖；角色名/别名走 miao，且保持**同步**返回（第三方按同步语义调用）；补 `getYaml` / `getFilePath` / `getGachaSet` / `cpCfg` 与 genshin 里 9 个已废弃方法（返回空值 + 告警，避免第三方 TypeError）。
- **P1 补齐**：`MysInfo.initCache` / `initPubCk` / `initUserCk`（后两者为空操作，说明见 docs/compat.md）、`MysInfo.tips`、`GachaLog.getUid()`。
- **P2 能力补齐**：`User` 账号维护（`resetCk` / `delCk` / `bingUid` / `delUid` / `toggleUid` / `showUid` / `myCk` / `checkCkStatus`，`showUid` 为文本版）、`GachaLog` 统计与更新（`getPool` / `analyse` / `getLogData` / `updateLog` / `setFetchFullLog` / `isFetchFullLog` / 静态 `getIcon`）、`MysInfo` 公共 CK（`initPubCk` / `initUserCk` / `getBingCkUid`）。渲染层（`renderImg` / `screenData`）与旧数据迁移（`loadOldData*` / `userAdmin` / `bindNoteUser`）仍不做：前者要搬 genshin 的 HTML/CSS 模板，后者已废弃。
- **设备标识对齐**：`MysApi.getUrl` 不再统一把 `deviceId` 转大写（改由 apiTool 内部按需处理），恢复 genshin 语义——否则 ZZZ / 星铁子类直接使用 `data.deviceId` 拼请求时会拿到不同的设备标识。
- 测试：新增 `compat-contract`（101 条，含 `checkCode` 的过码/错误码/来源记录与 `get()` 集成、P2 的账号维护与抽卡统计）并给 `mysapi-contract` 补设备标识断言，全量 38 套全绿；变异口径已验证（`checkUrl` 不转布尔 / 转发改子类 / `getRole` 改 async / `deviceId` 转大写 / 跳过过码 / CK 失效删 CK 都会转红）。
- 待办：B 层（私有 Genshin-Plugin）的 `model/*.js` 转发、删 `apps/`、版本门禁尚未落地 —— 已于 2.11.0 落地。

## 2.7.0

- **模型层自持**：新增 `model/db/`（`Users` / `MysUsers` / `UserGames`，与 genshin 共用同一份框架库、列逐字段一致）与 `model/mys/` 用户模型（`NoteUser` / `MysUser` / `DailyCache` / `MysUtil` / 实例缓存）。建连与建表推迟到首次查询（`ready()`），模块 import 阶段不产生 IO。
- **CK 绑定自持**：扫码登录与 `#刷新ck` 改走 `model/mys/ckBind.js`（`setCkData` → `reqMysUid` 补全角色 → `addMysUser` → 查询池），不再调用 genshin 的 `user.js bing()`。归属校验保留：账号已归属其他 QQ 时拒绝挂载，并提示需原绑定者发送 `#删除ck`。
- **查询鉴权自持**：`model/mys/userAuth.js` 承接原 `MysInfo.getUid` / `checkUidBing`（事件 UID / 消息内 UID / 群名片 UID / @目标用户 四条路径 + 自动登记）；原神终局与星铁挑战不再 import genshin 的 `mysInfo.js`。取 UID 全程静默，回执只由调用方给——修掉「一条命令两条请绑定」。
- **API 客户端自持**：`mysApi` 构造改为 `(uid, cookie, { game, device, log })`（与 genshin 契约同形）、`getHeaders(query, body)` 两参签名、补 `generateSeed`；`apiTool` 并入 genshin 的 gs / sr / zzz 全量端点，另加过码平台与设备注册端点。CK 刷新（10001 + login）统一收在 `model/mys/ckRefresh.js`：stoken → v2 换票（dst=2/4）→ 写账号级 ck → 重试，按 ltuid 互斥；原神与星铁共用，星铁不再自带一份实现。
- **抽卡存储自持**：`model/mys/gachaStore.js` 承接 `dealUrl` / `checkUrl` / 拉取 / `readJson` / `writeJson`，路径（`data/gachaJson`、`data/srJson`）、JSON 格式（制表符缩进）与 authkey 缓存键（`Yz:genshin:gachaLog:url:`）与 genshin 一致，两插件可互相读写；三个原神抽卡命令不再依赖 genshin 的 `GachaLog`。`#更新抽卡记录` 的回执改为「正在更新… / 更新完成：角色 +N、武器 +M」，不再附带 genshin 命令的使用提示。
- 测试：新增 `user-model`、`user-auth`、`mysapi-contract`、`gacha-store` 四个套件，全量 28 套全绿；`mys-cookie` 的静态调用点约束改为指向 `ckRefresh`。
- 已知：`model/stokenStore.js` 仍读取 genshin 的 `data/MysCookie/<qq>.yaml` 作为 stoken 回退（文件路径兼容，不是代码依赖）。

## 2.6.7

- 危战页按米游社原版校正五处版式（原值多是按截图反测的，这次拿到了官方 `.best-record` / `Plus` / 分割线 / 模式行的 class 依据）：
  - **最佳纪录条**改用官方规格：条 **690×60**（原 62）、左右内边距 **32**（原 30）、条与首卡间距 **32**（原 36）、勋章 **72×72 + 右距 10**（原 73 / 14）；右侧时间**按难度变色**——绝境（难度 6）用 `#ffcc33`，其余难度为白色 90%，此前一律是 `#f5d492`。
  - **收尾分割线**下间距 **74 → 40**，并且按官方条件只在「**单人模式 + 有赋光之人区块**」时渲染：多人页原本线下面挂着一大段空白，而官方多人页根本没有这条线。
  - **第二段赋光（「辉光」）的间距**：官方给它 `tw-mt-4`（32px），但 `hard.css` 的 `.plus-block { margin: 0 auto }` 用同优先级的简写把 `margin-top` 一起抹成 0，两段标题粘在一起。改为只写左右 `auto`。
  - **赋光标题字号 28 → 26**：官方那条 26px 规则挂在 `html[mi18n-lang=zh-cn]` 上，而该属性是官方 JS 运行时写上去的，静态出图命中不了——所以只能在自有 CSS 里明写 26px（不是删掉覆盖：删掉会退回 `tw-text-[10px]` 的 20px）。
  - **模式行的两侧装饰**换回官方那两张图：官方是「图 + 文字 + 图」，图不是独立文件而是 bundle 里的**内联 base64**（module `2513` / `2515`），已解出为 `images/mode-orn-left.png` / `mode-orn-right.png`（266×16，显示 264×16）；文字随之改为官方的 24px、行高 36、白 65%、左右内边距 32（原来是自己画的 52px 渐变细线 + 22px 文字）。
- 剧诗补上官方「**已强化**」角标：接口 `buffs[].is_enhanced` / `choice_cards[].is_enhanced` 为真时在图标下显示（官方还要求 `schedule_id > 3`，取不到档期号时按有完整数据处理）。官方样式早就在 `role-official.css` 里，此前只缺节点与字段。
- 联动/特殊角色底图：`10000062` 埃洛伊、`10000117` / `10000118` 奇偶在官方一律按稀有度 **105** 取 `roleStarBg105`，此前按 miao 的 star 显示成 5★ 金底 / 4★ 银底（该素材一直在仓库里但没有任何引用）。
- 深渊「出战次数」榜的头像兜底补上：模板取的是 `item.starBg || r.starBg` 与 `r.face || item.icon`，而数据层只给了 `star`，两个兜底一直落空——miao 尚未收录新角色时会渲染成「空头像 + 5★ 金底」。现在补 `icon`（接口 `avatar_icon`）与按接口 `rarity` 取值的 `starBg`（已收录时留空、交给 `avatars` 的底图，避免把 105 档顶成 5★），并把 `reveal_rank` 的角色 ID 一并纳入头像收集。正常数据下表现不变。
- 页头长群名片不再压标题：左栏原来 `flex: 1` 会被压缩，而标题是 `white-space: nowrap`，名片一长（剧诗 10 字、深渊/危战 15 字）标题就溢出到右栏、与昵称叠在一起。现在左栏 `flex: 0 0 auto` 按标题占位、右栏吃掉剩余宽度，昵称单行 + 省略号，两栏留 16px 间隔、统计周期不折行。20 字名片下剧诗昵称显示约 7 字（+`…`）、深渊/危战约 14 字。
- 新增 `test/challenge-gs-layout.test.mjs`（59 条），守住上述版式与「已强化」「105 档」「模式行装饰」「深渊兜底」「页头截断」的口径。

## 2.6.6

- 日期口径统一按 **UTC+8**（新增 `components/cst.js`）：此前期数、期号键、时间展示都用本地时区，在非东八区主机上会差一期/一天——例如 `new Date('2024-06-16T04:00:00')` 是不带时区的字符串，UTC 主机上会解析成前一天 20:00，深渊「每月一期」的边界因此判错。
  - 期数：`getPeriodNumber` / `getScheduleId` 改用东八区的年月日（原神深渊、剧诗、危战与星铁各玩法）
  - 星铁的期数时间改用 `Date.UTC(y, m-1, d, hour-8)` 构造（`new Date(y,m,d,h,mi)` 是本地时区）
  - 展示：`fmtDatetime` / `fmtDay` / `fmtMonth` 与 `#深渊` 的「统计周期/查询时间」按东八区
- 签到日志改为按**东八区日期**分文件：原来用 `new Date().toISOString()` 取 UTC 日期，东八区 05:00 的签到会写进前一天的 `signin-YYYY-MM-DD.log`，行内时间戳也是 UTC。现在文件名与时间戳都按 UTC+8。

## 2.6.5

- 修复星铁「垫 N」在接口没返回垫抽行时算错：`currentPity` 固定从数组末尾（最旧端）往前数，而记录规范是「新在前」，算出来的是「最早那个五星之前的抽数」。现在按记录方向数——新在前从下标 0 数，只有旧版本遗留的「旧在前」文件才从末尾数。
- 修复排行榜「名次与展示值不一致」：名次键取本期最优成绩，但 `extra`（排行各列的数据源）每次都被最新一次观测覆盖，于是可能出现「名次还是 12-3、行里却显示 11-3」。现在旧成绩更优时 `extra` 也保留旧值，只把累计类字段（战斗次数 / 借出）按最新刷新——与 `scores` 里展示字段的处理口径一致。原神深渊/剧诗/危战与星铁四种挑战都改了。
- 修复锅巴保存 MihoyoBBSTools 模板的三处问题：①模板缺 `games.cn.genshin` / `web_activity` 等节时直接抛 `TypeError`（回执「保存失败：Cannot set properties of undefined」），现改为按点分路径逐层建对象；②表单没提交的键用硬编码默认值覆盖（违反「配置写入口径」第 4 条，例如手开的 `mihoyobbs.like` 会被抹成 false），现改为「表单值 → 文件当前值 → 参考默认值」；③该文件用 `fs.writeFileSync` 直接写，现改为 `writeConfigAtomic()` 原子替换。

## 2.6.4

- 修复自动入群审核的监听器泄漏：框架对带 `accept()` 的插件是**每个加群申请都 `new` 一次实例**，而构造函数里每次都读 YAML + `chokidar.watch`（且从不 `close()`）。现在配置与监听器移到模块级、状态挂在 `globalThis`（热重载也能复用），反复实例化不再新建监听器。
- 修复 `#注册本群签到` / `#注册所有群签到` 的三处问题：①没有绑定 stoken 的成员不再空等 `randomDelay(1~3s)`、也不再被计为「注册失败」（千人群会白等半小时），改为计入「未绑定 stoken（已跳过）」；②「所有群」模式按 QQ 跨群去重，同一个人不再在每个群重复换票；③去掉永远走不到的 `noChange` 分支。
- 修复定时自动签到可能整天不执行：原先定时任务与所有用户命令共用一把全局布尔锁，锁被占（例如有人正在跑全群注册）就只打一条 warn 直接返回。现在**批量锁与单用户锁分开**：批量任务（定时签到 / 全部签到 / 全群注册 / 定时刷新）共用批量锁并互相排队，单用户命令按 QQ 各持一把锁互不影响；定时任务拿不到锁时**排队等待（最多 10 分钟）**，仍拿不到才跳过。

## 2.6.3

- 修复 `#开启/关闭…排行` 在私聊也能执行：没有群号时会把配置写进 `Axiu:…:rank:undefined:cfg` 并回复「已开启本群…」。现在私聊直接提示「此命令仅在群聊中可用」。
- 修复 `#签到状态` 恒显示三个游戏都开启：原判断是「文件里出现 `genshin:` 且有任意 `checkin: true`」，而各游戏键在 `cn` / `os` 下必然存在、`mihoyobbs` 段又自带 `checkin: true`。改为解析 YAML 后按 `games.cn|os.<game>.checkin`（国际服还要看 `games.os.enable` 总开关）判定。
- 修复锅巴「云游戏签到」缺字段导致保存即丢配置：面板没有 `cloud_games.os.genshin.enable` 这个开关，表单不提交它，保存时 `?? false` 就把用户手开的**国际服云原神**静默关掉。已补 schema 字段。
- 修复 `#刷新ck` 替换 `e.reply` 后不还原：中途任何异常都会让框架的错误回复被收集器吞掉，用户收不到任何反馈。改为 `try/finally` 还原。
- 修复扫码登录的两个并发/异常问题：①「防重复」由「读 Redis → 请求二维码 → 写 Redis」改为**先 `SET NX EX` 占位再请求**，连发两次不再都能通过；②轮询中途抛异常（如接口返回非 JSON 的 200）也会在 `finally` 释放占位，不再把用户锁 5 分钟。
- 手动过码服务（GT-Manual）的 `listen` 补上 `error` 监听：端口被占用时只记一条错误日志，不再变成未捕获异常。
- `passportApi` 的响应解析加容错：非 JSON 的 200 响应按失败返回并记日志，不再抛出中断调用方。

## 2.6.2

- 修复手动过码服务（GT-Manual）的入参守卫（CodeQL `js/reflected-xss` #1/#2 的实际成因）：`tmp` / `isRegister` / `result` 三份内存表改用 `Object.create(null)`，四个路由增加 `key` 白名单（6 位字母）。此前用普通对象时，`constructor` / `__proto__` 等原型链名字会被判为「key 存在」而绕过检查——`GET /GTest/register/constructor` 会让 `res.send` 收到 `Object` 构造函数并抛错，`POST /GTest/validate/__proto__` 带 `{"<目标key>": {...}}` 还能改掉 `result` 的原型，使任意 key 读到伪造的 validate 结果。
- 文档：补充 GT-Manual 的入参守卫与「对外暴露前先加访问控制」说明；补充子模块 `MihoyoBBSTools` 配置目录含 cookie/stoken 明文、不可在子模块内提交的警告。
- 移除 2.6.1 新增的 `dependencies`（`lodash` / `md5` / `node-fetch` / `yaml`）：这些包由宿主框架提供（`app/package.json` 以 `link:lib/modules/...` 链接，`node-fetch` 是指向 `global.fetch` 的 shim）。插件自行声明后，包管理器会在 `plugins/Axiu-Plugin/node_modules` 装一份真包，**就近命中并旁路框架 shim**——插件内所有请求改用真 `node-fetch` v3 而非 undici，且以 `globalThis.fetch` 打桩的套件会失效。升级后如仍残留 `plugins/Axiu-Plugin/node_modules`，请手动删除。

## 2.6.1
