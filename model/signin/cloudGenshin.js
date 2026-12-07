/**
 * 云原神签到（兼容入口）
 *
 * 通用实现见 model/signin/cloudGame.js —— 云原神与云绝区零共用同一套换票与判定，
 * 这里只固定 gameKey，避免调用方到处传参。参数来源见 cloudGame.js 的头注释。
 */
import { signCloudGame, buildComboTokenFor } from './cloudGame.js'

export {
  CLOUD_GAMES,
  resolveCloudGame,
  uuid4,
  randomHex,
  verifyForGame,
  webLogin,
  getWallet,
  getNotifications,
  parseDailyReward,
  cookieVariants,
  signCloudGame
} from './cloudGame.js'

/**
 * 组装云原神的 x-rpc-combo_token（ai=4;ci=1;bi=hk4e_cn）
 * @param {{openId: string, comboToken: string}} p
 * @returns {string}
 */
export function buildComboToken (p) {
  return buildComboTokenFor('genshin', p)
}

/**
 * 云原神签到
 * @param {{ck: string, stoken?: object|null, deviceId?: string, pace?: boolean}} p
 * @returns {Promise<object>}
 */
export function signCloudGenshin (p = {}) {
  return signCloudGame({ ...p, gameKey: 'genshin' })
}