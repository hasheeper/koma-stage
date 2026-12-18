import type { PlayerOrigin, PublicReply } from '@koma/protocol'

const methods = { free_text: '自由输入', option: '预设选项', action: '游戏操作', gesture: '手势' }
export function originLabel(origin?: PlayerOrigin) {
  return [origin?.channel?.label, origin?.method && methods[origin.method]].filter(Boolean).join(' · ')
}
export function replySource(reply: PublicReply) {
  if ('json' in reply) return JSON.stringify(reply.json, null, 2)
  return 'markdown' in reply ? reply.markdown : reply.text
}
export const scopeLabel = {agent:'Agent 回复', scene:'游戏场景'} as const
