export const helpCfg = {
  title: '#阿修帮助',
  subTitle: '阿修插件' // 版本号由 help.js 从 package.json 动态读取
}

export const helpList = [
  {
    group: '扫码登录',
    list: [
      { title: '#扫码登录', desc: '扫码绑定米游社账号（stoken+CK）' },
      { title: '#刷新ck', desc: '用已存 stoken 刷新失效的 cookie' },
    ]
  },
  {
    group: '米游社签到',
    list: [
      { title: '#注册自动签到', desc: '绑定 stoken 并开启自动签到' },
      { title: '#签到', desc: '立即执行当前账号签到' },
      { title: '#签到状态', desc: '查看绑定账号数与签到开关' },
      { title: '#刷新自动签到', desc: '用 stoken 刷新 cookie 保证定时签到' },
      { title: '#删除签到', desc: '删除当前账号的签到配置（需重新注册）' },
      { title: '#删除sk', desc: '删除当前账号的 stoken（需重新扫码绑定）' },
      { title: '#注册本群签到', desc: '为群内绑定成员注册签到（群主/管理员）' },
    ]
  },
  {
    group: '签到管理（仅主人）',
    auth: 'master',
    list: [
      { title: '#初始化签到环境', desc: '检查 Python、安装依赖、拉取签到引擎' },
      { title: '#注册所有群签到', desc: '为机器人所在全部群成员注册签到' },
      { title: '#签到名单列表', desc: '列出所有已注册用户' },
      { title: '#全部签到', desc: '立即为全部注册用户执行签到' },
    ]
  },
  {
    group: '抽卡记录',
    list: [
      { title: '#更新抽卡记录', desc: '米游社官方接口增量更新（近12个月）' },
      { title: '#更新小助手抽卡记录', desc: '导入提瓦特小助手全历史抽卡数据' },
      { title: '#获取抽卡链接', desc: '生成米游社抽卡链接（仅私聊）' },
      { title: '*更新星铁抽卡记录', desc: '官方接口全量更新星铁跃迁记录' },
      { title: '*获取星铁抽卡链接', desc: '生成星铁跃迁链接（仅私聊）' },
      { title: '#导入记录', desc: '导入 UIGF / SRGF 记录文件（星铁用 *导入记录）' },
      { title: '#导出记录', desc: '导出 UIGF 记录文件，可加 v2 导出旧标准' },
      { title: '#记录帮助', desc: '记录获取、导入导出与查看命令说明' },
      { title: '#全部记录', desc: '按卡池汇总，一池一卡（含五星历史）' },
    ]
  },
  {
    group: '兑换码',
    list: [
      { title: '#兑换码', desc: '当期前瞻直播兑换码（星铁用 *兑换码）' },
      { title: '#兑换码使用 <码>', desc: '兑换（仅国际服 UID）' },
    ]
  },
  {
    group: '原神终局挑战',
    list: [
      { title: '#深渊 #深境螺旋', desc: '深境螺旋当期战绩' },
      { title: '#剧诗 #幻想真境剧诗', desc: '幻想真境剧诗当期战绩' },
      { title: '#危战 #幽境危战 #危战多人', desc: '幽境危战·单人 / 多人战绩' },
    ]
  },
  {
    group: '星铁终局挑战',
    list: [
      { title: '*末日 *末日幻影', desc: '末日幻影战绩' },
      { title: '*虚构 *虚构叙事', desc: '虚构叙事战绩' },
      { title: '*忘却 *混沌回忆', desc: '混沌回忆战绩' },
      { title: '*仲裁 *异相仲裁', desc: '异相仲裁战绩' },
      { title: '*深渊', desc: '三深渊（末日+虚构+忘却）战绩' },
    ]
  },
  {
    group: '终局挑战排行',
    list: [
      { title: '#深渊排名 #深境螺旋排行', desc: '深境螺旋当期排行' },
      { title: '#剧诗排行 #幻想真境剧诗排行', desc: '幻想真境剧诗当期排行' },
      { title: '#危战排行 #幽境危战排行 #危战多人排行', desc: '幽境危战·单人 / 多人排行' },
      { title: '*末日排行 *末日幻影排行', desc: '末日幻影排行' },
      { title: '*虚构排行 *虚构叙事排行', desc: '虚构叙事排行' },
      { title: '*忘却排行 *混沌回忆排行', desc: '混沌回忆排行' },
      { title: '*仲裁排行 *异相仲裁排行', desc: '异相仲裁排行' },
    ]
  },
  {
    group: '代发言',
    auth: 'master',
    list: [
      { title: '#代@某人 内容', desc: '以对方身份代发言（仅主人）' },
    ]
  },
  {
    group: '自动功能',
    list: [
      { title: '入群审核', desc: '申请备注答对自动放行' },
      { title: '米游社过码', desc: '验证码自动识别 / 手动打码' },
    ]
  },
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
