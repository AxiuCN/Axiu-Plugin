import { account } from './_account.mjs'

export const meta = { name: '不存在的分区序号不能触发删除' }

export default async function ({ peer }) {
  await account(peer, '￥解绑uid+2', '崩坏学园2分区序号不存在')
  await account(peer, '&删除sk1', '未定事件簿分区序号不存在')
  await account(peer, '&删除sk+', '序号从 1 开始')
  await account(peer, '￥解绑stoken++1', '序号从 1 开始')
}
