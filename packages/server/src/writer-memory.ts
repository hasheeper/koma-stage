import type {MemoryEvidence, WriterPreset, SequenceNode} from '@koma/protocol'
import {estimateTokens, memoryBudget, queryHint} from '@koma/protocol/state-vfs'

export function writerMemory(preset:WriterPreset,candidates:MemoryEvidence[],note?:string) {
  const extra:SequenceNode[]=[]
  const add=(id:string,title:string,text:string)=>extra.push({id,title,kind:'text',text,role:'user',placement:{kind:'user_suffix'}})
  const usage=preset.memoryUsage
  let left=memoryBudget.history-(usage?.history ?? 0)
  const selected:MemoryEvidence[]=[]
  for (const item of candidates) {
    if (selected.length>=2) break
    const cost=estimateTokens(item.text+'\n\n')
    if (cost>left) continue
    selected.push(item)
    left-=cost
  }
  if (note || selected.length) {
    const header=note ? '查证结果 · '+note+' 本轮直接交付正文。' : '与此刻相连的旧事（备查）'
    add('memory-evidence','本轮旧事',[header,...selected.map(s=>s.text)].join('\n\n'))
  }
  const sequence=[...preset.preset.sequence]
  const anchor=sequence.findLastIndex(n=>n.placement.kind==='user_suffix' && n.kind==='text')
  if (!note && preset.askGM) {
    const hint=queryHint(preset.askGM)
    const tail=sequence[anchor]
    if (tail?.kind==='text') sequence[anchor]={...tail,text:hint+'\n'+tail.text}
    else add('memory-query','交付约定',hint)
  }
  sequence.splice(anchor<0 ? sequence.length : anchor,0,...extra)
  return {
    ...preset,preset:{...preset.preset,sequence},
    sources:selected.map(({text,...ref})=>ref),
    memoryUsage:usage && {...usage,history:memoryBudget.history-left},
  }
}
