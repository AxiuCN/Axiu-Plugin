/**
 * Axiu-Plugin 的公共 CI 形态
 *
 * 契约见 https://github.com/AxiuCN/Yunzai-Plugin-CI/blob/main/docs/契约.md 。
 * 公共侧只提供环境与协议对端，业务断言全部在 test/e2e/ 里。
 */
export default {
  schema: 1,
  plugin: { dir: '.' },
  // 生产部署里两个插件都在场：miao 被 apps/challenge.js 的 gsQuery 顶层静态 import，
  // genshin 提供生产同源的 #记录帮助 / #uid 等命令，用来验证真实框架下的优先级。
  // ref 显式写死：三个仓库的「默认分支」与实际活跃分支并不一致——
  // Genshin-Plugin 默认 master 停在 2026-11-03，活跃分支是 main；miao-plugin 活跃分支就是 master。
  // 省掉 ref 会取默认分支，genshin 会拿到一个月前的旧代码。
  companions: [
    { repo: 'https://github.com/AxiuCN/Genshin-Plugin', ref: 'main', dir: 'genshin' },
    { repo: 'https://github.com/yoimiya-kokomi/miao-plugin', ref: 'master', dir: 'miao-plugin' },
    { repo: 'https://github.com/AxiuCN/Atlas-Plugin', ref: 'master', dir: 'Atlas-Plugin' },
  ],
  framework: { ref: null },
  fixtures: [],
  identity: {
    selfId: '10000001',
    masterId: '10000002',
    groups: [{
      id: '200000001',
      name: 'CI 测试群',
      members: [
        { id: '10000002', nickname: '主人', role: 'owner' },
        { id: '10000003', nickname: '测试用户', role: 'member' },
        { id: '10000004', nickname: '已绑定用户', role: 'member' },
      ],
    }],
    friends: [{ id: '10000003', nickname: '测试用户' }],
  },
  e2e: {
    dirs: ['test/e2e'],
    // 出图要等 Chrome 冷启动；单次等待给足，避免两平台抖动
    timeouts: { scenario: 120000, expect: 30000 },
  },
}