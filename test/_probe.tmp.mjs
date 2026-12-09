
import { installFrameworkStubs } from './_helper.mjs'
installFrameworkStubs()
const { Player } = await import('../../miao-plugin/models/index.js')
for (const uid of ['100000001', '100000002', '239686321', '999999999']) {
  try {
    const p = Player.create(uid, 'gs')
    console.log(uid, '→', p ? JSON.stringify({ name: p.name, level: p.level, face: p.face, hasProfile: p.hasProfile, imgs: p.faceImgs }) : 'null')
  } catch (e) {
    console.log(uid, '→ 抛错:', e.message)
  }
}
