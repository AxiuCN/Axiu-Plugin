/** 05 · #删除uid 的入参守卫
 *
 * 不带序号 → 要求带序号；序号不存在 → 明确拒绝。两条都必须走完本地判断再返回，
 * 不能真的去删库（CI 里库是空的，如果守卫失效会直接抛错）。
 */
import { GROUP, MEMBER, assertText } from './_helper.mjs'

export const meta = { name: '删除uid-入参守卫' }

export default async function ({ peer }) {
  await peer.sendGroupMessage({ group: GROUP, user: MEMBER, text: '#删除uid' })
  const noIndex = await peer.expectGroupReply({ group: GROUP })
  assertText(noIndex, '请带上序号', '#删除uid 不带序号必须要求补序号')

  await peer.sendGroupMessage({ group: GROUP, user: MEMBER, text: '#删除uid1' })
  const noRow = await peer.expectGroupReply({ group: GROUP })
  assertText(noRow, '序号不存在', '序号不存在时必须明确拒绝')
}
