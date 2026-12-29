# Axiu-Plugin / 阿修插件

TRSS-Yunzai v3 Stoken 体系综合功能插件，提供扫码登录、米游社签到、米游社过码、抽卡记录、终局挑战、自动入群审核、代发言等功能，并整合取代 [genshin](https://github.com/yoimiya-kokomi/Miao-Yunzai/tree/master/plugins/genshin) 大部分功能。

[![CI](https://github.com/AxiuCN/Axiu-Plugin/actions/workflows/ci.yml/badge.svg)](https://github.com/AxiuCN/Axiu-Plugin/actions/workflows/ci.yml) [![License](https://img.shields.io/badge/license-GPL--3.0--only-blue)](LICENSE) [![Node](https://img.shields.io/badge/node-%E2%89%A524-brightgreen)](https://nodejs.org/)

> MCSM 面板管理已迁移至独立插件 [MCSM-Plugin](https://github.com/AxiuCN/MCSM-Plugin)。

## 安装

在 Yunzai 根目录执行（任选一个源）：
```bash
# Github
git clone --depth=1 https://github.com/AxiuCN/Axiu-Plugin.git ./plugins/Axiu-Plugin/

# Gitee
git clone --depth=1 https://gitee.com/AxiuCN/Axiu-Plugin.git ./plugins/Axiu-Plugin/

# Gitcode
git clone --depth=1 https://gitcode.com/AxiuCN/Axiu-Plugin.git ./plugins/Axiu-Plugin/

# 三源通用：拉取过码子模块（可选） + 安装依赖
git -C ./plugins/Axiu-Plugin submodule update --init -- tool/test_nine/test_nine
pnpm install --filter=Axiu-Plugin
```

## genshin 相关

本插件整合取代了 genshin 的大部分功能：体力、数据总览、札记、兑换码、抽卡记录、入群审核等原本由 genshin 提供的命令，现在都由 Axiu-Plugin 出图与出数据。

**账号体系（扫码登录 / sk / ck / uid）不是 genshin 的功能**：genshin 只有 CK 与 UID 两层，本插件的 sk 层、换票续期与三层删除粒度都是自建的，见「功能 → 账号体系」。

- **genshin仍需安装**：生态里仍有插件按 genshin 的模型形状取数据（如 miao-plugin、ZZZ-Plugin、TianRu-plugin），所以需要保留一个 genshin 目录，可以是任何版本的 genshin。
- **数据兼容**：札记快照（`data/NoteData`、`data/SR_NoteData`）与抽卡记录（`data/gachaJson`、`data/srJson`）沿用 genshin 的路径与 JSON 结构，装了本插件可以直接继承旧数据，两个插件也能互相读写。
- **版本区分**：`yoimiya-kokomi` 的 genshin 是原始实现；`kissnavel/genshin` 是社区版本（功能更强，支持原神 / 星铁 / 绝区零 / 崩三 / 崩二 / 未定 / 星布谷地），是本插件适配新米哈游游戏的主要参考；`AxiuCN/Genshin-Plugin` 是转发门面与兼容层。
- **推荐搭配 [AxiuCN/Genshin-Plugin](https://github.com/AxiuCN/Genshin-Plugin)（`main` 分支）**：模型转发门面。装通用版也能跑，但原生链路加固、CK 自动刷新、命令归属统一等能力不会生效。

| 命令 | 作用 |
|---|---|
| `#切换genshin` | 把 `plugins/genshin` 备份到 `plugins/genshin.bak/genshin`，再拉取 AxiuCN 版（需重启生效） |
| `#关闭genshin切换提示` | 之后启动不再提示（恢复检测：删 `data/genshin/verified.json`） |

切换会整目录备份，但生效的是我们的 `main`，原版本的改造特性不会自动带过来，切换前请自行确认。

## 功能

### 账号体系：扫码登录与 sk / ck / uid

**这一层是本插件的地基，不属于 genshin 的原有功能**：genshin 只有「CK + UID」两层，**没有 stoken（sk）概念**；本插件自建 sk → ck → uid 三层，CK 可以随时由 sk 换票续期，不用重新扫码。

| 层 | 是什么 | 从哪来 | 用来干什么 |
|---|---|---|---|
| **sk**（stoken） | 米游社账号的登录态（`v2_` 开头，带 stuid / mid） | `#扫码登录` | 换票换 CK、换云游戏凭据、社区签到 |
| **ck**（cookie） | 某个米游社账号的 cookie（`cookie_token` 等） | 扫码时顺带拿到，或由 sk 换票 | 游戏与社区接口、体力、抽卡记录 |
| **uid** | 角色 UID 的登记记录 | 扫码后自动发现，也可 `#绑定uid` 手填 | 决定查谁的数据、切换主 UID |

- 一个 QQ 可以绑**多个米游社账号**；每个账号下每款游戏可以有**多个 UID**；支持原神、星穹铁道、绝区零、崩坏3、崩坏学园2、未定事件簿、星布谷地（国服），每款游戏各自分区、各自从 1 编号，互不影响。因缘精灵暂为占位项（米游社尚未完整开放）。
- 原神和星铁更新抽卡记录时按游戏及 UID 选择 SK，已知米游社账号时还会核对账号归属。旧记录重新扫码后，同账号同角色的重复项会合并。
- 与原版 genshin 并存时，Axiu 保存账号会在同一数据库的 `AxiuGamePreferences` 表保留新四游的主 UID 和手动登记。升级前已经丢失的登记需要重新添加。
- 扫码结果会广播一次，xiaoyao-cvs-plugin / xhh 等能直接接住，不必重复扫；反过来它们扫到的，本插件也会静默接住。
- 也可直接把 `stoken=…` 或整串 cookie 私聊发给机器人（整串发送，不需要命令）。同一条消息中的账号字段必须一致，冲突时不会覆盖已绑定的账号。
- 手动刷新、自动续票或扫码查角色期间若解绑或更换了账号凭据，旧结果不会覆盖新绑定。重新登录后可以立即续票。
- sk 读取顺序：先读本插件 `data/stoken/`，没有再读 xiaoyao / xhh 的目录（只读不写）。

<details>
<summary>命令表</summary>

| 命令 | 说明 |
|---|---|
| `#扫码登录` | 先验证角色和账号归属，再保存 CK 和 sk。绑定被拒时保留原账号。若仅 CK 保存成功，会提示重新扫码 |
| `#刷新ck` | 按账号刷新 CK。仅保留 SK 的账号也能重建 CK，刷新期间已撤销的绑定会跳过 |
| `#云游戏扫码登录` | 云游戏手工授权（兜底；有 sk 的账号签到时会自动取云游戏凭据） |
| `#我的ck` / `#我的cookie` | 私聊查看已绑定 CK（合并一条消息，含账号与角色） |
| `#我的sk` / `#我的stoken` | 私聊查看已绑定 sk（按米游社账号聚合） |
| `#uid` | 账号与 UID 列表（标来源：CK / SK / 仅绑定 uid） |
| `#uidN` | 切换到该分区第 N 个 UID；只有 sk 的请先 `#绑定uid` 或扫码登录 |
| `#绑定uid 123456789` | 只登记 UID（不含登录状态，查数据仍需扫码登录） |
| `#删除uidN` / `#解绑uidN` | 只撤销当前游戏的手动登记，同一角色的 CK、SK 和其他游戏的登记均保留（也认 `#删除uid 1`） |
| `#删除ckN` | 删除该分区第 N 项所属账号的 CK（保留 sk） |
| `#删除skN` / `#删除stokenN` | 删除选中账号的自有 SK，并解除本人名下该账号的 CK。归属不清、缺票或外部插件另有同账号副本时保留凭据。请按提示核对来源后再操作 |
| `#检查ck状态` | 检查每个 CK 的可用状态 |

游戏前缀（沿用社区约定）：不带 = 原神，`*` = 星铁，`%` = 绝区零，`!` = 崩坏3，`¥` = 崩坏学园2，`&` = 未定事件簿，`，` = 星布谷地；也可以写中文游戏名（如 `!uid2`、`#崩三uid`、`#未定删除ck1`）。
`#删除ck` / `#删除sk` 不带序号时删「当前生效 UID 所属账号」。删除操作只在本插件执行。外部副本需在来源插件中按账号处理。序号从 1 开始，可写成 `1` 或 `+1`。序号为零、加号后缺少数字或有多个加号时会停止删除。`#我的…` 命令仅限私聊，输出含凭据原文，请勿截图或转发。

</details>

#### 与 genshin 的差异（迁移前必看）

| 事项 | genshin | 本插件 |
|---|---|---|
| 凭据层 | CK + UID 两层，**没有 sk** | sk + CK + UID 三层 |
| CK 过期 | 只能重新扫码 | 由 sk 换票续期（`#刷新ck`；签到失败时也会自动换一次） |
| 删除粒度 | 删 CK 连带该 CK 下的 UID | `#删除uidN` / `#删除ckN` / `#删除skN` 三档独立，删完自动切到剩余可用 UID |
| UID 来源 | 扫码发现 | 扫码发现 + `#绑定uid` 手动登记（列表标「仅 uid」） |
| 互操作 | — | 扫码结果广播，与 xiaoyao / xhh 互认 |

### 米游社签到

JS 自实现（2.10.0 起不依赖 Python / MihoyoBBSTools），判定门是「你在该游戏有没有 CK」：有就签该游戏下的全部 UID。
支持原神、星穹铁道、绝区零、崩坏3、崩坏学园2、未定事件簿、星布谷地（国服），新游戏签到默认开启；已有账号需重新 `#扫码登录` 或 `#刷新ck` 后才会带出新游戏角色。

<details>
<summary>命令、报告口径与配置</summary>

| 命令 | 说明 |
|------|------|
| `#签到` | 签自己（兼容 `#开始签到` / `#手动签到` / `#测试签到`） |
| `#签到状态` | 各游戏 CK/UID 覆盖、社区与云游戏开关、定时 |
| `#全部签到` | 扫库全量签（仅 master） |
| `#凭证体检` | 查「有凭据但既不在群也不是好友」的人（仅 master） |
| `#清理离群凭证 [QQ]` | 清掉离群者的 SK / CK（仅 master，回「确认清理」才执行） |
| `#保留凭证 <QQ>` / `#取消保留凭证 <QQ>` / `#保留凭证列表` | 保留名单，永不参与清理（仅 master） |

- 每天 5:00 自动签到（cron 可配，支持 `randomDelayMin` 随机延迟）
- 批量只签「机器人所在群的成员 + 全部好友」：已退群且不是好友的人跳过，凭据保留，回群后自动恢复（`signin.scopeFilter` 可关掉）。范围只统计真实适配器，`stdin` 控制台的假群、假好友不参与。
- 定时签到仅在群成员、好友和保留名单完整时向主人报告离群凭证。名单读取异常会暂停体检和清理，保留名单损坏时也会暂停增删名单；范围不完整时仍可签已读到的成员，但不写当日完成标记。
- 发送 `#清理离群凭证 [QQ]` 可查看预览，旧预览随即作废。60 秒内回复「确认清理」会重新核对离群人员和账号。范围有变化时需重新预览。仅清理凭据，保留用户记录和手动登记的 UID。
- 报告分三层：群发本群成员统计 + 云游戏提示 + 需重新扫码的人（末尾 @ 本人）；master 私聊全局汇总；逐条 retcode 只写日志
- 社区签到默认开启；看帖 / 点赞 / 分享默认关闭，可在锅巴单独打开
- 云游戏签到（云原神 / 云绝区零）默认开启：**只签该账号有对应游戏 CK 的那款**；`#扫码登录` 过的账号会用 stoken 自动取得云游戏凭据并缓存，过期自动重换一次；手工 `#云游戏扫码登录` 退为兜底。云星铁不做（每版本一次性补满 10 小时，日常无增量）
- 启动补签只在当天有计划、最后一次计划时间已到且当天尚未完成时执行。周计划、月计划在无安排的日期不会补跑。启动补签会等真实适配器的群、好友实时名单（默认最长 10 分钟）；超时仍未就绪时按「宁可多签」回退为全量补签，可能包含已离群或已删好友的账号。锅巴会拒绝空白或无法调度的时间设置。
- CK 失效会自动用 stoken 换票重试一次；换不到只记失败，不删你的凭据
- 不需要 `#注册自动签到` / `#刷新自动签到` / `#删除签到`，也没有 `{qq}_n.yaml`
- 配置在 `config/config.yaml` → `signin:`（schedule / games / bbs / cloud / notifyGroup / reportGroups / randomDelayMin）；旧版 `config/MihoyoBBSTools_config.yaml` 升级时自动删除

</details>

### 终局挑战与排行

原神（深境螺旋 / 幻想真境剧诗 / 幽境危战）与星铁（末日幻影 / 虚构叙事 / 混沌回忆 / 异相仲裁）完整自实现，出图版式以米游社「战绩」页为基底；在群聊查询时自动上报成绩形成群排行。

<details>
<summary>原神命令</summary>

| 命令 | 权限 | 说明 |
|------|------|------|
| `#深渊` / `#深境螺旋` | all | 楼层星数、各间用时 |
| `#剧诗` / `#幻想真境剧诗` | all | 勋章、辉彩祝福、神秘收获 |
| `#幽境` / `#幽境危战` | all | 难度、用时、怪物信息 |
| `#幽境单人` / `#幽境多人` | all | 指定单人 / 多人模式 |
| `#深渊排名` / `#深境排行` | all | 排行：层数 → 星数 → 战斗次数 |
| `#剧诗排名` / `#幻想排行` | all | 排行：模式 → 幕数 → 星章 → 用时 → 借出 |
| `#幽境排名` / `#危战排行` | all | 排行：难度 → 用时（徽章只展示） |
| `#深渊排名 星数` | all | 指定维度排行（层数 / 星数 / 战斗次数 / 模式 / 星章 / 用时 / 借出 / 难度） |
| `#重置深渊排名` | master | 重置本群该类型排行 |
| `#开启深渊排行` / `#关闭深渊排行` | master | 本群排行开关 |

</details>

<details>
<summary>星铁命令</summary>

| 命令 | 说明 |
|------|------|
| `*末日` / `*末日幻影` | 末日幻影 |
| `*虚构` / `*虚构叙事` | 虚构叙事 |
| `*忘却` / `*混沌回忆` | 忘却之庭 |
| `*仲裁` / `*异相仲裁` | 异相仲裁 |
| `*深渊` | 末日 + 虚构 + 忘却三合一 |
| `*最新深渊` / `*当期深渊` | 当前最新一期 |
| `*忘却排名` / `*混沌排行` | 层数 → 星数 → 轮数 |
| `*末日排名` | 难度 → 总分 |
| `*虚构排名` | 层数 → 星数 → 分数 → 轮数 |
| `*仲裁排名` | 绝境 → 王棋 → 骑士 → 轮数 |
| `*末日排名 王棋星数` | 指定维度排行（总星数 / 总分 / 使用轮数 / 战斗次数 / 最深抵达 / 王棋星数 / 骑士星数 / 绝境模式） |
| `*重置忘却排名` | 重置本群该类型排行（master） |
| `*开启挑战排名` / `*关闭挑战排名` | 本群星铁排行开关（master） |

</details>

### 圣遗物 / 遗器总榜

把 miao-plugin 的群排行摊平成一张榜：一行 = `(uid, 角色, 分数)`，按分数降序取前 N。

<details>
<summary>命令与数据来源</summary>

| 命令 | 说明 |
|------|------|
| `#圣遗物总榜` / `#遗器总榜` | 本群总榜 |
| `*遗器总榜` | 星铁本群总榜 |
| `#全局圣遗物总榜` / `#全局遗器总榜` | 全局总榜（跨群，同 uid 同角色只占一行、保留最高分） |
| `*全局遗器总榜` | 星铁全局总榜 |

- 数据来源是 miao 的群排行 ZSET（只读评分榜；伤害榜没有统一标准不参与）
- 本群总榜仅群聊，全局榜私聊也能用；本群关了群排名时会提示不出图
- 依赖群内用 `#面板` / `*面板` 查看过角色；未装 miao 会提示需要它
- 锅巴可开「排行榜定时刷新」（默认关闭），完成后私聊主人汇总

</details>

### 过码、入群审核、代发言

<details>
<summary>米游社过码</summary>

自动处理 Geetest 验证码（retcode 1034 / 10035），三种平台 + 手动打码回退：

- 平台：test_nine（本地 AI，见文末部署）/ ttocr.com / 2captcha.com
- 手动打码：内置 GT-Manual Express 服务，浏览器完成验证
- 配置：`config/config.yaml` 的 `api:` 段

</details>

<details>
<summary>自动入群审核</summary>

收到加群申请时按群配置的答案自动审批，未匹配则 @ 管理员人工审核。规则文件：`config/group_config.yaml`（从 `.example` 复制）。

</details>

<details>
<summary>代发言</summary>

`#代@某人 消息内容` 或 `#代QQ号 消息内容`（仅 master、仅群聊），以目标用户身份重新注入消息到插件匹配流程。

</details>

### 原 genshin 功能

现由本插件提供。**账号体系与扫码登录不在这个范围**——genshin 没有 sk 层，那部分是本插件自建的，见上方「账号体系：扫码登录与 sk / ck / uid」。

#### 日常查询：体力 / 数据总览 / 札记

三组命令都走米游社接口，查询类命令支持 `@某人` 查对方的数据（用对方自己的 CK，账号类命令不认 `@`）。

<details>
<summary>全部命令</summary>

**体力**

| 命令 | 说明 |
|------|------|
| `#体力` / `#树脂` | 原神实时便笺（树脂、委托、周本、洞天宝钱、质变仪、派遣） |
| `#星铁体力` | 星铁实时便笺（开拓力、实训、模拟宇宙、历战余响、派遣） |

**数据总览** — 六条命令返回同一张图（数据总览 + 七圣召唤 + 地图探索）

| 命令 | 说明 |
|------|------|
| `#探索` / `#探险` / `#探索度` | 地图探索、地区声望与供奉等级 |
| `#宝箱` | 各品质宝箱与获取率 |
| `#成就` | 成就进度 |
| `#尘歌壶` / `#家园` | 家园等级、仙力、洞天与摆设 |
| `#声望` | 各地区声望 |

上限表在 `resources/role-index/limits.yaml`，需随版本手工维护；已获得超过上限时只显示已获得数并标注「上限待更新」。

**札记**

| 命令 | 说明 |
|------|------|
| `#原石` / `#原石11` / `#原石十一月` | 原神月度札记：本月、上月同期、摩拉、今日所得、来源占比 |
| `#星琼` / `#星琼11` | 星铁开拓月历（同结构） |
| `#原石统计` / `#星琼统计` | 最近 12 个月汇总 |
| `#去年原石统计` / `#2025年星琼统计` | 指定年份汇总 |
| `#原石任务` / `#星琼任务` | 仅 master：补齐所有账号最近三个月的快照 |

月度查询只支持最近三个月；统计读本地快照，没查过的月份不会凭空出现，可由主人跑一次补录。

</details>

#### 抽卡记录

整合官方接口与小助手两种来源，统一存本地，导入导出走 UIGF / SRGF。

<details>
<summary>更新 / 导入导出 / 查看</summary>

| 命令 | 说明 |
|------|------|
| `#更新抽卡记录` | 官方 API 增量更新（近 12 个月）；可 `@某人` 更新对方的 |
| `#更新小助手抽卡记录 [链接]` | 从提瓦特小助手导入全历史 UIGF |
| `#获取抽卡链接` | 生成抽卡链接（仅私聊） |
| `*更新星铁抽卡记录` | 官方小程序接口 + badge login，拉 6 个池的五星 / 垫抽 / 池统计，镜像进 `srJson`；可 `@某人` 更新对方的 |
| `*获取星铁抽卡链接` | 提示星铁不支持外部链接，改用上面的更新或游戏内链接导入 |
| `#导入记录` / `*导入记录` | 两步导入 UIGF / SRGF：先回执，再发文件或直链；按 id 合并，不覆盖 |
| `#导出记录` / `*导出记录` | 导出 UIGF v4.0（`v2` 为 UIGF 2.3 / SRGF 1.0） |
| `#全部记录` / `*全部记录` | 按卡池汇总，一池一卡（含五星历史与序列）；可 `@某人` |
| `#记录帮助` | 获取、导入导出、查看的说明图 |
| `#Axiu帮助` / `#阿修帮助` | 帮助图，主人会额外收到一张「主人指令」图 |

- 更新类命令各有 5 分钟 CD（`@` 他人时按对方 QQ 上锁）；导入导出不受限
- 导入导出建议私聊，群聊需「强制」前缀（`#强制导入记录`）
- 导入按文件内容判定游戏，命令前缀只影响提示；不支持的卡池会计数跳过
- 更新记录使用目标角色的登录信息。原神手动登记的 UID 缺少对应登录信息时，请先绑定该角色。自己更新星铁记录时可用 `*更新星铁抽卡记录 200000002` 指定 UID。
- 星铁更新会先检查已有卡池。存档无法读取或格式异常时停止更新，请先备份并检查原文件。
- 全部记录按有效抽数统计四星间隔。最新一抽是四星时，未出为 0。尚无四星时，未出等于有效总抽数。
- 单池记录与统计（`#角色记录` / `#武器记录` / `#抽卡统计` 等）由 miao-plugin 提供，需在 `#喵喵设置` 开启「抽卡分析」；本插件只管合并视图与导入导出

</details>

#### 兑换码

前瞻直播兑换码查询与使用（act_id 自动发现，过期时间以官方文案为准）。

<details>
<summary>命令</summary>

| 命令 | 说明 |
|------|------|
| `#兑换码` / `#前瞻兑换码` | 原神 |
| `*兑换码` / `#星铁兑换码` | 星铁 |
| `#崩三兑换码` / `#绝区零兑换码` | 崩坏3 / 绝区零 |
| `#兑换码使用 <cdk>` / `#cdk-u <cdk>` | 兑换，**仅国际服 UID** |

查询不需要登录；兑换需要本人已绑定 CK。

</details>

## 配置

三层结构：`defSet/config.yaml`（模板）→ `config/config.yaml.example`（参考）→ `config/config.yaml`（运行时）。

**推荐用锅巴**：后台 → 阿修插件，可视化配置签到、过码、入群审核。保存时按模板渲染回 `config.yaml`，注释完整保留；写入前先自检，值写不成合法 YAML 时拒绝保存并说明原因。

- 签到：`config/config.yaml` → `signin:` 段
- 入群审核：复制 `config/group_config.yaml.example` → `config/group_config.yaml`
- 过码：`config/config.yaml` → `api:` 段
- 入群审核的群规则两种写法都认（锅巴子表 / 手写 `群号: {...}` 映射），保存时按原样保留；整份规则没有有效群号时拒绝保存
- `config.yaml` 语法坏掉时面板照常打开（显示参考默认值），保存会按参考默认值重写其余键并在回执里点明

## 部署 test_nine（可选）

已有过码平台可跳过。test_nine 以子模块提供：

```bash
git submodule update --init -- tool/test_nine

# 下载模型到 tool/test_nine/test_nine/model/
# PP-HGNetV2-B4.onnx / d-fine-n.onnx / yolo11n.onnx / dinov3-small.onnx / atten.onnx
# https://huggingface.co/luguoyixiazi/model_save/resolve/main/

pip install -r tool/test_nine/test_nine/requirements_without_train.txt
uvicorn main:app --host 0.0.0.0 --port 9645
```

启动后在 `api:` 段设 `type: 0`，`api` 填 `http://127.0.0.1:9645/pass_uni`。更多参数见 `tool/test_nine/test_nine/README.md`。

## 文档索引

| 想了解 | 文档 |
|---|---|
| 目录结构、分层职责、启动编排、跨插件依赖 | [docs/架构.md](docs/架构.md) |
| 配置三层、模板变量、锅巴写入 | [docs/配置.md](docs/配置.md) |
| 扫码登录、抽卡记录、CK 自动刷新 | [docs/模块-扫码与抽卡.md](docs/模块-扫码与抽卡.md) |
| 签到三条链路（游戏 / 社区 / 云游戏）与断点补跑 | [docs/模块-签到.md](docs/模块-签到.md) |
| 账号管理（sk / ck / uid 三层、视图与删除） | [docs/模块-账号管理.md](docs/模块-账号管理.md) |
| 终局挑战与两套排行榜 | [docs/模块-挑战与排行.md](docs/模块-挑战与排行.md) |
| 圣遗物总榜与排行定时刷新 | [docs/模块-圣遗物总榜.md](docs/模块-圣遗物总榜.md) |
| 过码 | [docs/模块-过码.md](docs/模块-过码.md) |
| 兑换码 | [docs/模块-兑换码.md](docs/模块-兑换码.md) |
| 回归套件与贡献 | [docs/测试.md](docs/测试.md) · [test/README.md](test/README.md) |

## 交流与讨论

问题与建议请加 QQ 群 **[965272093](https://qm.qq.com/q/dfJxRWhZgk)**。

## 许可

本项目使用 **GPL-3.0-only** 许可，完整条款见 [LICENSE](LICENSE)。

你可以自由使用、修改、分发，但分发衍生作品时必须以同一许可开源并保留版权声明。

> 本项目仅供学习交流，请勿用于商业用途。米游社接口与素材版权归米哈游所有。

---
## 鸣谢

- [TRSS-Yunzai](https://github.com/TimeRainStarSky/Yunzai) — 框架
- [miao-plugin](https://github.com/yoimiya-kokomi/miao-plugin) — 圣遗物总榜的群排行数据、单池抽卡统计、角色与武器素材
- [xiaoyao-cvs-plugin](https://github.com/ctrlcvs/xiaoyao-cvs-plugin) — 扫码登录与 stoken 管理体系移植自此项目
- [loveMys-plugin](https://github.com/kissnavel/loveMys) — 过码事件处理及配置体系借鉴自此项目
- [GT-Manual](https://gitee.com/QQ1146638442/GT-Manual) — 内置手动打码服务引用于此
- [test_nine](https://github.com/luguoyixiazi/test_nine) — 九宫格 + 点选 AI 过码，以子模块引入
- [ClassificationCaptchaOcr](https://github.com/taisuii/ClassificationCaptchaOcr) — resnet 模型及 V4 数据集参考
- [genshin](https://github.com/yoimiya-kokomi/Miao-Yunzai/tree/master/plugins/genshin) — genshin 原始实现
- [kissnavel/genshin](https://github.com/kissnavel/genshin) — 社区 genshin 版本，适配新米哈游游戏的主要参考实现
- [AxiuCN/Genshin-Plugin](https://github.com/AxiuCN/Genshin-Plugin) — genshin 转发门面与兼容层
- [Lotus-Plugin](https://github.com/MOPELotus/Lotus-Plugin) — 签到架构、过码桥接、计划式调度思路借鉴自此项目
- [Lotus-ReFactor](https://github.com/MOPELotus/Lotus-Plugin) — 星铁抽卡记录同步思路参考自荷花重制版
- [MihoyoBBSTools](https://github.com/Womsxd/MihoyoBBSTools) — Python 签到引擎（2.10.0 起改为 JS 自实现）
- [TianRu-plugin](https://github.com/HDTianRu/TianRu-plugin) — 提瓦特小助手抽卡记录功能移植自此项目
- [StarRail-plugin](https://github.com/Nwflower/StarRail-plugin) — 星铁终局挑战功能移植自此项目
- [Atlas-Plugin](https://github.com/AxiuCN/Atlas-Plugin) — 排行页的赛季名称与角色别名扩展
- [米游社「战绩」H5](https://webstatic.mihoyo.com/app/community-game-records/index.html) — 深境螺旋 / 剧诗出图的版式与素材来源
- [FurinaWai77](https://github.com/FurinaWai77) — 代码审查与修复建议。天哪！热气球大人
