# Axiu-Plugin 回归套件

不启动 bot，直接跑真实生产代码路径。

> 运行细节、前置与跳过、编写规范见 [`../docs/测试.md`](../docs/测试.md)；本文件只维护**套件清单与逐套覆盖**（唯一一份，别再往 `docs/` 抄）。

## 运行

```bash
cd app/plugins/Axiu-Plugin
pnpm test                         # = node test/run.mjs
node test/run.mjs --list          # 列清单
node test/run.mjs --filter=merge  # 只跑文件名含 merge 的
node test/srGacha-merge.test.mjs  # 单跑（任意 cwd 均可）
node test/dual-install.mjs        # 在原版、转发版 genshin 的隔离框架内分别运行
```

- **任意 cwd 可跑**：`_helper.mjs` 会把进程 cwd 统一到 bot 根（`app/`），生产代码里有
  `./plugins/Axiu-Plugin/...` 这类按 cwd 解析的路径。
- 退出码：有任一失败 → 1；全部通过或跳过 → 0。
- 缺前置时打印 `⏭ 跳过：<原因>` 并 exit 0——新克隆的仓库不会因为缺数据而全红。

`dual-install.mjs` 使用临时 SQLite 和三个独立进程，验证预热 genshin 缓存后由 Axiu 绑定三个游戏、自动登记、重启重读、双方交替修改、新四游手动登记保留及删除后不再恢复。该脚本需真实的同级 genshin 模型，单独运行。

## 约定

| 项 | 约定 |
|----|------|
| 命名 | `<主题>.test.mjs`，主题写**被测行为**（如 `srGacha-merge`、`signin-refresh-report`） |
| 路径 | 一律经 `_helper.mjs` 的 `pluginRoot` / `mod()` / `importMod()` 推导，禁止裸相对字面量与盘符绝对路径 |
| 框架全局 | 用 `installFrameworkStubs()` 提供 `logger` / `redis`（内存实现）/ `segment` / `Bot`；必须在 import 生产模块**之前**调用 |
| 断言 | 用 `checker()` 的 `check()` + `finish()`；每条断言都必须能真的失败（抽掉修复应当变红），只打印不判定的脚本不入库 |
| 临时产物 | 只写 `test/.test-tmp/`（`.gitignore` 已忽略），用 `tmpFile()` 取路径 |
| 源数据 | 套件不得改动 `data/`、`config/`、`tool/` 下的真实数据 |

## 套件

| 套件 | 覆盖 | 前置 |
|------|------|------|
| `account-binding.test.mjs` | 无效重绑、归属冲突、SQLite 账号归属与扩展分区事务回滚、缓存与主 UID、扫码拒绝和部分完成 | 临时 SQLite、合成角色、独立 SK 目录 |
| `srGacha-storage.test.mjs` | 星铁磁盘存档保护。新建、BOM、损坏文件、末池失败、旧档、跨来源分段补齐、续抽出金、重复更新及导出 | 临时目录，合成接口响应 |
| `srGacha-merge.test.mjs` | 星铁抽卡合并 `appendNewRecordsToGenuinePool`：首次出五星的窗口扣除、十连同秒尾段、远端更旧五星的重叠窗口、重复同步幂等、文件新旧方向、UTC+8 占位时间、同秒同名五星按条数去重（不整类压掉）、新五星按时间归并（不整段前置，数组保持时间单调） | 无（纯函数 + 合成数据） |
| `rank-order.test.mjs` | 终局挑战排行（原神 + 星铁）：名次键编码与各级不越级（含星铁虚构「分数借位」回归）、并列密集名次（1,1,2）与首查只破并列、首查缺失排末尾、首查冻结、名次键只升不降、展示字段取最后一次、重排幂等、定向重置与上报交错、重置与上报共用重置锁的终态一致性（不存在「ZSET 有成员但元信息无槽位」）与串行化时序、**重排（`rebuildAll`）也在重置锁内**（上报未写完前重排不完成，放行后重排确实处理了该 uid）、排行榜总开关关闭时不上报（配置目录经 `AXIU_CONFIG_DIR` 重定向） | 无（内存 Redis） |
| `sr-device-timeout.test.mjs` | 星铁设备指纹/设备注册请求都带可取消信号（按 signal 判定，**不等**真实 10 秒超时）、指纹缓存命中时请求数减少、响应体阶段失败也走兜底指纹 | genshin 插件（缺失则跳过） |
| `device-fp-ltuid.test.mjs` | 通用过码设备指纹：缓存键取 cookie 里的 ltuid（不再落到 `undefined` 键）、`getFp` 网络失败与响应体失败都返回 `{deviceFp:null}` 而不抛穿、三处辅助请求都带超时信号 | 无（stub 替换 `globalThis.fetch`，不联网） |
| `guoba-write.test.mjs` | 锅巴配置读写（真跑生产 `getConfigData` / `setConfigData`）：危险值（以 `*` 开头 cron / `#` / `:` / 引号 / 换行）序列化与回读、写前验证拦坏值、表单没提交的键不丢值、群规则映射与数组双形态往返、非法输入被拒且文件零改动、坏配置救回且文案不泄露口令、临时文件不留残渣、**多选字段往返**（面板数组 ↔ 配置逗号串，字符串入参兼容）、**cron 字段**（7 段去年份位、5/6 段往返、空白、段数错误、越界或无法触发时拒绝且文件零改动） | 无（配置目录经 `AXIU_CONFIG_DIR` 重定向到 `test/.test-tmp/`，不碰仓库 `config/`） |
| `review-d-tz.test.mjs` | 外部审查 D 组（2 项）回归：`components/cst.js` 的东八区取值、深渊期数在 04:00 边界上算新一期（96）、期号键取东八区日历日、星铁期数跨 42 天边界、签到日志按东八区日期分文件且行内时间戳为东八区；**末尾以 `TZ=UTC` 子进程复跑本套件**——时区问题是换主机才暴露的，那一遍才是判别（旧写法在 UTC 下期数得 89、期号键得前一天） | 无（子进程只跑自身） |
| `review-c-fixes.test.mjs` | 外部审查 C 组（3 项）回归：星铁垫抽按记录方向取（新在前从下标 0 数、旧在前从末尾数、无五星/最新即五星/空数组边界）；排行榜名次键取最优时 `extra` 也保留旧值（原神深渊与星铁虚构各验一遍，累计类 battle_num 仍按最新刷新）；锅巴写 `MihoyoBBSTools_config.yaml` 时未提交的键沿用文件值、模板缺节不抛 TypeError 且逐层建出、原子写不留临时文件 | 无（内存 Redis + 配置目录重定向到 `test/.test-tmp/`） |
| `review-b-fixes.test.mjs` | 外部审查 B 组（3 项）回归：`#注册本群/所有群签到` 对无 stoken 成员直接跳过（计入 skipped、不计失败、不空等延迟）、按 QQ 跨群去重；并发锁拆分为批量锁 + 按 QQ 的用户锁（用户持锁不阻塞批量、批量在跑时用户让路、定时任务拿不到锁会等待而不是 0ms 放弃）与命令侧接线（不再引用旧全局锁）；入群审核的配置/监听器只在模块级建一次、反复实例化不新建 watcher | 无（内存 Redis + 桩） |
| `review-a-fixes.test.mjs` | 外部审查 A 组（6 项）回归：`#签到状态` 开关解析（`parseSigninSwitches`：只开原神时 sr/zzz 为 false、全关时不被 `mihoyobbs.checkin` 撑成 true、国际服看总开关、坏 YAML 不抛）、排行开关命令私聊被拒且不写库、锅巴 schema 含 `cloud_games.os.genshin.enable` 且保存后仍为 true、`#刷新ck` 异常后 `e.reply` 已还原、GT-Manual 的 `listen` error 被接住并记日志、扫码占位走 `SET NX`（连发第二次被挡、取码失败与轮询异常都释放占位）、`passportApi` 遇非 JSON 返回 false 而非抛出 | 无（内存 Redis + 桩，不联网） |
| `mys-cookie.test.mjs` | v2 cookie 组装（`components/mysCookie.js`）：字段与顺序固定、以 `;` 结尾、v2 值与旧别名同值、mid 缺失时 mid 系字段整体省略、stuid 接受数字；静态约束——六个调用点都引用 `buildV2Cookie`、仓库内不再有手写的 `account_id_v2=` 拼串 | 无（纯函数 + 源码扫描） |
| `gt-manual-guard.test.mjs` | 手动过码 HTTP 接口的入参守卫（`model/GT-Manual/GT-Manual.js`）：原型链名字（`constructor` / `__proto__` / `toString` / `hasOwnProperty` / `valueOf`）在 index / get_register / get_validate 一律被拒、`validate` 收不下带目标 key 名的 `__proto__` 载荷（否则任意 key 能读到伪造 validate）、非 6 位字母与越界字符被拒；正常流程不误伤（register 出 6 位 key、`get_register` 走统一信封 `data.gt` / `data.challenge`、页面 `res.data` 取值能拿到、validate 写读、一次性与用后失效）；页面脚本静态断言（加载即取参、ready 触发 verify、验证成功后按钮可点并关闭页面） | 无（直接调 handler，不监听端口、不联网） |
| `qr-login-token.test.mjs` | 扫码登录的换票口径：`pickToken` strict 不跨类型兜底（stoken 侧兜底保留）、`exchange` dst=2 换到 ltoken_v2 / dst=4 换到 cookie_token_v2、cookie 带旧别名（`ltuid` / `account_id`）、非 `v2_` stoken 直接报错、任一票换不到或缺 stoken 均不产出凭据 | 无（stub 替换 `user.getData`，不联网、不写凭据） |
| `copyright-line.test.mjs` | 版权行（`components/pluginVersion.js`）：框架名按 bot 根包名判定（TRSS-Yunzai / Yunzai-Bot）且与根包一致、插件版本取插件包、出图版带 `<span class="version">`、聊天版无 HTML 标签、名称与版本号不粘连、版本缺失时不拼版本；断言写成两种 cwd 都成立 | 无 |
| `help-record.test.mjs` | 记录帮助（`apps/help.js` 的 `#记录帮助` + `resources/help/record.*`）：命令正则（原神/星铁前缀都命中、不吃 `#记录`、不影响 `#Axiu帮助`）、内容结构（区块完整、行内命令都是 `#`/`*` 开头、无残留模板语法）、art-template 真实编译（命令高亮按原始 HTML 输出不被转义、区块标题全部渲染、样式链接存在）、空区块与缺标题不抛错、`.record-line`/`.record-tag`/`.cmd` 样式齐全 | 无（只编译模板，不出图） |
（含主图 7 组 24 条 / 主人图 5 组 8 条的结构断言）
| `artis-rank.test.mjs` | 圣遗物/遗器总榜（`model/artisRank.js` + `apps/artisRank.js`）与排行定时刷新（`apps/rankRefresh.js`）：排行键解析、分数降序 / 取前 N（每键只取前 N）、同角色多 uid、同 uid 多角色、全局跨群、`dmg` 不混入、群开关关闭不出图、按 miao 卡片口径组装行（角色名 / 元素 class / 天赋格 / 评分徽章 / 武器与套装 / 伤害）与取不到面板的行跳过、uid→qq 与行首 QQ 头像（照 miao 只取群成员头像，取不到不填）、miao 缺失降级、有数据的群集合、命令正则与两条 rule、天赋底框元素归一（原神 `anemo` 等键 / 星铁 `fire` 等键 / 中文别名都命中、`虚数`→`geo`、认不出→`no-elem` 禁用底框）与行级 `.char-talent.elem-*` 规则压过页面级元素、伤害怪物等级口径（`RANK_ENEMY_LV`：原神 110 / 星铁 80，对齐 miao 上游 PR）、自建模板/样式的硬约束（`.item-icon` 基础规则必须在 `.char-icon` 之前、行首头像 50px 圆形、qqFace 优先、页面底色指向 miao 的默认元素底 hydro/sr 且所引底图文件存在）、未启用时任务零 Redis 访问、`rankRefresh.*` 三层配置往返；miao 用 `setMiaoAccessor()` 注入替身、渲染后端换桩（不联网、不启浏览器） | 无（内存 Redis） |
| `forward-msg.test.mjs` | 长消息转发（`components/forward.js`）：群聊走 `e.group.makeForwardMsg`、私聊走 `e.friend.makeForwardMsg`、都没有时回落 `Bot.makeForwardMsg`、三者都不可用或转发抛错时回落纯文本并留 `logger.error`、节点昵称与内容规则；静态约束——插件源码不得再出现框架不存在的 `runtime.makeForwardMsg`（注释除外）、`#签到名单列表` 必须走 `replyForward` | 无（内存 Bot / logger） |
| `render-assets.test.mjs` | 渲染资源完整性（`resources/**` 的 CSS 与字体）：所有 `url()` 引用（含 `@font-face` 字体文件）必须指向真实文件（路径写错时浏览器会静默回落，出图看不出）、模板用到的字体族（`YS`/`YS2`/`Number`/`NZBZ`/`SR`/`HWZS`）都有定义且至少一个 src 存在、说明块正文 `.cont-body` 的 `YS` 指向存在的字体、模板里 `pluResPath` 引用的样式文件存在；只读文件系统，不渲染；**第 7 节校验 render 调用口径**：调用方不传 `_miao_path`、`MIAO_RESOURCE` 必须自定义、render 的静态模板名必须存在（动态模板按前缀查）、八个搬迁页的字体口径（数字族与汉字族都要写 `unicode-range`，数字族的 range 必须覆盖拉丁字母 `U+0041-005A`/`U+0061-007A`，出现 `Segoe UI` 等插件没有的具名字体即报错）、默认版式带版权行且用它的页面不写死 `height`、`#全部记录` 五星列表用自适应网格铺满 | 无、排行榜底图映射（`*_RANK_BG` 的每个玩法都要有对应的 `body.rank-bg-*` 规则，且模板先引公共样式再引本玩法样式） |
| `challenge-template.test.mjs` | 终局挑战模板空值安全（直接 art-template 编译渲染 `resources/challenge/GS/*.html`）：剧诗有敌人 / 无敌人 / `enemies` 字段缺失 / 多幕混合 / 空 rounds / 队伍为空 / 辉彩祝福无数据（此时整块不出「演出详情」）/ 带奇妙助益均不抛错，无敌人时不渲染敌人图标区、辉彩祝福与队伍缺数据时整块不渲染、战斗统计缺 `icon` 时头像回落 `avatars[…]`；危战 `best_avatars` 为空或仅 1 条（索引越界）、怪物信息为空、`challs` 为空时不抛错；深渊楼层为空 / 房间为空 / 只有一场战斗（不标上/下半）/ 出战次数与统计为空 / `avatars` 缺条目 / `starList` 字段缺失均不抛错；静态约束敌人区必须被 `{{if round.enemies && round.enemies.length}}` 包裹且不得裸取 `round.enemies[0]`、角色卡必须 `avatars[…] \|\| {}` 兜底、剧诗角色卡立绘走官方 `background` 内联样式、深渊上/下半标注只在两场战斗时出现、深渊角色卡立绘沿用官方内联高度、赋光只在单人模式渲染 | 无（不启浏览器） |
| `challenge-gs-layout.test.mjs` | 终局页（剧诗 / 危战 / 深渊）版式与官方对齐：剧诗「奇妙助益 / 神秘收获」在 `enhanced` 时渲染官方「已强化」角标（位置在 `buff-icon` 之后，官方 `.not-expand-buff>div>span` 才能命中），无该字段时不渲染；静态守住数据层把 `is_enhanced` 带出且受 `schedule_id > 3` 档期开关控制、官方 `已强化` 样式仍在子集里（无需重跑抽取器）、`STAR_BG` 有 105 档且 SP 名单为 `10000062/10000117/10000118`、105 档底图文件存在；危战最佳纪录条按官方 `.best-record` 规格（690×60 / 内边距 32 / 条与首卡 32 / 勋章 72×72 + 右距 10 / 难度 > 5 用 `#ffcc33` 且难度 ≤ 5 为白）、不再有 `.best-bar + .boss` 的 36px；收尾分割线下间距 40（不是 74）且只在「单人 + 有赋光」时渲染（无赋光、多人模式都不画）；`.plus-block` 只写左右居中（不覆盖第二段的 `tw-mt-4`）、赋光标题明写 26px；模式行用官方两张装饰图（264×16）且文字 24px / 行高 36 / 白 65% / 左右内边距 32；深渊出战榜条目必须带 `icon` 与 `starBg`（已收录时留空以免顶掉 105 档）、`reveal_rank` 纳入 `avatarIds`，`avatars` 缺条目时用条目自带字段出图；页头三页同一套（左栏 `flex: 0 0 auto` 不许收缩、右栏 `flex: 1 1 auto` + `min-width: 0`、`gap: 16px`、昵称单行省略号、统计周期不折行）；出图分辨率只守「取证脚本存在 + 插件不向渲染器不认的字段传值」——1.5 倍出图需要宿主渲染器支持，插件侧无法自行放大 | 无（不启浏览器） |
| `test/member-name.test.mjs` | 群成员资料/昵称与排行行身份（`components/memberName.js`）：OneBot v11 形状（缓存命中不发请求、未命中走 `getInfo()`、`getInfo` 抛错按无昵称）与 icqq 形状（`info` 取值器、`renew()` 兜底）都要能取到；`@` 别人取被 @ 的人、被 @ 者不在群里返回空串而不退化成发送者、私聊无 group 返回空串；`fillRankIdentity` 缓存命中不单拉、缺人才 `getInfo()`、头像返回字符串/Promise/抛错三种都要接住且昵称不被跳过；静态约束挑战图三处昵称按 `e.at` 取、原神与星铁排行都用 `fillRankIdentity` 且不把 `getAvatarUrl()` 当 Promise 用 |
| `sr-gacha-cookie.test.mjs` | 星铁跨游戏同号复合键与抽卡取凭据口径（`model/qrUser.js` + `apps/srGachaLog.js`）：`getCookie` 默认原神 / `'sr'` 取星铁且不覆盖调用方目标 uid、星铁无 CK 或 UID 时不借用原神 CK 与原神注册 UID、`getCookieForUid` 按目标 UID 的 ltuid 取同账号 CK（查不到返回 null）；入口级拒绝与放行、显式目标 UID 的 CK 与 region、目标未绑定则拒绝；stoken 分支只接受目标 UID 或同 ltuid 条目（别的账号 stoken 不被换票、无 stoken 条目不遮挡同账号可用条目、同账号跨游戏 stoken 换票两次且带 dst=2/4 + mid、不再调用已废弃的 `bbsGetCookie`、非 v2 或缺 mid 一次换票都不发并回落账号 CK）、命令正则允许末尾附带 9~10 位 UID | 无（内存替身，无真实 stoken 目录） |
| `gs-gacha-merge-order.test.mjs` | 抽卡合并 `mergeRecords` 排序（`components/gachaUtils.js`，从源码 VM 提取函数执行）：19 位相邻 ID 新记录在前（含 `Number` 精度相等的前提断言）、远端覆盖本地与去重、不同长度数值降序、空输入；静态约束不得再用 `Number(...)` 相减、必须是 `localeCompare` + `numeric` | 无 |
| `test/proxy-speak-identity.test.mjs` | 代发言注入事件的身份字段（`_buildProxyEvent`）：`originalUserId` / `mainUserId` 必须被清掉（否则 genshin `NoteUser.create` 优先按原用户建档、`mainUserI
| `ledger-stats.test.mjs` | 札记统计页（`model/mys/ledgerStore.js` + `ledgerCountView` / `backfillRecent`）：路径沿用 genshin、月度覆盖写、按年与最近 12 个月两种取数、总额/抽数/最多月份、来源聚合去重与配色、星铁 `data_month` 只取月份与通票口径、无数据返回 false、补录只拉缺失月份 | 无（`AXIU_LEDGER_DIR` 临时目录 + 合成快照 + stub fetch） |
| `ledger.test.mjs` | 札记月度页（`model/mys/ledger.js` 的 `parseMonth` / `ledgerView`）：月份解析（数字/中文/默认/最近三个月/跨年 YYYYMM）、抽数换算、万位缩写、来源配色（含未知 action 兜底）、`group_by`/`color` JSON 串、星铁来源名截断与配色映射、日期文案、快照原文不被改写 | 无（纯函数 + 合成数据） |
| `role-index.test.mjs` | 数据总览（`model/mys/roleIndex.js`）：上限防呆（超上限只显示已获得 + `num`/`extra` 拆分）、宝箱获取率等级与超限、家园行、探索地区跳过/合并（层岩地下、沉玉谷三处、声望、供奉）、七圣卡片、上限表读取；`splitNumUnit()` 拆分规则（纯数字 / 百分比 / 「N级」/ 中文整段 / `12-3` 与超上限文案不拆）；`exploreView()` 到原版 `role-explore` 模板字段的映射（`lable`/`num`/`unit`/`text`/`extra`/`color`、`explor[].line`、`basicInfo` 透传、页头底图序号） | 无（纯函数 + 合成数据） |
| `note.test.mjs` | 体力页（`model/mys/note.js` + `noteView.js`）：时长/百分比工具、原神与星铁字段映射、恢复时间文案、派遣状态与进度、超上限夹取、星铁角色 id → miao 头像/占位图、失败文案（登录失效/验证码/retcode） | 无（纯函数 + 合成数据；miao 头像断言在缺 miao-plugin 时跳过） |
| `sk-view-identity.test.mjs` | 旧票、明确游戏、同号冲突、完整票据选择 | 框架桩与隔离目录 |
| `sk-write-identity.test.mjs` | 扫码写入、旧接口、重号保留与读回 | 框架桩与隔离目录 |
| `sk-delete-db.test.mjs` | 归属校验、解绑事务、缓存、同一份 CK 重绑后的独立旧实例、历史异常 | 临时 SQLite |
| `sk-interop-identity.test.mjs` | 互通和扫码的原始账号字段、重复键、别名冲突、正常绑定与迟到的角色查询 | 临时 SQLite 与合成票据 |
| `sk-manual-refresh.test.mjs` | 手动刷新期间重登、解绑或更换 SK，含多账号及仅有 SK 的情况 | 临时 SQLite 与合成换票响应 |
| `sk-refresh-selection.test.mjs` | 重登冷却、主号映射、角色不全、外部票回退和星铁选票期间的转移 | 临时 SQLite 与合成换票响应 |
| `account-uid-rollback.test.mjs` | 手动登记、撤销与切换主 UID 的失败回滚和历史账号关联保留 | 临时 SQLite 与拒写触发器 |
| `sk-refresh-binding.test.mjs` | 换票期间重登、转移、过期请求、冷却和并发刷新 | 临时 SQLite 与合成换票响应 |
| `sk-lifecycle.test.mjs` | 账号命令、外部副本、回滚与自动刷新 | 临时 SQLite 与票据目录 |
| `sk-restart.test.mjs` | 提交前后中断，单账号和多账号分别重启两次 | 子进程、临时 SQLite、支持硬链接的目录 |
| `account-model.test.mjs` | 账号视图与级联删除（`model/mys/accountView.js` / `accountOps.js` / `checkCkStatus.js`）：ck / sk / 注册三类来源、**分区序号**（每个游戏从 1 起、跨区不串、零序号和加号参数错误时保留 SK、CK 和归属）与当前 UID、六条命令规则认游戏前缀与兼容写法（`#星铁uid` / `#绝区零删除sk1` / `#删除uid 1` / `#解绑uid1` / `#星铁绑定uid 200000001` 命中，`#绑定uid 12345` 这类位数不对的不命中）、`#绑定uid` 只登记 UID 不建 CK、删 sk 按账号 ID 定位并只连带删自己名下的 CK（覆盖跨游戏同号且旧票缺游戏和区服、同账号其他角色有票、缺票与有票条目交换顺序、外部文件只读、空白及非字符串票值拦截、同票值不同账号和无账号标记的旧接口）、删 ck 保留 sk、删 sk 连带 CK、无序号删除取当前生效账号（原神优先、无主 UID 返回 null）与删除后阻止下游重复处理、删除后逐游戏重选、重读及 @ 查询、仅 SK 的切换提示、登记后切换、同号 CK 与手动登记的两种绑定顺序、撤销登记保留 CK 和 SK、CK 状态四档（0/1/2/3）；`toUidListView()` 到原版 `uid-list` 模板字段的映射（分组、分区行号、`ck`/`reg` 标记、绝区零通用图、无真实头像时洗牌发牌（**按游戏分池**：原神行只用 meta-gs、星铁行只用 meta-sr、绝区零→ZZZ-Plugin 方形头像；一张图内不重复、跨图会换；跳过 1 字节占位文件；插件缺失时留白））；`buildAccountView()` 过滤空串/半截 uid（`isValidUid`，8~10 位纯数字） | 无（`AXIU_DB_STORAGE` + `AXIU_STOKEN_DIR` 临时目录 + stub fetch） |
| `mys-user-pool.test.mjs` | 查询池兜底（`model/mys/MysUser.js` 的 `getByQueryUid` / `findCkByDb`）：池空（跨日 / 重启 / 缓存被清）时按账号表取本人 CK、命中后回填池子、池子命中不再扫表、无归属与 CK 为空不凑数、`onlySelfCk=false` 的分配路径不扫表、归属按游戏判定（sr 的 UID 不能当 gs 用） | 无（内存 Redis + 打桩 `MysUserDB`） |
| `gacha-store.test.mjs` | 抽卡存储（`model/mys/gachaStore.js`）：路径与 Redis 键和 genshin 一致、制表符缩进 JSON 读写往返、翻页命中本地 id 即停且新记录前插不重复、接口报错不写文件、链接校验成功缓存 authkey / 失败给可读原因 | 无（`AXIU_GACHA_DIR` 临时目录 + stub fetch） |
| `compat-contract.test.mjs` | compat 契约（`compat/**`）：4 个转发模块与自有类**同一性**、NoteUser/MysUser/DailyCache 的方法与 getter 表、base 渲染降级抛错、User 的 `uidKey`/`user()`/账号维护（P2）、GachaLog 的路径/读写/合并/`checkUrl` 布尔语义、有效链接落盘与失败回执/统计与更新（P2）、MysInfo 静态入口/`checkCode` 过码/公共 CK、GsCfg 默认值与同步角色名 | 无（`AXIU_DB_STORAGE` + `AXIU_GACHA_DIR` 临时目录 + stub fetch） |
| `exchange.test.mjs` | 兑换码（`model/exchange.js` + `apps/exchange.js`）：游戏判定（原神/星铁/崩三/绝区零）、act_id 官方号动态与导航栏兜底、过期时间四种来源（官方文案 / 跨年 / 直播结束 + 各游戏兜底 / code.to_get_time / 未知）、坏 template 不炸、列表五种异常、兑换的国服拦截与国际服成功/失败、命令正则与端到端回执 | 无（stub fetch + 内存 Redis，不联网） |
| `gacha-all.test.mjs` | 全部记录（`model/mys/gachaAll.js` + `apps/gachaAllLog.js` + `resources/gacha/all-log.*`）：单池统计（抽数、五星间隔各自独立、未出五星/四星、最新一抽为四星和无四星、五星/四星平均、四星最多、未知五星剔除）、UP 判定（常驻算歪、历史限定按时间窗、武器不参与）、分池总览字段与单位（星琼/原石、五星武器/光锥、四星武器）、多池汇总与左右分栏（左=角色池、右=其余池及顺序）、命令正则与优先级 5、无记录引导、模板真实编译（两栏结构、卡片头为池名不再重复 UID、UP 角标数量、各池五星历史、样式与图片存在） | 无（`AXIU_GACHA_DIR` 临时目录，`icons:false` 不加载 miao，不出图） |
| `gacha-transfer.test.mjs` | 抽卡记录导入导出（`model/mys/gachaUigf.js` + `model/mys/gachaTransfer.js` + `apps/gachaTransfer.js`）：UIGF v4 / SRGF v2 解析与拒绝非标准文件、按 uigf_gacha_type 分组（301/400 同池、未知池计数跳过）、导出 v4/v2 结构与时间升序、item_id 字典补齐与缓存、13 位 id 补零与重复 id 去重、导入与本地按 id 合并（本地独有记录不丢）、名称缺失用官方配置表回填、字典下载失败不阻断导出、文件名归一化（不写出目录）、命令正则与群聊「强制」门禁、两步导入（文件→落库→临时文件删除）、导出发送后删文件 | 无（`AXIU_GACHA_DIR` 临时目录 + stub fetch） |
| `target-user.test.mjs` | 查询目标解析（`components/targetUser.js`）：`@` 他人时目标是对方并取对方绑定、`@` 自己等同本人、陌生人解析、失败文案按「本人/对方」分流且不出现 UID；**`rebindTargetEvent`**（更新抽卡记录用的事件身份重绑：本人原样返回、`@` 换身份并清空发送者 UID、回执沿用原会话、原事件不被改），实际调用两条更新命令，验证主 UID 与账号匹配、旧版 SK、同账号回退和群内异常回执 | 无（`AXIU_DB_STORAGE` 临时库 + stub fetch） |
| `user-auth.test.mjs` | 查询鉴权（`model/mys/userAuth.js`）：事件 UID / 消息内 UID / 群名片 UID / @目标用户 四条取 UID 路径、无 UID 时不回复且返回 false、新 UID 登记为主 UID、已绑定用户不被消息 UID 抢主 UID、`checkUidBing` 只认本人 CK 且游戏间不串 | 无（`AXIU_DB_STORAGE` 临时库 + stub fetch） |
| `mysapi-contract.test.mjs` | `MysApi` 契约（对齐 genshin 形状）：第三参是选项对象（`game`/`device`/`log`，不是游戏名）、`getHeaders(query, body)` 两参签名与 DS 由完整 query 算出、`generateSeed` 存在、gs/sr/zzz 区服判定、apiTool 全表关键端点（含过码与设备指纹）、CK 刷新钩子只拦 `10001 + login` | 无（stub 全局变量，不联网） |
| `user-model.test.mjs` | 用户模型（`model/db` + `model/mys`）与 genshin 共用框架库的契约：原版缺少 miao 时独立运行、三张表列一致、`import` 阶段不建库（无 import 期 IO）、CK 绑定链路（`setCkData` → `reqMysUid` → `addMysUser` → 查询池）、归属校验拦下第二个 QQ、`getUidMapList` / `getUidData` 形状、归属查询失败时按「无归属」放行且日志写明、当日缓存键与计数表 | 无（`AXIU_DB_STORAGE` 指向临时库 + 内存 Redis） |d` 影响主子账户绑定判定）；`user_id` / `sender` 换目标、`@机器人` 首段、`original_msg` 与 dealEvent 重算字段仍被清除、原事件不被改坏；静态约束源码在 `{ ...e }` 之后必须显式 delete 这两个字段；sender 昵称优先群名片、缓存未命中时走 OneBot 的 `getInfo()`（或 icqq 的 `renew()`）、两者都没有才回落 QQ 号 |

| `signin-luna.test.mjs` | 游戏签到（`model/signin/gameSign.js`，对齐 `gamecheckin.py`）：请求头（client_type 5 / 稳定设备号 / `x-rpc-signgame` 只原神与绝区零带）、绝区零独立域名、act_id 按游戏、已签不再 POST、`data.success === 0` 才算成功、`success === 1` 判验证码、验证码重放带 challenge/validate/seccode 三头、`-5003` / `10001` / `-100` / info 非 0 / `first_bind` | 无（fetch 打桩） |
| `signin-bbs.test.mjs` | 签到区服实测与社区签到（`model/signin/bbsSign.js`，对齐 `mihoyobbs.py`）：默认开关、版块表、gids 循环、任务全完成则跳过版块签到、retcode 语义、帖子任务开了才拉列表（App 头 + 第一个版块的 forum_id）、**两套头分工**（任务列表账号 cookie 且无 DS、其余 App 头 + `stuid;stoken;mid`、无 stoken 退回账号 cookie）、**1034 走 bbs 域挑战**（`misc/api/createVerification` → solve → `verifyVerification` → 重放带 `x-rpc-challenge`）、点赞 1034 重试一次、版块 -100 中断不换凭据（`phase: 'sign'`）、任务列表 -100 才换票（`phase: 'task'`）、设备号 UUID 形态、runner 接线静态断言 | 无（fetch 打桩） |
| `signin-cloud.test.mjs` | 云游戏签到（`model/signin/cloudGenshin.js`；注册云原神 + 云绝区零、云星铁不做）：`combo_token` 组装（`si` 与抓包 fixture 一致）、先校验会话再换票、钱包接口带 combo 头、`-100` 重换一次、换票失败 → ckExpired、未获得时长 → none、**凭据候选**（账号 cookie 被拒 → `stuid;stoken;mid` → 两者拼接，通过的记进 `credential` 且 webLogin 沿用它）、风控类错误不换凭据、设备号同账号恒定且为 UUID 形态、钱包/通知沿用同一设备号、**钱包二次读**（free_time 有增量判成功、无增量判 none、到 600 分钟不二次读）、线上「每日登陆奖励」文案 | 无（fetch 打桩） |
| `signin-report.test.mjs` | 签到报告（`modules/signin/report.js` + `components/targets.js`）：用户三分类（完成/部分成功/失败）、云游戏未授权=未参与且只写「加时长/不加时长/失败」、云原神与云绝区零分别计数与分行、失败明细只进日志、群报告按本群切片且不出现 retcode、`需重新扫码` 名单、master 汇总、个人回复、发送工具、命令层接线（成员切片 / @ 只给 rescan / 3-7 秒间隔 / 社区验证码换新挑战重试 / 社区过码带 uid / 求解器单次尝试 / 开始通知两条文案） | 无 |
| `signin-batch.test.mjs` | 批量签到编排（`modules/signin/batch.js`）：签到关闭 / 锁被占时不动、空用户表跑完也写当日 `done` 标记、批量层不自己判重、补跑入口记 `reason=resume`、**断点续跑**（崩了一半时已完成的人落 Redis、续跑跳过他们、报告按当日累计合并）、手动 `#全部签到` 是本轮口径、strictScope 忽略 stdin / 等真实适配器实时范围、超时回退全量、范围不完整不写 done | 无（内存 Redis + `AXIU_DB_STORAGE` 临时库） |
| `signin-resume.test.mjs` | 断点重跑（`modules/startup/tasks/signinResume.js` + `modules/signin/state.js`）：每日、周、月、午夜计划及非计划日 / 一天多次触发 / cron 非法 / 取不到下次触发、开关与 `enable`、当天已 done、补跑参数（静默 / `reason=resume` / 非阻塞锁 / strictScope）、`waitForAdapter` 排除 stdin 假 bot、状态键读写 | 框架调度器的真实解析器、固定时间、内存 Redis |
（含 7 段 cron 的截断判定）
| `legacy-cleanup.test.mjs` | 一次性磁盘清理（`modules/startup/tasks/legacyCleanup.js`）：三处残留全清、幂等、目标不存在是空操作、只摘目标段（`.git/config` 其它段保留） | 无（临时目录） |
| `genshin-gate.test.mjs` | genshin 版本门（`modules/startup/tasks/genshinGate.js` + `model/genshinRepo.js`）：地址归一化（https / scp / 大小写）、四种仓库状态、标记存在即跳过且不调 git、是特化版写标记不打扰主人、不是则私聊 master 且同进程只发一次、适配器未就绪不发、文案逐字（本机有 `.dsh/文案.md` 时整串比对） | 无（临时目录 + 假 git 执行器） |
| `genshin-switch.test.mjs` | genshin 一键切换（`model/genshinRepo.js` 的 `switchToOurRepo` + `apps/genshinSwitch.js`）：已是特化版直接返回、已有旧备份拒绝、正常路径（备份 → `--depth 1` 克隆 → 换位 → 带 head）、克隆失败自动回滚、备份目录建不出来回 busy、命令权限与回执文案 | 无（临时目录 + 假 git 执行器） |
| `import-paths.test.mjs` | 插件对「外部相对路径」的引用（框架 `lib/config/config.js` 与其它插件的 `miao-plugin/...`）：按每个文件的真实位置静态解析 `import()` / `from '...'`，框架配置必须落在 `<bot根>/lib/config/config.js`、miao 引用必须落在 `<plugins>/miao-plugin/` 下且目标存在；并守住 `genshinGate` / `batch` / `rankRefresh` / `account` 四个调用方仍在（换目录忘了改深度、多写少写一层时转红） | 无（纯静态扫描，不 import 被测模块） |
| `startup-orchestration.test.mjs` | 启动编排（`modules/startup/index.js`）：任务顺序、单任务失败不中断后续、结果汇总、默认任务表四条（清理 / 查询池 / 签到补跑 / genshin 版本门）、为 `masterNotify` 预留位且不提前执行 | 无（注入任务） |
| `signin-runner-users.test.mjs` | 批量签到取数入口与账号级短路（`modules/signin/runner.js` 的 `signAllUsers` / `signUser`）：空用户表返回 `[]` 且不产生 error 日志（读库失败已改为抛错，见 `signin-db-failure`）、有 CK 用户能被读出、同一 `ltuid` 换票失败后本轮后续 UID / 社区不再发请求且统一记为 `needsRescan`、失败文案不含接口原文、**云原神参与条件**（只有星铁 CK → 不参与且零请求；有原神 CK + 有效 sk → 自动绑定凭据并把信封写进缓存） | 无（`AXIU_DB_STORAGE` 临时库 + `AXIU_STOKEN_DIR` / `AXIU_CLOUD_DIR` 重定向 + stub fetch） |
| `signin-db-failure.test.mjs` | 用户表读不出来 ≠ 没有用户（`modules/signin/runner.js` / `batch.js` / `modules/startup/tasks/signinResume.js`）：`signAllUsers` 抛「读取用户表失败」并带出原始原因（不再静默返回 `[]`）、批量层记 `ok:false`、**不写当日 `done`**、不产生逐人结果、启动补跑失败记 warn 并返回 `ok:false`（不谎报「补跑结束」）；对照组真空表仍正常结束并写 `done` | 无（`AXIU_DB_STORAGE` 临时库 + 内存 Redis，`UserDB.findAll` 打桩抛错） |
| `other-games.test.mjs` | 覆盖旧 SK 重绑与删除、抽卡同号选票、前缀误改、区服缓存不可写。其他米哈游游戏（崩坏3 / 崩坏学园2 / 未定事件簿 / 星布谷地，因缘精灵占位）：注册表（7 活跃 + 1 占位、国服 biz、按游戏 UID 规则）、`reqMysUid` 落库与 region 缓存、账号视图 7 分区、签到接口 URL/act_id/区服/请求头、`signUser` 已签汇总与报告/状态文案、仅新游戏角色的 CK 状态降级与老游戏 UID 无效时不跨游戏借用、`! ¥ & ，` 与中文名 accept 改写（签到前缀不改写）及账号命令、崩二格式提示、扫码 SK 归档 7 个 biz（跨游戏同 UID 复合键不覆盖）、region 缓存缺失回源、新游戏签到默认全开与锅巴开关 | 无（自建 DB/Redis/fetch 桩） |
| `signin-other-games.test.mjs` | 新游戏签到执行链路（`model/signin/gameSign.js`）：四款新游戏真实走 `/sign` POST（成功、奖励取用、URL/act_id/body/请求头）、崩坏3 验证码重放（三个重放头）、sign 非 0 失败、info 失效 ckExpired 且不请求 home/sign、first_bind 失败、info 1034 转 captcha | 无（fetch 桩） |
| `signin-scope.test.mjs` | 签到范围（真实适配器）的群成员、好友并集与计数，好友缓存缺失与空好友的区别，单群失败仍保留可用范围并标记不完整，全部失败、空列表、超时和连续 3 次失败时放弃过滤，命中缓存重置连续失败次数，stdin 假 bot 排除，strict 实时名单与未就绪错误、空白实时群列表 | 无（注入 Bot 桩） |
| `credential-audit.test.mjs` | 离群扫描与保留名单、SK 和 CK 按账号去重、稳定比较账号身份、损坏的名单中止体检并拒绝覆盖。清理自有 SK 与名下 CK，保留 Users 行与手动 UID | 无（临时目录 + 假 NoteUser） |
| `credential-command.test.mjs` | 指定与批量清理从命令到落盘。覆盖名单读取失败、回群、成为好友、新增保留、旧预览撤销、账号变化及正常清理后的凭据和手动 UID | 临时 SQLite 与 SK 目录，模拟群成员和好友列表 |
| `private-at.test.mjs` | 私聊不能带 `@` 段（issue #8，OneBot 1400）：`components/atSegment.js` 的 `withAt()` 在私聊只发内容、`message_type=private` 也认、群聊 at 段在最前、没有 `segment` 时退化为纯内容；并静态守卫 `apps/qrLogin.js` / `apps/cloudQr.js` / `model/qrLogin.js` 不再直接 `segment.at` | 无 |
| `command-conflict.test.mjs` | 指令边界：云游戏授权（`apps/cloudQr.js`，priority -10000）不得吃掉普通 `#扫码登录` / `#登录`（`apps/qrLogin.js` 的 stoken 入口，同 -10000）：普通指令不被云游戏匹配、qrLogin 仍匹配、云指令（`#云游戏扫码登陆` / `#云原神` / `#云绝区零` / `#云星铁` / `#扫码登录云游戏` / `#登录云原神`）只归云游戏；静态约束云游戏正则必须含「云」 | 无（读源码取正则 + `new RegExp`） |
| `cloud-auth.test.mjs` | 云原神授权（`model/cloudAuth.js` + `model/cloudStore.js` + `apps/cloudQr.js`）：Set-Cookie / `tokens[]` 组候选 cookie（白名单字段、v2 优先、同名去重与空值丢弃）、建码带 `app_id=c76ync6mutq8` 与 `client_type=24`、轮询带 ticket、`webVerifyForGame` 判定与 set-cookie 合并、候选逐份试到第一份通过、按账号与 QQ 隔离的落盘往返、设备号稳定、指令正则与 `-10000` 优先级、runner 读授权并在未授权/过期时给指令（改判：授权会话只是兜底、自动链在前）、**信封缓存**（`tokens:` 键按 stuid + 游戏、与旧会话互不覆盖、删信封不删会话） | 无（fetch 打桩 + `AXIU_CLOUD_DIR` 重定向到 `test/.test-tmp/`） |
| `cloud-auto.test.mjs` | 云游戏自动凭据（`model/signin/cloudGame.js` 的 `fetchAutoComboToken` + `model/cloudAuth.js` 自动链）：五个请求的形状与顺序（建码 `token_type=4` 不带 cookie / App 身份 `bll8iq97cem8` + `client_type 2` + DS 带 stoken 冒充本人 / 查询下发会话 / 换票 `client_type 22` 且只带会话 cookie）、信封 `si` 与参数表一致、失败边界（实名要求 / 未确认 / scan `-100` / 风控码 / 非 v2 stoken / 缺 mid / 会话串号都不多做一步）、签到集成（只有 stoken 也能签、缓存复用不打换票、缓存 `-100` 重换一次、自动链失效回落旧会话、两条都没有才 `ckExpired`）、信封落盘与老存档共存、**云绝区零**（信封 `ai=12`/`bi=nap_cn` 与 si、建码 passport `d47umitaylmo`、换票打 nap-sdk、钱包走 cg-nap-api 且不发通知请求） | 无（fetch 打桩 + `AXIU_CLOUD_DIR` 重定向到 `test/.test-tmp/`） |
| `refresh-ck.test.mjs` | CK 续期链（`apps/qrLogin.js` 的 `#获取ck` + `model/mys/ckRefresh.js` + `model/stokenStore.js`）：按 stuid 聚合（同一账号两个角色只换一次票，4 次 dst 而非 6 次）、转发块按账号给 label 与 v2 cookie、坏掉的 stoken YAML 不让整轮读取抛错且按 ltuid 仍能找到、换票失败后的冷却对 `refreshAndRetry` 生效（冷却期内不再打换票接口） | 无（`AXIU_STOKEN_DIR` + `AXIU_DB_STORAGE` 临时目录 + stub fetch） |
| `qr-seachuid.test.mjs` | 扫码后 stoken 归档（`model/qrUser.js` 的 `seachUid` + `accountView.gameOfRegion`）：三个 biz（含绝区零 `nap_cn`）都查、条目显式写 `game`、绝区零 region 也是 `prod_*` 却不会被判成星铁、纯绝区零账号照样落盘、uid 缺失时跳过不写空键、`uid` 字段换名时走 `pickUid` 兜底、旧数据无 `game` 仍按前缀判 | 无（`AXIU_STOKEN_DIR` 临时目录 + stub fetch） |
| `interop-broadcast.test.mjs` | 扫码广播互通（`components/broadcast.js` + `apps/bindInterop.js` + `model/mys/qrInterop.js` + `model/stokenStore.js`）：广播事件形状（伪造 `message.private.friend`、**只发 stoken 串**、带 `axiuBroadcast` 标记、沿用原事件身份、cookie 串不出广播）、空数据不发事件、`Bot.em` 缺失时零事件不抛错；回环防护（自己的广播返回 false 放行、群聊不接凭据）与静默（绑定期间 `e.reply` 被吞、绑后还原、抛错不冒泡）；凭据解析的 `*_v2` 优先（TRSS 的 v2-only cookie 没有 `ltuid=` 仍能取到账号）、旧式 cookie 兼容、无关文本不认；stoken 读取优先级（自有目录命中即返回不混入外部、缺失才回退、都没有给 `{}`、测试重定向下不回退）；入口优先级静态断言（`qrLogin` / `account` 都是 -10000、压过 xhh(-666)/TRSS(10)/xiaoyao(50)，监听端 400 留在 xiaoyao 之后） | 无（内存 Bot / logger，stoken 目录经 `AXIU_STOKEN_DIR` + `AXIU_STOKEN_FALLBACK` 重定向到 `test/.test-tmp/`） |
套件均为数据无关：不依赖真实账号、真实 Redis 与网络，也不触发 `#扫码登录` / 真实 Python 签到链路（`signin-runner-marks` 只在子进程里跑假 module-dir）。

> 触及子进程的套件注意：连续覆写同一 `main.py` 时必须禁写 Python 字节码（`PYTHONDONTWRITEBYTECODE=1`），否则两次内容等长且同秒写入时 Python 会复用过期 `.pyc`，套件会拿上一个用例的模块跑出**假通过**。

## e2e（公共 CI）

`test/e2e/*.e2e.mjs` 只在云端跑：由 [Yunzai-Plugin-CI](https://github.com/AxiuCN/Yunzai-Plugin-CI) 起真实 TRSS-Yunzai + 真实 OneBot v11，
两平台（ubuntu / windows）× Node 24/26 共四个 job（公共 CI 已移除 macOS）。`pnpm test` **不会**跑它们（`run.mjs` 只收 `test/*.test.mjs`）。

| 场景 | 命令 | 断言 |
|------|------|------|
| `00-load` | （不发命令） | 日志出现 `Axiu-Plugin载入成功`，且 `apps/` 下每个 app 都**没有** `载入插件错误：<name>` |
| `01-signin-status` | `#签到状态` | `云游戏：云原神、云绝区零 开启` + `#云游戏扫码登陆`（默认 `cloud.genshin` / `cloud.zzz` 均 true，CI 无授权 → 未授权）、`社区签到：`、`定时：` |
| `02-account-group` | 群 `#我的ck` | `请私聊查看`（凭据不进群） |
| `03-account-private` | 私聊 `#我的sk` → `#我的cookie` | `当前未绑定 sk`、`当前未绑定 CK`（**不用 `#我的ck`**：与 02 场景同文本会被框架的 1 秒节流丢弃，见场景注释） |
| `04-uid-empty` | `#uid` | `当前没有绑定账号或 UID`（空库出文本，不出空图） |
| `05-delete-guard` | `#删除uid` → `#删除uid1` | `请带上序号`、`序号不存在` |
| `06-proxy-master` | 主人 `#代` | `用法：#代`（真实框架下 master 放行） |
| `07-help-image` | `#Axiu帮助` | 有 image 段 |
| `08-record-help-image` | `#记录帮助` | 有 image 段（第二套模板 `help/record`） |
| `09-uid-prefix` | `*uid` → `*我的ck` | 框架把 `*` 改写成 `#星铁` 后仍被账号管理接住：`当前没有绑定账号或 UID`、`请私聊查看`（规则漏游戏组时这两条会「没反应」） |
| `10-symbol-uid` | !UID1 / ￥uid1 / &uid1 / ，uid1 | 四游符号前缀命中对应 UID 分区 |
| `11-uid-length` | 四游绑定uid | 按游戏拒绝超长或过短的 UID |
| `12-credential-group` | &我的sk / ！查看ck | 群里带前缀查看凭据只回复私聊提示 |
| `13-check-cookie` | #星布检查ck状态 | 未登录时检查 CK 给出绑定引导 |
| `14-delete-range` | ￥解绑uid+2 / &删除sk1 / &删除sk+ / ￥解绑stoken++1 | 拒绝分区越界、加号后缺少数字和重复加号 |
| `15-uid-collision` | 崩三与未定同号绑定、切换、删除 | 同号跨游戏切换和删除互不影响，回读 SQLite 核对主 UID 与另一分区 |
| `16-uid-repeat` | 崩二重复绑定与解绑 | 短 UID 重复登记只保留一行，登记另一个 UID 后切回首项并核对落库结果 |
| `17-sk-legacy` | !删除sk1 | 顶层单条旧 SK 删除后文件消失 |
| `18-sk-collision` | 未定与崩二同号 SK 分区删除 | 删除同号复合键保留另一账号的纯键 |
| `19-sk-identity` | 游戏归属不明时拒绝删除 | 同号旧票和另一账号的明确游戏记录均原样保留 |

口径与边界：

- **全部离线**：不联网、不用任何真实凭据，只走本地库与渲染；签到 / 扫码 / 抽卡这些要打米游社接口的命令**不在**基础矩阵里。
- **只断言有没有图**，不断言像素、字体、颜色——ubuntu runner 缺中文字体照样出图，那是环境差异不是缺陷。
- **文件名排序即执行顺序**（`00` → `18`）。同一进程先跑无状态场景，再跑登记与删除。`15`、`16` 解绑后检查空列表，`17`、`18` 只新建合成成员的 SK 文件并在结束时清理，遇到已有文件直接失败。
- `08` 不能证明是本插件答的：genshin 的 `gcLog` 也注册 `#记录帮助`，两边都出图。优先级归属由 `command-conflict.test.mjs` 在单测里钉死。
- 失败先看 job 的 artifact：`runner.log`（编排）、`bot.log`（框架与插件日志）、`peer-frames.jsonl`（OneBot 帧）、`unit.log`（单测全量输出）。

## 新增套件的步骤

1. 在 `test/` 下建 `<主题>.test.mjs`；
2. 头部 `import { importMod, requireFile, installFrameworkStubs, checker } from './_helper.mjs'`，
   先 `installFrameworkStubs()`，缺前置用 `requireFile()` / `skip()`；
3. 断言用 `check(name, cond, extra)`，结尾 `finish()`；
4. 把该套件跑红一次（临时还原被修的代码），确认断言有效后再入库；
5. 同步更新本文件的套件表。
