import { gameAliasPattern } from './games.js'

/** 命令里可写的游戏名/别名（来自注册表，长的优先） */
const ALIAS_RE = gameAliasPattern()
/** #uid / #uidN */
const RE_UID = new RegExp(`^#(${ALIAS_RE})?uid(\\d*)$`, 'i')
/** #删除uidN / #删除ckN / #删除skN（兼容原版的空格/加号写法与「解绑」别名） */
const RE_DEL = new RegExp(`^#(${ALIAS_RE})?(删除|解绑)(uid|ck|sk|stoken)([\\s+]*\\d*)$`, 'i')
/** #绑定uid 123456789 / #绑定 123456789（数字位数放宽到 6~12 是为了给格式提示而不是静默） */
const RE_BIND = new RegExp(`^#(${ALIAS_RE})?绑定(uid)?[\\s+]*(\\d{6,12})$`, 'i')

const RE_CK = new RegExp(`^#(${ALIAS_RE})?(我的|查看)(ck|cookie)$`, 'i')
const RE_SK = new RegExp(`^#(${ALIAS_RE})?(我的|查看)(sk|stoken)$`, 'i')
const RE_CHECK = new RegExp(`^#(${ALIAS_RE})?检查\\s*c(oo)?k(ie)?\\s*(状态)?$`, 'i')

export const ACCOUNT_COMMANDS = [RE_UID, RE_DEL, RE_BIND, RE_CK, RE_SK, RE_CHECK]
export { RE_UID, RE_DEL, RE_BIND, RE_CK, RE_SK, RE_CHECK }
