# MihoyoBBSTools（已退役）

> [!IMPORTANT]
> **本项目已停止使用并归档，Axiu-Plugin 2.10.0 起签到改为 JS 自实现，不再依赖 Python。**
>
> 子模块已从 `.gitmodules` 移除；本目录只保留这份说明。

## 为什么退役

| 旧方案（MihoyoBBSTools） | 新方案（插件自带） |
|---|---|
| Python 子模块 + 独立 config（`{qq}_n.yaml`，含 cookie/stoken 明文） | 直接读框架用户库里的 CK，不落凭据副本 |
| 签到范围靠"注册"生成配置，用户要发 `#注册自动签到` | 有 CK 就签，没有就跳过 |
| 失败靠文本标记猜（`本次签到失败` 等） | 直接看 retcode（`0` / `-5003` / `10001` / `1034`） |
| 过码靠文件 IPC 桥接 Python | 直接走插件自己的过码链路 |
| 云游戏 token 要手工抓包 | `stoken → combo_token` 现换 |

## 老用户升级须知

1. `git pull` **不会**删除子模块的工作目录（它带自己的 `.git`，对主仓库是未跟踪内容），旧代码与旧配置会留在磁盘上。
2. 插件启动时会自动清理：删掉 `tool/MihoyoBBSTools/MihoyoBBSTools/` 工作目录、从 `.git/config` 摘掉残留的 `submodule.tool/MihoyoBBSTools/…` 段、并删除 `.git/modules/tool/MihoyoBBSTools/`。**只处理这个退役路径**，不动其它子模块。
3. 该清理是**临时机制**（2.10.0 引入，计划 2026-12-31 后删除），逻辑在 `modules/startup/tasks/legacyCleanup.js` 的 `pruneRetiredSubmodules()`（启动层任务 `legacyCleanup`）。
4. 旧的 `config/MihoyoBBSTools_config.yaml`（含 cookie/stoken 副本）随本次升级**一并删除、不做备份**——凭据本身还在框架用户库与 stoken 目录里，签到不再需要副本。
5. 签到改为 `#签到`（有 CK 即签），不再需要任何注册命令。
