// ASK's local estimate counts a wide CJK character as one token and four other characters as one.
const wide=/[ᄀ-ᇿ⺀-꓏가-힯豈-﫿＀-￯]/gu
export function textMeasure(text:string) {
  const count=Array.from(text).length
  const cjk=text.match(wide)?.length ?? 0
  const tokens=Math.ceil(cjk+(count-cjk)/4)
  return count.toLocaleString('zh-CN')+' 字（约 '+tokens.toLocaleString('zh-CN')+' tok）'
}
