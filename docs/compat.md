# compat 层：Genshin 模型兼容契约（2.8.0）

> 目的：Axiu 接管 Genshin-Plugin 的模型层后，向生态承诺的 API 形状。
> 用法：**Axiu 提供 `compat/`**，B 层（私有 Genshin-Plugin）把 `model/*.js` 转发到这里，`test/compat-contract.test.mjs` 按本表断言。
> 基准：2026-12-02 按 **import 绑定**统计（不是整文件正则）。
> 命令层怎么分档、删 `apps/` 的影响面见 [`命令归属与B层删除范围.md`](命令归属与B层删除范围.md)。
> **落地状态（2026-12-08）**：B 层已实施——Genshin-Plugin 的 `model/` 只剩 9 个转发桩，`apps/` 已删除。

---

## 1. 边界

| 承诺 | 内容 |
|---|---|
| **做** | `model/` 下被外部 import 的类与方法保持同名同签名；数据层与 B 层共用框架 DB（`Users` / `MysUsers` / `UserGames`） |
| **不做** | `apps/` 的任何命令行为；`resources/` 的 html 模板；未列入第 4 节的类与方法 |
| **渲染层** | **降为 P2**：`base.renderImg` / `base.screenData` 明确抛错，不搬 genshin 模板、不接 miao 渲染（实测外部没有一处调用） |

**数据分工**

| 数据 | 位置 | 是否迁移 |
|---|---|---|
| stoken（`ltuid → stoken`） | `<插件根>/Axiu-Plugin/data/stoken/<qq>.yaml` | 不动 |
| CK（`ltuid → ck`） | 框架 DB `MysUsers` | 共用 |
| UID 绑定（`qq → uid`） | 框架 DB `Users.games` + Redis `Yz:genshin:mys:qq-uid` | 共用 |
| 抽卡记录 | `data/gachaJson`、`data/srJson` | 共用（路径与 JSON 结构逐字节一致） |

---

## 2. 适配范围与本地实测样本

**适配目标是整个 TRSS-Yunzai 生态**：契约表的 8 个模块 / 18 个方法（第 3、4 节）全部提供，不因本机只装了某几个插件而收窄——使用者的插件组合不可知，按契约覆盖面交付。

下表的本地实测只用来**定优先级**（按 import 绑定复核），不是范围上限：

| 插件 | 模块 | 调用 |
|---|---|---|
| **ZZZ-Plugin**（dist） | `model/mys/NoteUser.js` | `NoteUser.create(user)` → `.getUid("zzz")` |
| | `model/user.js` | `new User(e)` → `.user()` → `getMysUser("zzz")` / `getCkUid("zzz")` |
| | `model/mys/mysApi.js` | `class MysZZZApi extends MysApi`；`super(uid, cookie, option, true)`（第 4 参是被忽略的历史参数） |
| **TianRu-plugin** | `model/mys/NoteUser.js` | `NoteUser.create(qq)` |
| | `model/gachaLog.js` | `new GachaLog(e)`；`.uid` / `.type` / `readJson()` / `writeJson()` / `checkUrl()` / `dealUrl()` / `logApi()` / `getServer()` |

另有若干在历史版本里调用 `MysInfo` / `GsCfg` / `MysUser` / `DailyCache` 的插件（xiaoyao 系、StarRail、xhh、旧版 atlas 等）不在本机当前加载范围，未计入样本；它们的调用面按契约 P0/P1 一并提供，使用者自行启用时仍可用。

---

## 3. 模块映射

| genshin 路径 | Axiu compat | 方式 |
|---|---|---|
| `model/base.js` | `compat/base.js` | 重写（构造 + `prefix`；渲染抛错） |
| `model/user.js` | `compat/user.js` | 重写（`user()` / `bing()` 复用 `model/mys/ckBind.js`） |
| `model/gachaLog.js` | `compat/gachaLog.js` | 继承 `model/mys/gachaStore.js`（`checkUrl` 转 boolean、补 `mergeGachaData`） |
| `model/gsCfg.js` | `compat/gsCfg.js` | 重写（配置读 `compat/defSet/` + 用户覆盖；角色名走 miao） |
| `model/mys/NoteUser.js` | `compat/mys/NoteUser.js` | **直接转发**自有类 |
| `model/mys/MysUser.js` | `compat/mys/MysUser.js` | **直接转发** |
| `model/mys/DailyCache.js` | `compat/mys/DailyCache.js` | **直接转发** |
| `model/mys/mysApi.js` | `compat/mys/mysApi.js` | **直接转发**（2.7.0 已对齐三参构造 / 两参 `getHeaders` / `generateSeed`） |
| `model/mys/mysInfo.js` | `compat/mys/mysInfo.js` | 重写静态门面（`getUid` / `getSelfUid` / `init` / `get` / `checkUidBing` / `initCache` / `initPubCk` / `initUserCk`） |

> 四个「直接转发」在契约测试里断言**与自有类是同一个类**（`compat/mys/NoteUser.js` === `model/mys/NoteUser.js`）——包装一层子类会让 `instanceof` / 实例缓存的行为分叉。

---

## 4. 逐模块差异（相对 genshin）

### 4.1 `MysInfo`

- **取 UID 静默**：不回复「请发送 #扫码登录」；回执由调用方决定
- **`getSelfUid` 认 `@` 目标**：`e.at` 存在时用**目标账号**的 CK 与 UID（米游社 `detail` 系列只认 UID 本人的 CK）；不认 `@` 会把别人的角色数据写进目标 player。没有消息文本（后台调用）直接返回 `false`，与 genshin 原版一致（2026-12-14 修）
- **没有公共 CK 池**：只用 UID 本人账号的 CK（`MysUser.getByQueryUid(uid, game, onlySelfCk)`），取不到返回 `false`
- **`checkCode` 必须实现（P0）**：miao 的 `models/MysApi.getData` 会把接口结果交给 `e.runtime.getMysInfo()` 返回的实例做 `checkCode`，B 层转发后就是本类；缺了它 miao 遇验证码会**静默跳过**（`if (mysInfo.checkCode)` 判假，不报错也不处理）。现在覆盖：
  - `1034` / `10035` → `e.runtime.handler.call('mys.req.err', e, { mysApi, type, res, data, mysInfo })`（Axiu 的 captchaHandler 已注册该 handler；过码成功则采用 handler 的返回）
  - 错误码提示：CK 失效 / 未绑定角色 / 今日上限 / 数据未公开 / 账号异常 / 数据维护 / 其他
  - `bbs_sign` 的 `-5003` 归一为成功；`character` 把 `data.list` 映射成 `data.avatars`
  - `ckUser.addQueryUid(uid)` 记录查询来源（`isTask` 或没有 `ckUser` 时跳过）
  - `get()` 的返回值同样过一遍 `checkCode`（单条与批量都走），因此 `MysInfo.get` 调用的第三方也具备过码与错误提示
- **CK 失效不删 CK**：Axiu 的 `MysApi.getData` 内部已有 `ckRefresh` 自动换票重试，这里只提示「请 #扫码登录」；genshin 会 `delCk()`，照搬会把可自愈的账号删掉
- `init()` 返回 `MysInfo` 实例（含 `uid` / `ckInfo` / `ckUser`）；失败返回 `false` 并置 `e.noTips = true`
- `initCache()` 只清过期的当日缓存（框架启动时会调用，避免启动期发起大量网络请求）
- `initPubCk()` 读 `mys.pubCk` 配置逐个建账号并刷新查询缓存（最多 20 个，与 genshin 一致）；`initUserCk()` 逐账号刷新查询缓存；`getBingCkUid()` 返回 `{ [uid]: ckInfo }`

### 4.2 `GsCfg`

- `getConfig(app, name)`：`compat/defSet/<app>/<name>.yaml`（Axiu 自持默认值）**+** `plugins/genshin/config/<app>.<name>.yaml`（过渡期用户覆盖，目录不存在时忽略），按 `app.name` 缓存
- 目前只带 `mys/set.yaml` 一份默认值（`cookieDoc` / `stokenPath` / `abbrSetAuth` / `defaultSource`）；其它 `app.name` 返回 `{}`
- `getBingCk(game)` 返回 `{ ck, ckQQ, noteCk }`，与 genshin 同形
- `getRole` / `roleIdToName` / `roleNameToID` / `shortName` **是同步方法**（第三方按同步语义调用），miao 角色表在 **import 期**加载；缺 miao 时降级为空结果
- `getYaml` / `getdefSet` / `getFilePath` 按 genshin 语义区分 defSet 与 config（不合并）；`getGachaSet(groupId)` 按群合并
- `cpCfg()` 是空操作（compat 不复制配置文件）
- genshin 里已废弃的 9 个方法（`getBingCkSingle` / `saveBingCk` / `getAllAbbr` / `getWeaponDataByWeaponHash` / `getElementByRoleName` / `getSkillDataByskillId` / `fightPropIdToName` / `getRoleTalentByTalentId` / `getAbbr`）保留同名，返回空值并 `console.warn`，与 genshin 现状一致


**别名回调必须走 `_getRole`（2026-12-08 修）**：miao 的 `AvatarCard` 会把「`Meta.getId` 未命中」的回调注册成
`txt => gsCfg._getRole ? gsCfg._getRole(txt) : gsCfg.getRole(txt)`。若 compat 只实现 `getRole`，而它内部又调
`Character.get → CharId.get → Meta.matchGame → MetaData.getId`，就会回到同一个回调里——`RangeError: Maximum call stack size exceeded`，
`getRole` 另加重入保护。

**`_getRole` 的取值顺序（Atlas 可选扩展）**：

1. **Atlas 优先**：`resolveCanonical(txt, 'gi', { type: 'character' })`（Atlas 别名契约 v2，聚合 miao / ZZZ / 预设 / 用户自定义四层别名），
   拿到规范名后再用 **miao 的表验证**——miao 只认自己 `alias` 表里的名字，Atlas 给出 miao 不认识的名字等于没查到。
2. **miao 兜底**：Atlas 未装、未收录或规范名不被 miao 认可时，查 `MetaData` 的 `data` / `alias` / `alias2`。
3. **都没有 → 返回空对象 `{}`**（不是 `false`：miao 的回调直接读 `roleRet.name`，返回 `false` 会 `TypeError`），miao 据此放行给后续 app 处理。

> 两级都只做**纯表查询**，绝不调用 `Meta.getId` / `Character.get`。Atlas 是**可选**扩展源：没装时行为与「只查 miao」完全一致；
> 装了但加载失败（版本不兼容、package.json 坏）会在启动时 `logger.warn` 标明「别名退回 miao 的表」，不静默。

> 星铁侧没有对应扩展点：miao 只给 `gs.char` 注册了 aliasFn，`sr.char` 的别名全部来自 `resources/meta-sr` 静态表，没有人能注入。

### 4.3 `GachaLog`

- `checkUrl()` 返回 **boolean**（genshin 语义）；自有 store 返回的 `{ ok, reason }` 只在本层内部消化，失败原因记日志
- 存储方法、路径、authkey 缓存键全部沿用 `gachaStore`（与 genshin 逐字节一致）
- `mergeGachaData(local, remote)` 复用 `components/gachaUtils.mergeRecords`
- `getUid()` 按 genshin 语义解析（绑定 UID 有记录则用它，否则取最近写入），**不回任何提示**
- **统计（P2 已实现）**：`getPool()`（按消息判定卡池）、`analyse()`（字段对齐 genshin，五星带 `icon` / `abbrName` / `minimum`）、`getLogData()`（统计 + 池信息）、`updateLog()`（用缓存 authkey 增量更新，无 authkey 返回 `false`）、`setFetchFullLog()` / `isFetchFullLog()`（同 genshin 的 Redis 键与 10 分钟窗口；compat 不改变拉取策略）、静态 `getIcon()`
- **不支持**：`randData` / `screenData` 依赖 genshin 的 HTML 模板（渲染层按决策不做）；`luckPercent` 等渲染字段不计算

### 4.4 `User`

- `bing()` 复用 `model/mys/ckBind.bindCk`（`setCkData` → `reqMysUid` → `addMysUser` → 查询池），**归属校验不变**
- 回执从 genshin 的多段说明改为一句「绑定成功：ltuid / 发送 #uid 查看」
- **账号维护（P2 已实现）**：`resetCk()`（逐账号 `initCache`）、`delCk()`（按当前 UID 的 ltuid 删 CK，返回文案）、`bingUid()`（消息取 UID 登记）、`delUid(index)`、`toggleUid(index)`、`showUid()`（**文本版**：渲染层不做，不返回图片/按钮）、`myCk()`、`checkCkStatus()`（逐账号调 `model/mys/checkCkStatus`，只读）
- **显式未提供**：`loadOldDataV2` / `loadOldDataV3` / `loadOldUid` / `loadOldData`（旧数据迁移）、`userAdmin` / `bindNoteUser` —— 返回 `false` 并 `console.warn`，不静默失败

### 4.5 `base`

- `renderImg` / `screenData` 抛「不提供 genshin 的 HTML 模板」的明确错误，避免第三方拿到 `undefined` 后静默出空图

> **为什么不实现渲染（决策 #7，2026-12-02 定）**
>
> 1. genshin 的 `renderImg` / `screenData` 不是薄封装，它依赖 `resources/html/` 下的整页模板、layout 与字体。转发到 compat 等于把 B 层正要删掉的这套资源原样复制回 Axiu，此后还要跟着 miao 的渲染器口径一起演进，是长期的重复维护。
> 2. 真实消费面里没有调用方：ZZZ-Plugin（`NoteUser` / `User` / `MysApi`）与 TianRu-plugin（`NoteUser` / `GachaLog`）都只把 `GachaLog` 当存储层用，命令与出图都在各自插件内完成。
> 3. 因此渲染层留空并**显式报错**，不做半套实现；`GachaLog.randData` / `screenData` / `luckPercent` 一并不提供。将来若确有第三方需要，按「谁用谁自带模板」补，而不是把 genshin 的模板搬进来。

### 4.6 `MysApi`（转发，但有一处行为对齐）

- `getUrl()` 把 `deviceId` **原样**传给 apiTool（与 genshin 一致）：需要大写的接口在 apiTool 内部自己 `toUpperCase`。此前 Axiu 在外层统一转大写，第三方子类（ZZZ / 星铁直接用 `data.deviceId` 拼请求）拿到的设备标识会变，属静默行为差异

---

## 5. Redis 键（与 genshin 共用）

| 键 | 用途 |
|---|---|
| `Yz:NoteUser:mainId:<qq>` | 子账号 → 主账号 |
| `Yz:genshin:mys:qq-uid:<qq>` | 原神 UID 绑定（miao 只读它） |
| `Yz:srJson:mys:qq-uid:<qq>` | 星铁 UID 绑定 |
| `Yz:genshin:gachaLog:url:<uid>` | 抽卡 authkey |
| `Yz:cache:<game>:<serv>-MM-DD` | DailyCache 当日缓存（`clearOutdatedData` 清理非今日） |

---

## 6. 回归

`test/compat-contract.test.mjs` 覆盖以下行为。

- 转发同一性（4 个模块）
- 方法表（NoteUser / MysUser / DailyCache 的 P0/P1 方法、getter、静态方法）
- base / User 的构造、`uidKey`、`user()`、渲染降级
- GachaLog 的路径、键、读写和合并。`checkUrl` 对外返回布尔值，`logUrl` 使用存储层的完整校验结果更新卡池或回复失败原因
- MysInfo 的静态入口与无绑定时的 `false`、`checkCode`（过码 / 错误码 / 来源记录）、`get()` 集成、公共 CK
- GsCfg 的默认值合并、缓存、同步角色名解析、`getBingCk` 形状
- P2：`User` 账号维护、`GachaLog` 统计与更新、`MysInfo` 公共 CK

**变异口径**（已实测转红）：`checkUrl` 不转布尔 → 2 条红；转发改成子类 → 1 条红；`getRole` 改 `async` → 3 条红；`deviceId` 转大写 → 1 条红；跳过过码 / CK 失效删 CK → 2 条红；`getPool` 恒取首个池 → 3 条红；`bingUid` 不登记 → 2 条红。

**覆盖自检**

| 契约级别 | 状态 |
|---|---|
| P0（8 模块 18 方法） | ✅ 全部实现并有断言（含 miao 依赖的 `MysInfo.checkCode`） |
| P1（类公开 API） | ✅ 除 `User` 的命令层方法与 `GachaLog` 统计外全部保留（含 `MysInfo.initCache/initPubCk/initUserCk`、`GsCfg` 的配置读取与 9 个废弃方法） |
| P2（渲染 / 统计 / 公共 CK / 迁移） | ✅ 统计（`GachaLog`）、账号维护（`User`）、公共 CK（`MysInfo.initPubCk` / `initUserCk` / `getBingCkUid`）已实现；⛔ 渲染层与旧数据迁移不做（见第 7 节）；⛔ 公共 CK 只供生态读取，Axiu 侧不提供写入命令（见第 7 节） |

---

## 7. 已知缺口 / 后续

| 缺口 | 说明 | 计划 |
|---|---|---|
| ~~B 层转发未落地~~ | 已落地：genshin `model/*.js` 改为 9 个转发桩、`apps/` 已删除、版本门（告警式）已加 | 2.11.0 完成 |
| 渲染层 | `renderImg` / `screenData` 仍抛错（理由见 4.5「决策 #7」） | 不做 |
| `User` 旧数据迁移 | `loadOldData*` / `loadOldUid` / `userAdmin` / `bindNoteUser` 显式未提供（返回 `false` + 告警） | 不做 |
| `GachaLog` 渲染字段 | `randData` / `screenData` / `luckPercent` 依赖渲染层，不提供 | 不做 |
| 公共 CK 命令入口 | `initPubCk` 已按 `mys.pubCk` 读取，但 Axiu 不提供 `#配置ck` / `#使用用户ck` 一类写入入口，该能力只对生态生效 | 先不做（2026-12-03 定，有需求再议） |
---

## 8. Genshin-Plugin 版本门与一键切换

B 层之后，只有 `AxiuCN/Genshin-Plugin` 的 `main`（模型转发门面）才和 Axiu 配套；通用版照样能跑，但特化能力不生效。启动层因此多了一个 `genshinGate` 任务。

**判定**（只看仓库身份，不看目录结构）：

| 情况 | 结果 |
|---|---|
| `plugins/genshin` 不存在 | 跳过（没装，提示无意义） |
| 无 `.git` | 不是 → 提示 |
| `origin` 归一化后 ≠ `axiucn/genshin-plugin` | 不是 → 提示 |
| 分支 ≠ `main`（含 detached HEAD） | 不是 → 提示 |
| 全中 | 是 → 写标记，不提示 |

**标记**：`data/genshin/verified.json`，三种来源共用同一个文件——启动检测确认（`detected`）、`#切换genshin` 成功（`switched`）、`#关闭genshin切换提示`（`muted`）。文件存在即跳过检测与提示，避免每次启动都跑 git。

**提示**：不是特化版时私聊 master，正文逐字取自维护者的 `.dsh/文案.md`（运行时用 `components/genshinNotice.js` 的常量，`.dsh/` 不入库）。同一进程只提示一次，真重启再提示；只发 master、不发群。

**`#切换genshin`**（master）：不 checkout / 不 pull，整目录备份后重新浅克隆。

```
plugins/genshin  →  plugins/genshin.bak/genshin   （备份，index.js 在第二层，不会被加载）
git clone --depth 1 --branch main https://github.com/AxiuCN/Genshin-Plugin.git plugins/.genshin.new
plugins/.genshin.new  →  plugins/genshin           （换位）
```

- 备份结构 `genshin.bak/genshin/` 是刻意的：框架只扫 `plugins/<目录>/index.js` 与 `plugins/<目录>/*.js` 这一层文件，子目录直接跳过，所以备份里的 `index.js` 不会被当插件加载。
- 失败一律回滚：克隆或换位出错时删临时目录、把备份移回原位，绝不留下空的 `plugins/genshin`。
- 已有 `genshin.bak/genshin` 时直接拒绝（不覆盖旧备份）。
- 切换后需重启 bot：已加载的模块不会因为磁盘变了而更新。

**命令**：`#切换genshin` / `#关闭genshin切换提示`，均 master。关闭提示后想恢复检测，删 `data/genshin/verified.json` 即可（不提供开启命令）。