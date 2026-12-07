/**
 * 体力页的数据整形 —— 从 genshin `model/note.js` 的 `noteData()` / `noteSr()` 移植。
 *
 * 模板（`resources/html/player/daily-note-gs|sr.html`）是原版搬过来的，字段名与语义必须与模板逐一对齐；
 * 自己另设计一套结构只会让页面走样，所以这里按原实现一行行搬。
 * 时间文案（今天/明天、时分）沿用原口径（本机时区）——与 genshin 输出一致优先。
 */
import moment from 'moment'
import lodash from 'lodash'
import { randomSrFace, srFaceById } from '../../components/miaoAssets.js'

/** 星期名（与原版一致） */
const WEEK = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']

/**
 * 原神体力页
 * @param {string} uid 角色 UID
 * @param {object} data dailyNote 的 data
 * @returns {object} 模板字段
 */
export function noteViewGs (uid, data = {}) {
  const nowDay = moment().date()
  const nowUnix = Number(moment().format('X'))

  let resinMaxTime = ''
  if (data.resin_recovery_time > 0) {
    const maxDate = moment.unix(nowUnix + Number(data.resin_recovery_time))
    const hm = maxDate.format('HH:mm')
    resinMaxTime = maxDate.date() !== nowDay ? ('明天 ' + hm) : (' ' + hm)
  }

  let remainedTime = ''
  if (Array.isArray(data.expeditions) && data.expeditions.length >= 1) {
    const min = lodash.min(lodash.map(data.expeditions, 'remained_time')) || 0
    if (min > 0) {
      const date = moment.unix(nowUnix + Number(min))
      const hm = date.format('HH:mm')
      remainedTime = date.date() !== nowDay ? ('明天 ' + hm) : (' ' + hm)
    } else {
      remainedTime = 0
    }
  }

  let coinTime = ''
  if (data.home_coin_recovery_time > 0) {
    const coinDay = Math.floor(data.home_coin_recovery_time / 3600 / 24)
    const coinHour = Math.floor((data.home_coin_recovery_time / 3600) % 24)
    const coinMin = Math.floor((data.home_coin_recovery_time / 60) % 60)
    if (coinDay > 0) {
      coinTime = coinDay + '天' + coinHour + '小时' + coinMin + '分钟'
    } else {
      const coinDate = moment.unix(nowUnix + Number(data.home_coin_recovery_time))
      coinTime = coinDate.date() !== nowDay ? ('明天 ' + coinDate.format('HH:mm')) : coinDate.format('HH:mm')
    }
  }

  // 参量质变仪：模板读 transformer.reached 与 recovery_time 文案
  const transformer = data.transformer ? lodash.cloneDeep(data.transformer) : null
  if (transformer && transformer.obtained) {
    const rt = transformer.recovery_time || {}
    transformer.reached = rt.reached
    let text = ''
    if (rt.Day > 0) text += rt.Day + '天'
    if (rt.Hour > 0) text += rt.Hour + '小时'
    if (rt.Minute > 0) text += rt.Minute + '分钟'
    transformer.recovery_time = text
  }

  return {
    ...data,
    // uid / saveId 必须放在 `...data` 之后：接口这几版开始返回 `uid`（旧的没这个字段），
    // 而它现在可能是空串——放在前面就会被覆盖成空，页面 ID 栏跟着空掉。
    uid: String(uid),
    saveId: String(uid),
    resinMaxTime,
    remainedTime,
    coinTime,
    day: moment().format('MM-DD HH:mm') + ' ' + WEEK[moment().day()],
    transformer
  }
}

/**
 * 星铁体力页
 * @param {string} uid 角色 UID
 * @param {object} data dailyNote 的 data
 * @param {{nickname?: string, level?: string|number, icon?: string}} extra 昵称/等级/头像
 * @returns {object} 模板字段
 */
export function noteViewSr (uid, data = {}, extra = {}) {
  const nowDay = moment().date()

  let resinMaxTime = ''
  if (data.stamina_recover_time > 0) {
    const d = moment.duration(data.stamina_recover_time, 'seconds')
    const day = Math.floor(d.asDays())
    const hours = d.hours()
    const minutes = d.minutes()
    const seconds = d.seconds()
    const parts = []
    if (day > 0) parts.push(day + '天')
    if (hours > 0) parts.push(hours + '小时')
    if (minutes > 0) parts.push(minutes + '分钟')
    if (seconds > 0) parts.push(seconds + '秒')
    resinMaxTime = parts.join('') || '不到1秒'
    if (day > 0 || hours > 0 || seconds > 0) {
      const date = new Date(Date.now() + (3600 * hours + 60 * minutes + seconds) * 1000)
      const str = (date.getDate() - new Date().getDate() === 0) ? '今日' : '明日'
      const hh = String(date.getHours()).padStart(2, '0')
      const mm = String(date.getMinutes()).padStart(2, '0')
      resinMaxTime += ' | [' + str + ']' + hh + ':' + mm
    }
  }

  const expeditions = (data.expeditions || []).map(item => {
    const d = moment.duration(item.remaining_time, 'seconds')
    const day = Math.floor(d.asDays())
    const dateTime = [day + '天', d.hours() + '时', d.minutes() + '分']
      .filter(v => !['0天', '0时', '0分'].includes(v)).join('')
    // 接口给的是角色 id（1001 之类），原版直接当图片地址用会出破图；
    // 数字 id 换成 miao 的角色头像，换不到的一律落回占位图「派遣头像」
    const list = Array.isArray(item.avatars) ? item.avatars : []
    const avatars = list.map(v => (/^\d+$/.test(String(v)) ? (srFaceById(v) || '派遣头像') : String(v)))
    if (avatars.length === 1) avatars.push('派遣头像')
    return {
      ...item,
      dateTime,
      bfTime: ((72000 - item.remaining_time) / 72000) * 100 + '%',
      avatars
    }
  })

  return {
    ...data,
    // 同原神页：接口返回的 uid 可能是空串，显式 uid 必须后写
    uid: String(uid),
    saveId: String(uid),
    nickname: extra.nickname || '',
    level: extra.level || '',
    icon: extra.icon || randomSrFace(),
    nowDay: moment().format('YYYY年MM月DD日'),
    day: WEEK[moment().day()],
    resinMaxTime,
    bfStamina: (data.current_stamina / data.max_stamina) * 100 + '%',
    expeditions
  }
}