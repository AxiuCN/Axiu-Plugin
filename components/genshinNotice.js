/**
 * 启动时的 genshin 版本提示文案 —— **逐字来自 `.dsh/文案.md`，不要改**
 *
 * 该文件不入库（.dsh/ 被忽略），所以运行时用这里的常量；改文案时两处一起改。
 * 反斜杠按字面输出（\plugins\genshin.bak），别被当成转义。
 */
export const GENSHIN_SWITCH_NOTICE = `[Axiu-Plugin] 当前 Genshin-Plugin 不是 AxiuCN/Genshin-Plugin 的 main

不换也能跑，只是这些「阿修特化」能力不会生效：
· genshin 原生链路加固
· Cookie 失效自动刷新
· genshin 原生命令归属统一
· Atlas-Plugin 的角色别名扩展（假如你有装）

⚠ 提示
· 如果你使用其他定制版genshin，他可能本身功能就很强大，切换到我们的分支可能会丢失它原有的特性，谨慎选择是否切换。
· 切换后不再提供抽卡模拟、充值记录和公告，原 config 目录会一同迁移。
· 切换会把整个目录备份到 \\plugins\\genshin.bak

· 切到阿修特化版，请发送：#切换genshin（备份 + 重新拉取，完成后请重启 bot）
· 本条消息在bot每次启动时都会发送，为了避免骚扰，决定不切换阿修特化版请发送：#关闭genshin切换提示`
