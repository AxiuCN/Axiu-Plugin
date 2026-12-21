/** 米游社签到 Guoba Schema
 *
 *  签到已改为「用户有对应 CK 才签」，不再有 profile 注册与 Python 环境，
 *  面板只保留主配置（config/config.yaml → signin: 段）。
 */

export function getSchema () {
  return [
    { label: '米游社签到', component: 'SOFT_GROUP_BEGIN' },

    { label: '基础', component: 'Divider' },
    {
      field: 'signin.enable',
      label: '启用定时签到',
      bottomHelpMessage: '关闭后 cron 不再触发；#签到 / #全部签到 仍可手动使用',
      component: 'Switch'
    },
    {
      field: 'signin.schedule',
      label: '签到时间 (Cron)',
      bottomHelpMessage: '5 段（分 时 日 月 周）或 6 段（含秒）都认，默认 0 0 5 * * ? 表示每天 5:00；面板会给出下次触发说明',
      component: 'EasyCron',
      required: true,
      componentProps: { placeholder: '0 0 5 * * ?（秒 分 时 日 月 周）' }
    },

    { label: '游戏', component: 'Divider' },
    {
      field: 'signin.games.gs',
      label: '原神',
      bottomHelpMessage: '用户绑定了原神 CK 才会签',
      component: 'Switch'
    },
    {
      field: 'signin.games.sr',
      label: '星铁',
      component: 'Switch'
    },
    {
      field: 'signin.games.zzz',
      label: '绝区零',
      component: 'Switch'
    },
    {
      field: 'signin.games.bh3',
      label: '崩坏3',
      component: 'Switch'
    },
    {
      field: 'signin.games.bh2',
      label: '崩坏学园2',
      component: 'Switch'
    },
    {
      field: 'signin.games.wd',
      label: '未定事件簿',
      component: 'Switch'
    },
    {
      field: 'signin.games.pet',
      label: '星布谷地',
      component: 'Switch'
    },

    { label: '社区签到', component: 'Divider' },
    {
      field: 'signin.bbs.enable',
      label: '启用社区签到',
      bottomHelpMessage: '米游社讨论区版块签到，默认开启',
      component: 'Switch'
    },
    {
      field: 'signin.bbs.gids',
      label: '签到版块',
      bottomHelpMessage: '米游社讨论区的版块；默认 大别野 + 原神（配置文件里存成逗号串）',
      component: 'Select',
      componentProps: {
        mode: 'multiple',
        placeholder: '选择要签到的版块',
        options: [
          { label: '大别野 (5)', value: 5 },
          { label: '原神 (2)', value: 2 },
          { label: '崩坏3 (1)', value: 1 },
          { label: '星铁 (6)', value: 6 },
          { label: '绝区零 (8)', value: 8 }
        ]
      }
    },
    {
      field: 'signin.bbs.read',
      label: '看帖任务',
      bottomHelpMessage: '默认关闭；开启后按 readNum 阅读帖子',
      component: 'Switch'
    },
    {
      field: 'signin.bbs.readNum',
      label: '看帖次数',
      component: 'InputNumber',
      componentProps: { min: 1, max: 10, placeholder: '3' }
    },
    {
      field: 'signin.bbs.like',
      label: '点赞任务',
      bottomHelpMessage: '默认关闭；开启后按 likeNum 点赞',
      component: 'Switch'
    },
    {
      field: 'signin.bbs.likeNum',
      label: '点赞次数',
      component: 'InputNumber',
      componentProps: { min: 1, max: 10, placeholder: '5' }
    },
    {
      field: 'signin.bbs.cancelLike',
      label: '点赞后取消',
      bottomHelpMessage: '默认关闭；点赞任务开启时才会生效',
      component: 'Switch'
    },
    {
      field: 'signin.bbs.share',
      label: '分享任务',
      bottomHelpMessage: '默认关闭',
      component: 'Switch'
    },

    { label: '云游戏', component: 'Divider' },
    {
      field: 'signin.cloud.genshin',
      label: '云原神签到',
      bottomHelpMessage: '只签绑定了原神 CK 的账号；凭据用 v2 stoken 自动获取，失败才回落到 #云游戏扫码登陆',
      component: 'Switch'
    },
    {
      field: 'signin.cloud.zzz',
      label: '云绝区零签到',
      bottomHelpMessage: '只签绑定了绝区零 CK 的账号；每日 15 分钟，凭据同上',
      component: 'Switch'
    },

    { label: '通知', component: 'Divider' },
    {
      field: 'signin.scopeFilter',
      label: '只签在群/好友的用户',
      bottomHelpMessage: '开启后只签「机器人所在群的成员 + 全部好友」，已退群且不是好友的人跳过（凭据保留）；关掉按用户表全量签',
      component: 'Switch'
    },
    {
      field: 'signin.notifyGroup',
      label: '群通知',
      bottomHelpMessage: '自动签到完成后在 reportGroups 的群里发报告（失败用户能 @ 就 @）；关掉只发 master 私聊',
      component: 'Switch'
    },
    {
      field: 'signin.randomDelayMin',
      label: '随机延迟上限 (分钟)',
      bottomHelpMessage: '每次定时签到先在 0~N 分钟内随机等待，0 = 不延迟',
      component: 'InputNumber',
      componentProps: { min: 0, max: 720, placeholder: '0' }
    },
    {
      field: 'signin.resumeMissed',
      label: '启动时补跑',
      bottomHelpMessage: '插件启动时如果今天的定时签到已错过（重启 / 崩溃 / 更新），静默补跑一次：只写日志，不发通知与报告',
      component: 'Switch'
    },
    {
      field: 'signin.reportGroups',
      label: '报告群',
      bottomHelpMessage: '从机器人所在的群里选；留空则只发 master 私聊（配置文件里存成逗号串）',
      component: 'GSelectGroup',
      componentProps: { placeholder: '选择接收每日签到报告的群' }
    },
    {
      field: 'signin.captchaRetries',
      label: '过码重试次数',
      component: 'InputNumber',
      componentProps: { min: 0, max: 10, placeholder: '3' }
    },
    {
      field: 'signin.pace',
      label: '按官方节奏签到',
      bottomHelpMessage: '每个 UID / 版块之间等 2-8 秒、过码重放前等 6-15 秒（同 MihoyoBBSTools）；关掉会快很多但更容易触发风控',
      component: 'Switch'
    }
  ]
}