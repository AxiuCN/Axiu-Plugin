export const helpCfg = {
  title: '#阿修帮助',
  subTitle: '阿修插件' // 版本号由 help.js 从 package.json 动态读取
}

/**
 * 主帮助图（所有人）
 *
 * 收口原则：只列「主路径」——别名、参数、低频子命令（#绑定uid / #删除uidN /
 * #检查ck状态 / 各游戏链接获取）不进主图，靠命令自己的回执引导。
 * 排行单独成板块：以后加玩法只往那两行的 title 里补后缀，不动结构。
 */
export const helpList = [
  {
    group: '账号与登录',
    list: [
      { title: '#扫码登录', desc: '扫码绑定米游社账号（stoken + CK）' },
      { title: '#云游戏扫码登录', desc: '云原神 / 云星铁 / 云绝区零授权' },
      { title: '#刷新ck', desc: '用已存 stoken 刷新失效的 cookie' },
      { title: '#删除ck #删除sk', desc: '解绑 cookie / stoken，可带序号' }
    ]
  },
  {
    group: '米游社签到',
    list: [
      { title: '#签到', desc: '立即签到当前账号' },
      { title: '#签到状态', desc: '查看绑定账号与签到开关' }
    ]
  },
  {
    group: '日常查询',
    list: [
      { title: '#体力 #树脂', desc: '树脂、委托、派遣、洞天宝钱' },
      { title: '#原石 #星琼', desc: '本月札记：获取、摩拉、来源占比' },
      { title: '#原石统计', desc: '近 12 个月汇总' },
      { title: '#探索 #宝箱 #成就', desc: '地图探索与收集进度' },
      { title: '#*%兑换码', desc: '原神 / 星铁 / 绝区零前瞻兑换码' },
      { title: '#兑换码使用 <码>', desc: '兑换（仅国际服）' }
    ]
  },
  {
    group: '抽卡记录',
    list: [
      { title: '#更新抽卡记录', desc: '官方接口增量更新（近 12 个月）' },
      { title: '#导入记录', desc: '导入 UIGF / SRGF（星铁用 *）' },
      { title: '#导出记录', desc: '导出 UIGF（可加 v2）' },
      { title: '#全部记录', desc: '各卡池汇总，含五星历史' },
      { title: '#记录帮助', desc: '获取、导入导出、查看的完整说明' }
    ]
  },
  {
    group: '终局挑战',
    list: [
      { title: '#深渊 #剧诗 #危战', desc: '原神：深境螺旋 / 幻想真境剧诗 / 幽境危战' },
      { title: '*末日 *虚构 *忘却 *仲裁', desc: '星铁：末日幻影 / 虚构叙事 / 混沌回忆 / 异相仲裁' }
    ]
  },
  {
    group: '排行榜',
    list: [
      { title: '#深渊排行 #剧诗排行 #危战排行', desc: '原神终局挑战排行' },
      { title: '*末日排行 *虚构排行 *忘却排行 *仲裁排行', desc: '星铁终局挑战排行' },
      { title: '#圣遗物总榜 #遗器总榜', desc: '本群圣遗物 / 遗器总榜（加「全局」查全群累计）' }
    ]
  },
  {
    group: '自动功能',
    list: [
      { title: '入群审核', desc: '申请备注答对自动放行' },
      { title: '米游社过码', desc: '验证码自动识别 / 手动打码' }
    ]
  }
]

/**
 * 主人帮助图（仅 master，由 #阿修帮助 追加发送）
 * 与主图同一套模板，只是分组内容不同。
 */
export const masterList = [
  {
    group: '签到管理',
    list: [
      { title: '#全部签到', desc: '立即为全部用户签到' },
      { title: '#凭证体检', desc: '查有凭据但已不在群、也不是好友的人' },
      { title: '#清理离群凭证 [QQ]', desc: '清理离群者凭据（回「确认清理」执行）' },
      { title: '#保留凭证 <QQ>', desc: '永不参与清理（另有 #取消保留凭证 / #保留凭证列表）' }
    ]
  },
  {
    group: '数据补录',
    list: [
      { title: '#原石任务 #星琼任务', desc: '补齐最近三个月札记快照' }
    ]
  },
  {
    group: '代发言',
    list: [
      { title: '#代@某人 内容', desc: '以对方身份代发言' }
    ]
  },
  {
    group: '排行维护',
    list: [
      { title: '#刷新…排行 / *刷新…排行', desc: '重建群排行缓存' }
    ]
  },
  {
    group: '版本切换',
    list: [
      { title: '#切换genshin', desc: '切换 genshin 插件版本' },
      { title: '#关闭genshin切换提示', desc: '关闭版本切换提示' }
    ]
  }
]

/** 记录帮助（#记录帮助 / #抽卡帮助）— 区块内容，行内允许 <span class="cmd"> 高亮命令 */
export const recordHelp = {
  title: '抽卡记录帮助',
  subTitle: '记录获取 · 导入导出 · 查看统计',
  blocks: [
    {
      title: '自动拉取（推荐）',
      tag: '推荐',
      lines: [
        '完成 <span class="cmd">#扫码登录</span> 绑定米游社账号后可直接更新，无需手动找链接',
        '<span class="cmd">#更新抽卡记录</span>　原神：官方接口增量更新（近 12 个月，5 分钟一次）',
        '<span class="cmd">#更新小助手抽卡记录</span>　原神：提瓦特小助手全历史导入',
        '<span class="cmd">*更新星铁抽卡记录</span>　星铁：官方小程序接口同步（五星与垫抽）',
      ]
    },
    {
      title: '导入 / 导出',
      lines: [
        '<span class="cmd">#导入记录</span>　先发命令，再发 UIGF / SRGF 文件或直链，与本地记录合并',
        '<span class="cmd">#导出记录</span>　导出 UIGF v4 文件；<span class="cmd">#导出记录 v2</span> 导出旧标准',
        '星铁命令把 # 换成 *；群聊需加「强制」，如 <span class="cmd">#强制导入记录</span>',
        '导入不覆盖本地已有记录，回执会列出各池新增条数',
      ]
    },
    {
      title: '查看与统计',
      lines: [
        '<span class="cmd">#角色记录</span>　<span class="cmd">#武器记录</span>　<span class="cmd">*光锥记录</span>　单池记录（需开启 miao 的抽卡分析）',
        '<span class="cmd">#角色统计</span>　<span class="cmd">#武器统计</span>　五星平均抽数、抽数分布（同上）',
        '<span class="cmd">#全部记录</span>　所有卡池汇总成一张图，含五星历史与序列',
      ]
    },
    {
      title: '说明',
      lines: [
        '官方接口有约 1 小时延迟，且最多只能取到最近 12 个月',
        '链接复制不完整（常见于超长链接）时，换个输入法重新复制即可',
        '星铁记录是「五星 + 垫抽」的近似序列，需要每抽明细时用 <span class="cmd">*导入记录</span> 导入完整文件',
      ]
    },
  ]
}
