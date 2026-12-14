import { estimateTokens } from '@koma/protocol/state-vfs'
export function textMeasure(text:string) {
  const count=Array.from(text).length
  const tokens=estimateTokens(text)
  return count.toLocaleString('zh-CN')+' 字（约 '+tokens.toLocaleString('zh-CN')+' tok）'
}
