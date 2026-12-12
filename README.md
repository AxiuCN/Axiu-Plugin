# Axiu-Plugin / 阿修插件

TRSS-Yunzai v3 Stoken 体系综合功能插件，提供扫码登录、米游社签到、米游社过码、抽卡记录、终局挑战、自动入群审核、代发言等功能。

[![CI](https://github.com/AxiuCN/Axiu-Plugin/actions/workflows/ci.yml/badge.svg)](https://github.com/AxiuCN/Axiu-Plugin/actions/workflows/ci.yml)

> MCSM 面板管理已迁移至独立插件 [MCSM-Plugin](https://github.com/AxiuCN/MCSM-Plugin)。

## 安装

依赖由 TRSS-Yunzai v3 提供。目录必须为 `plugins/Axiu-Plugin`，请保留大小写。3.0 发布前请使用已包含 `compat/` 的配套候选版本。

- **保留原版 genshin**。扫码、账号、签到和三款国服游戏的 UID 仍可用。原版继续负责自己的命令与查询逻辑，部分功能差异见下文。
- **切换到转发版**。将 AxiuCN/Genshin-Plugin 的 `main` 安装到 `plugins/genshin`，由 Axiu 接管命令。原抽卡模拟、充值记录及公告命令会移除。请先确认依赖这些命令的插件是否可用。

升级前停机备份两个插件目录、数据库、用户配置与凭据。使用 `#切换genshin` 会备份原目录并复制 `config/`。手动安装时请自行迁回配置。回滚时停机并同时恢复备份版本、用户数据和配置，重启后用 `#uid` 核对三个游戏的默认角色。

在 Yunzai 根目录执行：

> Github
```bash
git clone --depth=1 https://github.com/AxiuCN/Axiu-Plugin.git ./plugins/Axiu-Plugin/
git -C ./plugins/Axiu-Plugin submodule update --init -- tool/test_nine/test_nine
pnpm install --filter=Axiu-Plugin
```

> Gitee
```bash
git clone --depth=1 https://gitee.com/AxiuCN/Axiu-Plugin.git ./plugins/Axiu-Plugin/
git -C ./plugins/Axiu-Plugin submodule update --init -- tool/test_nine/test_nine
pnpm install --filter=Axiu-Plugin
```

> Gitcode
```bash
git clone --depth=1 https://gitcode.com/AxiuCN/Axiu-Plugin.git ./plugins/Axiu-Plugin/
git -C ./plugins/Axiu-Plugin submodule update --init -- tool/test_nine/test_nine
pnpm install --filter=Axiu-Plugin
```

### Genshin-Plugin 版本说明

本插件与 [AxiuCN/Genshin-Plugin](https://github.com/AxiuCN/Genshin-Plugin)（`main` 分支）配套：它只是模型转发门面，命令全部由 Axiu-Plugin 提供。

**装通用版也能跑**，但下面这些能力不会生效：原生链路加固、Cookie 失效自动刷新、原生命令归属统一、Atlas-Plugin 的角色别名扩展（装了才有）。

启动时若检测到当前 Genshin-Plugin 不是阿修特化版，bot 会私聊主人提示一次（该提示每次启动都会发，可关闭）：

| 命令 | 作用 |
|---|---|
| `#切换genshin` | 把 `plugins/genshin` 备份到 `plugins/genshin.bak/genshin`，再拉取 AxiuCN 版（需重启生效） |
| `#关闭genshin切换提示` | 之后启动不再提示（想恢复检测：删 `data/genshin/verified.json`） |

> 社区里有对 Genshin 做过很强改造的版本。切换会整目录备份，但生效的是我们的 `main`，你原来的特性不会自动带过来——切换前请自行确认。

## 功能

### 扫码登录

登录和云游戏扫码只在本人私聊中发码。每个 QQ 都需独立扫码授权。同一米游社账号可被多个 QQ 绑定，共享最新 CK，解绑仅解除当前 QQ 的关联，最后一人解绑才删除账号记录。移植自 xiaoyao-cvs-plugin。

- `#扫码登录` — 生成 QR 码，米游社扫码后自动绑定 stoken 并查找游戏角色，同时自动绑定 CK 到 cookie 池（无需手动 `#刷新ck`）
- `#刷新ck` — 遍历已绑定的 stoken，用米游社换票接口换取新的 `ltoken_v2` / `cookie_token_v2` 并绑定到 cookie 系统
- `#云游戏扫码登陆` — 米哈游云游戏授权（当前只启用云原神）：扫一次码保存网页会话，`combo_token` 由会话现换，不需要抓包
- 换 ck 走换票接口（官方老接口已废弃）：只有 `v2_` 开头的 stoken 能换，老格式会提示重新 `#扫码登录`
- 登录结果会**广播**一次（伪造一条私聊消息，生态通用做法），xiaoyao-cvs-plugin 会接住并把自己那份 sk 写好，不用重复扫码；广播只带 stoken，CK 由本插件直接写共享库
- 反过来，别的插件扫码后 Axiu 也会**静默接住**；你也可以直接把 `stoken=…` 或 cookie 串私聊发给机器人（整串发送，无需命令）
- stoken 读取顺序：Axiu 自己的目录优先，找不到才读 xiaoyao / xhh 的目录（只读，不写别人的目录）
- 可在锅巴后台开关

### 账号管理

sk（stoken）/ ck（cookie）/ uid 三层凭据的查看与解绑。

| 命令 | 说明 |
|------|------|
| `#我的ck` / `#我的cookie` | 私聊查看已绑定 CK（合并为一条消息，含账号与角色） |
| `#我的sk` / `#我的stoken` | 私聊查看已绑定 stoken（按米游社账号聚合） |
| `#uid` | 查看账号与 UID 列表（标 CK / SK / 仅绑定uid 来源；每个游戏分区各自从 1 编号） |
| `#uidN` | 切换到**原神分区**第 N 个 UID |
| `#绑定uid 123456789` | 只登记 UID（不含登录状态；查自己的数据仍需「#扫码登录」） |
| `#删除uidN` / `#解绑uidN` | 删除该分区第 N 个手动绑定的 UID（也接受 `#删除uid 1` 这种带空格的写法） |
| `#删除ckN` | 删除该分区第 N 项所属账号的 CK（保留 sk） |
| `#删除skN` / `#删除stokenN` | 删除该分区第 N 项所属账号的 sk（连带其 CK） |

上述命令都认游戏前缀，与 genshin 原版一致：不带前缀 = 原神，`*` = 星铁，`%` = 绝区零。
例如 `*uid` 看列表、`*uid2` 切到星铁第 2 个 UID、`*删除ck1` 删星铁第 1 项所属账号的 CK。

> `#删除ck` / `#删除sk` 不带序号时删「当前生效 UID 所属账号」（原神 → 星铁 → 绝区零，取第一个有主 UID 的）；`#删除uid` 必须带序号。
| `#检查ck状态` | 检查每个 CK 的可用状态 |

- 「我的」命令仅限私聊，输出含凭据原文，请勿截图或转发
- 删除类命令必须带序号；删除后重发 `#uid` 列表图
- 缺少凭据时统一提示 `#扫码登录`

### 体力查询

| 命令 | 说明 |
|------|------|
| `#体力` / `#树脂` | 原神实时便笺（树脂、委托、周本、洞天宝钱、质变仪、派遣） |
| `#星铁体力` | 星铁实时便笺（开拓力、实训、模拟宇宙、历战余响、派遣） |

- 数据来自米游社 `dailyNote` 接口，CK 过期由自动刷新处理
- 未绑定可用账号时提示 `#扫码登录`

### 数据总览

六条命令返回同一张图（数据总览 + 七圣召唤 + 地图探索）。

| 命令 | 说明 |
|------|------|
| `#探索` / `#探险` / `#探索度` | 地图探索、地区声望与供奉等级 |
| `#宝箱` | 各品质宝箱与获取率 |
| `#成就` | 成就进度 |
| `#尘歌壶` / `#家园` | 家园等级、仙力、洞天与摆设 |
| `#声望` | 各地区声望（含在总览图里） |

- 数据来自米游社 `index` + `basicInfo`，一次请求出一张图
- 成就/宝箱/神瞳/传送点/秘境/角色数的**上限**在 `resources/role-index/limits.yaml`，需随版本手工维护；已获得超过上限时只显示已获得数并标注「上限待更新」，不会出现 1850/1844 这种误导

### 札记查询

| 命令 | 说明 |
|------|------|
| `#原石` / `#原石11` / `#原石十一月` | 原神月度札记：本月原石、上月同期、摩拉、今日所得、收入来源占比 |
| `#星琼` / `#星琼11` | 星铁开拓月历（同结构） |
| `#原石统计` / `#星琼统计` | 最近 12 个月汇总（总额、总抽数、最多月份、月份柱状、来源占比） |
| `#去年原石统计` / `#2025年星琼统计` | 指定年份汇总 |
| `#原石任务` / `#星琼任务` | 仅 master：遍历所有绑定账号，补齐最近三个月的快照 |

- 月度查询仅支持最近三个月，跨年也能取到上年月份
- 统计读本地快照：`data/NoteData/<uid>.json`（原神）、`data/SR_NoteData/<uid>.json`（星铁），**与 genshin 同路径同结构**，可直接继承既有历史
- 每次月度查询会落盘当月，并补齐最近三个月里缺失的月份；没查过的月份不会凭空出现
- 从没发过月度查询的账号，可由主人执行一次 `#原石任务` 批量补录（全量遍历，注意耗时）
- 数据来自米游社 `ys_ledger` / `srledger`

### 米游社签到

JS 自实现（2.10.0 起不再依赖 Python / MihoyoBBSTools），判定门是**你在该游戏有没有 CK**：
有就签该游戏下的全部 UID，没有就跳过。

| 命令 | 说明 |
|------|------|
| `#签到` | 签自己（兼容旧命令 `#开始签到` / `#手动签到` / `#测试签到`） |
| `#签到状态` | 查看各游戏 CK/UID 覆盖、社区与云游戏开关、定时 |
| `#全部签到` | 扫库全量签（仅 master） |

- 每天 5:00 自动签到（cron 可配，可加 `randomDelayMin` 随机延迟）。报告分三层：群发「本群成员统计 + 云游戏提示 + 需重新扫码的人（末尾 @ 本人）」；master 私聊发「全局汇总 + 日志指引」；逐条 retcode 明细只写日志。云游戏只在已扫码授权的账号上参与，未授权不算失败
- **社区签到默认开启**（米游社讨论区版块签到）；看帖 / 点赞 / 取消点赞 / 分享任务默认关闭，可在锅巴里单独打开
- **云游戏签到**（当前只支持云原神）可选（默认关闭）：需先发 `#云游戏扫码登陆` 授权一次——`combo_token` 要由网页登录会话换出，stoken / cookie_token 换不出来；一次授权两个游戏共用
- CK 失效时自动用 stoken 换票重试一次；换不到只记失败，不会删你的 CK 或 stoken
- 不再需要 `#注册自动签到` / `#刷新自动签到` / `#删除签到` 这类命令，也没有 `{qq}_n.yaml` 配置文件

**手动配置**：`config/config.yaml` → `signin:` 段（schedule、games、bbs、cloud、notifyGroup、reportGroups、randomDelayMin）；
旧版 `config/MihoyoBBSTools_config.yaml` 已废弃，升级时自动删除（不做备份）。
### 米游社验证码过码

自动处理米游社 API 返回的 Geetest 验证码（retcode 1034/10035），支持三种过码平台 + 手动打码回退。

- 平台：test_nine / ttocr.com / 2captcha.com
- 手动打码：内置 GT-Manual Express 服务，通过浏览器完成验证
- 配置：编辑 `config/config.yaml` 的 `api:` 段

### 抽卡记录

整合 Mihoyo 官方 API 和提瓦特小助手两种抽卡记录获取方式，统一保存到本地抽卡记录（路径与 JSON 结构对齐 genshin 的 GachaLog，两插件可互相读写）。小助手功能移植自天如插件（TianRu-plugin）。

| 命令 | 说明 |
|------|------|
| `#更新抽卡记录` | 通过 Mihoyo 官方 API 增量更新原神抽卡记录（可获取近 12 个月数据） |
| `#更新小助手抽卡记录 [链接]` | 从提瓦特小助手（lelaer.com）导入全历史 UIGF 记录 |
| `#获取抽卡链接` | 生成米游社抽卡链接供手动使用（仅私聊） |
| `*更新星铁抽卡记录` | 走官方抽卡小程序接口同步（badge login + `rpg_gacha_record`）：cookie 换 `e_hkrpg_token` → 拉 6 个池的五星列表 / 垫抽 / 池统计，镜像进本地 `srJson`（结构对齐 genshin，gcLog 系查询可直接读）（星铁**没有**可用的外部 authkey，不走全量拉取） |
| `*获取星铁抽卡链接` | 提示星铁不支持外部抽卡链接，改用 `*更新星铁抽卡记录` 或手动粘贴游戏内链接导入 |
| `#导入记录` / `*导入记录` | 两步导入 UIGF / SRGF 记录：先回执，再发送 Json 文件或直链；与本地记录按 id 合并，不覆盖本地已有记录 |
| `#导出记录` / `*导出记录` | 导出全部记录为 UIGF v4.0 文件（`#导出记录 v2` 为 UIGF 2.3 / SRGF 1.0），发送后即删除 |
| `#记录帮助` | 抽卡记录的获取、导入导出与查看命令说明图（原神 / 星铁同一张） |
| `#全部记录` / `*全部记录` | 按卡池汇总全部记录：左栏角色池、右栏武器/常驻/集录（星铁为光锥/联动/常驻/新手）；每池含抽数、五星统计（含小保底不歪）、五星历史与五星序列 |

- 更新类命令各有独立的 5 分钟 CD（导入导出不受限）
- 导入 / 导出默认建议私聊；群聊需带「强制」（`#强制导入记录` / `*强制导出记录`），避免记录刷屏
- 导入按**文件内容**判定原神 / 星铁，命令前缀只影响提示文案；不在支持范围的卡池会计数提示后跳过
- 已绑定 stoken 的用户无需提供链接，自动获取 authkey（**仅原神**：`#更新抽卡记录` / `#获取抽卡链接`；星铁走上面的 badge login）
- 星铁的账号 cookie 必须与目标 UID 配套：先按 UID 查 stoken（精确 UID 或同一米游社账号的条目），再按该 UID 归属的账号取 CK；都没有时提示「未获取到星铁 UID xxx 的账号 cookie」，此时用 `#扫码登录` 绑定该账号（不会退而使用原神账号的凭据）
- 可在命令末尾附带目标星铁 UID 指定账号，如 `*更新星铁抽卡记录 200000002`；不写则使用当前账号的星铁 UID
- 单池记录与统计（`#角色记录` / `#武器记录` / `*光锥记录` / `#抽卡统计` 等）由 **miao-plugin** 提供，需在 `#喵喵设置` 里开启「抽卡分析 / 抽卡统计」；本插件只管 `#全部记录`（合并视图，miao 没有）与导入导出
- 小助手数据与 Mihoyo 官方数据共用同一本地存储，自动去重

### 兑换码

前瞻直播兑换码查询与使用，移植自 genshin 的改进版本（act_id 自动发现、过期时间以官方文案为准）。

| 命令 | 说明 |
|------|------|
| `#兑换码` / `#前瞻兑换码` | 查当期原神直播兑换码 |
| `*兑换码` / `#星铁兑换码` | 星铁 |
| `#崩三兑换码` / `#绝区零兑换码` | 崩坏3 / 绝区零 |
| `#兑换码使用 <cdk>` / `#cdk-u <cdk>` | 兑换，**仅国际服 UID**（国服请在游戏内兑换） |

- 过期时间优先取官方文案（如「兑换码将于9月15日12:00过期」），取不到才按直播结束日 + 各游戏兜底天数推算
- 兑换码只需要查询、不需要登录；兑换需要本人已绑定 CK（`#扫码登录`）

### 终局挑战

**原神终局挑战** — 完整自实现深境螺旋、幻想真境剧诗、幽境危战查询。一次 API 调用完成数据采集 + HTML 渲染 + 排行上报，不与 miao-plugin 重复调 API。深境螺旋与剧诗出图的版式以米游社「战绩」页为基底（挑战回顾 / 演出回顾、楼层卡与幕卡、官方素材），危战仍为旧版版式。

| 命令 | 权限 | 说明 |
|------|------|------|
| `#深渊` / `#深境螺旋` | all | 深境螺旋查询（楼层星数、各间用时） |
| `#剧诗` / `#幻想真境剧诗` | all | 幻想真境剧诗查询（勋章、辉彩祝福、神秘收获） |
| `#幽境` / `#幽境危战` | all | 幽境危战查询（难度、用时、怪物信息） |
| `#幽境单人` / `#幽境多人` | all | 指定单人/多人模式 |
| `#深渊排名` / `#深境排行` | all | 排行：层数→星数→战斗次数 |
| `#剧诗排名` / `#幻想排行` | all | 排行：模式→幕数→星章→用时→借出 |
| `#幽境排名` / `#危战排行` | all | 排行：难度→用时，徽章仅展示不参与排序 |
| `#深渊排名 星数` | all | 指定维度排行（`层数`/`星数`/`战斗次数`/`模式`/`星章`/`用时`/`借出`/`难度`） |
| `#重置深渊排名` | master | 重置本群该类型排行数据 |
| `#开启深渊排行` / `#关闭深渊排行` | master | 开关本群排行功能 |

- 支持 `上期` / `本期`（默认本期）修饰符
- 查询命令在群聊中自动上报数据到 Redis ZSET 排行，90 天自动过期
- 排行多维度加权复合排序，幽境危战徽章（含虹彩徽章）在排行页展示但不参与排序
- `#原神` 前缀可选；查询使用 `#喵喵深渊` 等前缀时仍由 miao-plugin 处理

**星铁终局挑战** — 查询星穹铁道终局挑战数据（末日幻影、虚构叙事、忘却之庭、异相仲裁），移植自 StarRail-plugin。

| 命令 | 说明 |
|------|------|
| `*末日` / `*末日幻影` | 末日幻影数据 |
| `*虚构` / `*虚构叙事` | 虚构叙事数据 |
| `*忘却` / `*混沌回忆` | 忘却之庭数据 |
| `*仲裁` / `*异相仲裁` | 异相仲裁数据 |
| `*深渊` | 全部三种深渊（末日+虚构+忘却） |
| `*最新深渊` / `*当期深渊` | 当前最新一期 |

- 支持 `上期` / `本期`（默认：本期）、`简易`（跳过详细API）修饰符
- 仲裁额外支持 `往期`（显示三期历史）
- `*星铁` 前缀可选
- 查询遇到验证码时自动调用本插件过码平台
- 接口返回 10001（CK 过期）时自动用已绑定的 stoken 刷新 cookie 并重试，原神与星铁共用 `model/mys/ckRefresh.js`

**终局挑战排行** — 在群聊中查询挑战数据时自动上报成绩，支持群内排名。

| 命令 | 权限 | 说明 |
|------|------|------|
| `#深渊排名` / `#深境排行` | all | 按 层数→星数 排名（战斗次数只展示），同层同星并列、先查到的在前；每行显示层数、星数、战斗次数 |
| `#剧诗排名` / `#幻想排行` | all | 按 模式→幕数→星章→用时 排名（借出只展示），全同则并列；每行显示模式、幕数、星章、用时、借出 |
| `#幽境排名` / `#危战排行` | all | 按 难度→用时 排名，全同则并列；每行显示难度、用时、徽章 |
| `*忘却排名` / `*混沌排行` | all | 按 层数→星数→轮数 排名（战斗只展示），全同则并列；每行显示层数、星数、轮数 |
| `*末日排名` / `*末日幻影排名` | all | 按 难度→总分 排名，全同则并列；每行显示难度、分数、星数、轮数 |
| `*虚构排名` / `*虚构叙事排名` | all | 按 层数→星数→分数→轮数 排名，全同则并列；每行显示层数、星数、分数、轮数 |
| `*仲裁排名` / `*异相仲裁排名` | all | 按 绝境→王棋→骑士→轮数 排名，全同则并列；每行显示模式、王棋、骑士、轮数 |
| `*末日排名 王棋星数` | all | 指定维度排行（支持全称：`总星数`/`总分`/`使用轮数`/`战斗次数`/`最深抵达`/`王棋星数`/`骑士星数`/`绝境模式`） |
| `#重置深渊排名` / `#重置剧诗排名` / `#重置幽境排名` | master | 重置本群该类型排行数据 |
| `*重置忘却排名` | master | 重置本群该类型排行数据 |
| `#开启深渊排行` / `#关闭深渊排行` | master | 开关本群原神排行功能 |
| `*开启挑战排名` / `*关闭挑战排名` | master | 开关本群星铁排行功能 |

- 仅群聊可用，基于米游社 API 赛季 ID 自动分段，新旧数据互不干扰
- 名次按各玩法的**名次键**排序（轮数/用时这类「越小越好」的维度自动取反），**战斗次数/借出只展示、不参与名次**；名次键相同的玩家**并列同名次**（密集式 1,1,2），并列组内按**首查时间**（该期第一次查到成绩的时刻）先后，首查不在榜上显示
- 排行页显示赛季名称（从 Atlas-Plugin 图鉴获取）、期数、赛季时间
- 数据 90 天自动过期，避免 Redis 堆积
- `gsAbyssRank.enabled` / `srChallengeRank.enabled` 关闭后不再上报（不再静默采数）：即使查询正常、群排行开关仍开，也不写 ZSET 与 UID 元信息；重新打开后在群里查询一次即可恢复采集

### 圣遗物 / 遗器总榜

把 [miao-plugin](https://github.com/yoimiya-kokomi/miao-plugin) 的群排行（圣遗物/遗器**评分**）摊平成一张榜：不指定角色，一行 = `(uid, 角色, 分数)`，同角色多 uid、同 uid 多角色都会各占一行，按分数降序取前 N（N 取 miao 的「排行人数」）。卡片沿用 miao 的排行卡样式（行首 QQ 头像、命座+角色名+UID、天赋格、武器、圣遗物套装+评分徽章、右侧期望伤害），说明块文字改成总榜口径。

| 命令 | 说明 |
|------|------|
| `#圣遗物总榜` / `#遗器总榜` | 本群总榜 |
| `*遗器总榜` | 星铁本群总榜 |
| `#全局圣遗物总榜` / `#全局遗器总榜` | 全局总榜（跨群，同一 uid 的同一角色只占一行、保留最高分） |
| `*全局遗器总榜` | 星铁全局总榜 |

- 数据来源：miao-plugin 的群排行 ZSET（只读评分榜 `mark`，伤害榜没有统一标准不参与；卡片右侧的期望伤害只展示、不参与排序）；本插件不写 miao 的键
- 本群总榜仅群聊，全局总榜私聊也能用；本群已关闭群排名时（`#关闭排名`）直接提示不出图，全局榜不受影响
- 数据依赖群内用 `#面板` / `*面板` 查看过角色面板；miao-plugin 未安装时提示「该功能需要 miao-plugin」
- 可在锅巴后台开启「排行榜定时刷新」（默认关闭），定时重排本插件挑战排行并只刷有数据的群的 miao 排行，完成后私聊主人汇总

### 自动入群审核

收到加群申请时，根据群配置的黑白名单答案自动审批，未匹配则 @通知管理员人工审核。

### 代发言

`#代@某人 消息内容` 或 `#代QQ号 消息内容`（仅 master，仅群聊），以目标用户身份重新注入消息到插件匹配流程。

## 配置

### 方式一：锅巴后台（推荐）

在锅巴后台 → 阿修插件，可视化配置签到、过码、入群审核等。

- 保存时按模板渲染回 `config/config.yaml`，**注释完整保留**；写入前会先自检一遍，值写不成合法 YAML 时**拒绝保存并说明原因**（不会把配置写坏）
- 入群审核的群规则两种写法都认（锅巴子表 / 手写的 `群号: {...}` 映射），保存时**按原样保留**你用的那种；整份规则里没有有效群号时会拒绝保存，而不是把规则清空
- `config/config.yaml` 语法坏掉时，面板照常打开（显示的是参考默认值）；此时保存会按参考默认值重写其余键，**回执里会点明**

### 方式二：手动编辑

- 签到配置：编辑 `config/config.yaml` → `signin:` 段 + `config/MihoyoBBSTools_config.yaml`
- 入群审核：复制 `config/group_config.yaml.example` → `config/group_config.yaml`
- 过码配置：编辑 `config/config.yaml` → `api:` 段

## 部署 test_nine（可选，自动过码用）

如已有过码平台可跳过。test_nine 为本地 AI 过码服务，以子模块提供。

```bash
# 1. 拉取子模块
git submodule update --init -- tool/test_nine

# 2. 下载模型文件至 tool/test_nine/test_nine/model/
# https://huggingface.co/luguoyixiazi/model_save/resolve/main/PP-HGNetV2-B4.onnx
# https://huggingface.co/luguoyixiazi/model_save/resolve/main/d-fine-n.onnx
# https://huggingface.co/luguoyixiazi/model_save/resolve/main/yolo11n.onnx
# https://huggingface.co/luguoyixiazi/model_save/resolve/main/dinov3-small.onnx
# https://huggingface.co/luguoyixiazi/model_save/resolve/main/atten.onnx

# 3. 安装依赖
pip install -r tool/test_nine/test_nine/requirements_without_train.txt

# 4. 启动（默认端口 9645）
uvicorn main:app --host 0.0.0.0 --port 9645
```

启动后在 `config/config.yaml` 的 `api:` 段设置 `type: 0`，`api` 填 `http://127.0.0.1:9645/pass_uni`。

> 模型下载地址、训练方法及更多参数详见 `tool/test_nine/test_nine/README.md`。

## 鸣谢

- [loveMys-plugin](https://github.com/kissnavel/loveMys) — 过码事件处理及配置体系借鉴自此项目
- [GT-Manual](https://gitee.com/QQ1146638442/GT-Manual) — 内置手动打码服务引用于此
- [test_nine](https://github.com/luguoyixiazi/test_nine) — 九宫格+点选 AI 过码，以子模块引入
- [ClassificationCaptchaOcr](https://github.com/taisuii/ClassificationCaptchaOcr) — resnet 模型及 V4 数据集参考
- [xiaoyao-cvs-plugin](https://github.com/ctrlcvs/xiaoyao-cvs-plugin) — 扫码登录、stoken 管理体系移植自此项目
- [Lotus-Plugin](https://github.com/MOPELotus/Lotus-Plugin) — 签到架构、过码桥接、计划式调度思路借鉴自此项目
- [MihoyoBBSTools](https://github.com/Womsxd/MihoyoBBSTools) — Python 签到引擎，米游社签到及游戏签到核心，以子模块引入
- [TianRu-plugin](https://github.com/HDTianRu/TianRu-plugin) — 提瓦特小助手抽卡记录功能移植自此项目
- [StarRail-plugin](https://github.com/Nwflower/StarRail-plugin) — 星铁终局挑战功能移植自此项目
- [miao-plugin](https://github.com/yoimiya-kokomi/miao-plugin) — 原神终局挑战 API 调用与角色数据参考自此项目
- [米游社「战绩」H5](https://webstatic.mihoyo.com/app/community-game-records/index.html) — 原神深境螺旋 / 剧诗出图的版式与图片素材来源
- [FurinaWai77](https://github.com/FurinaWai77) — 代码审查与修复建议（审查基准 e9c4dae + 7fa4b3d - 88affaf）
- [Lotus-ReFactor](https://github.com/MOPELotus/Lotus-Plugin) — 星铁抽卡记录同步思路参考自荷花重制版