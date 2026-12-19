import { z } from 'zod'
import {loreSlot,type LoreBook} from './lorebook'

const role = z.enum(['system', 'user', 'assistant'])
export type ModelMessage = { role: z.infer<typeof role>; content: string }
const marker = z.enum(['world_lore_before', 'world_lore_after', 'character_and_scene', 'gm_notes', 'chat_history', 'output_protocol'])
const placement = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('sequence') }),
  z.object({ kind: z.literal('in_chat'), depth: z.int().nonnegative(), order: z.int() }),
  z.object({ kind: z.literal('user_suffix') }),
])
const node = z.object({ id: z.string().min(1), title: z.string(), role, placement })
const sequenceNode = z.discriminatedUnion('kind', [
  node.extend({kind:z.literal('text'), text:z.string()}),
  node.extend({kind:z.literal('marker'), marker}),
])
export const presetRule = z.object({
  id:z.string().min(1), stage:z.enum(['Prompt-Only','Display-Only']), pattern:z.string(), flags:z.string(), replacement:z.string(),
})
export type PresetRule = z.infer<typeof presetRule>
export const nativePreset = z.object({
  schemaVersion:z.literal(1), presetId:z.string().min(1), codecRef:z.string().min(1),
  sequence:sequenceNode.array(), mergePolicy:z.enum(['none','merge_adjacent_role','system_then_user','single_user']).optional(),
  separator:z.string().optional(), wrappers:z.partialRecord(role,z.object({prefix:z.string(),suffix:z.string()})).optional(),
  assistantPrefill:z.string().optional(), rules:presetRule.array().optional(), generationProfileRef:z.string().optional(),
  uiDensity:z.enum(['stage','compact']).optional(),
})
export type NativePreset = z.infer<typeof nativePreset>
export type SequenceNode = z.infer<typeof sequenceNode>
const item = z.object({bookId:z.string().optional(), entryId:z.string().optional(), id:z.string(), title:z.string(), text:z.string(), role, turn:z.int().optional()})
export type AssemblyItem = z.infer<typeof item>
export const assemblyEntry = item.extend({
  kind:z.enum(['text','marker','current','tail']), marker:marker.optional(), placement,
  effectiveDepth:z.int().optional(), items:item.array().optional(),
})
export type AssemblyEntry = z.infer<typeof assemblyEntry>
export interface WriterAssembly {
  preset:NativePreset
  input:string
  history:(ModelMessage & {turn?:number})[]
  slots:Partial<Record<'character_and_scene'|'gm_notes', AssemblyItem[]>>
  loreBooks?:LoreBook[]
  tailLore?:readonly {bookId:string;entryId:string}[]
  format:string
}

function mergeAdjacent(messages:ModelMessage[], separator:string, onlyUser=false) {
  const result:ModelMessage[]=[]
  for (const message of messages) {
    const last=result.at(-1)
    if (last && last.role===message.role && (!onlyUser || last.role==='user')) last.content+=separator+message.content
    else result.push({...message})
  }
  return result
}

export function compileWriterPreset(assembly:WriterAssembly, protocol?:string) {
  const preset=nativePreset.parse(assembly.preset)
  const sequence=preset.sequence.map(n => n.kind==='marker' && (n.marker==='chat_history' || n.marker==='output_protocol')
    ? {...n, placement:{kind:'sequence'} as const} : n)
  const entries:AssemblyEntry[]=[]
  const relative={kind:'sequence'} as const
  const separator=preset.separator ?? '\n\n'
  const history=sequence.some(n=>n.kind==='marker' && n.marker==='chat_history') ? assembly.history : []
  const hasFormatSlot=sequence.some(n=>n.kind==='marker' && n.marker==='output_protocol')
  const injections=new Map<number,SequenceNode[]>()
  const tails=sequence.filter(n=>n.placement.kind==='user_suffix')
  for (const n of sequence) {
    if (n.placement.kind!=='in_chat') continue
    const index=Math.max(0,history.length-n.placement.depth)
    const bucket=injections.get(index) ?? []
    bucket.push(n)
    injections.set(index,bucket)
  }
  function slotItems(slot:'character_and_scene'|'gm_notes'|z.infer<typeof loreSlot>, role:ModelMessage['role']):AssemblyItem[] {
    if(slot==='world_lore_before'||slot==='world_lore_after')
      return (assembly.loreBooks ?? []).flatMap(book=>book.entries.flatMap(e=>
        e.slot===slot && e.active && e.content.trim() ? [{id:e.id,bookId:book.bookId,entryId:e.id,title:e.title,text:e.content,role}] : []))
    return (assembly.slots[slot] ?? []).map(i=>({...i,role}))
  }
  function expand(n:SequenceNode, effectiveDepth?:number) {
    if (n.kind==='text') {
      if(n.text.length) entries.push({...n,kind:'text',effectiveDepth})
    } else if(n.marker==='output_protocol') {
      entries.push({...n, text:assembly.format, effectiveDepth})
    } else if(n.marker!=='chat_history') {
      const items=slotItems(n.marker,n.role)
      entries.push({...n,text:'',items,effectiveDepth})
    }
  }
  let hasHistory=false
  function emitHistory(id:string,title:string, visible:boolean) {
    if (hasHistory) return
    hasHistory=true
    if(!hasFormatSlot) expand({id:'$format',title:'输出协议',kind:'marker',marker:'output_protocol',role:'system',placement:relative})
    let items:AssemblyItem[]=[]
    let start=0
    function flush() {
      if (items.length || (visible && !history.length)) {
        entries.push({id:id+'/'+start,title,kind:'marker',marker:'chat_history',placement:relative,role:'user',text:'',items})
      }
      items=[]
    }
    for(let i=0;i<=history.length;i++) {
      const bucket=injections.get(i)
      if (bucket) {
        if (items.length) flush()
        start=i
        const priority=(n:SequenceNode)=>n.placement.kind==='in_chat'?n.placement.order:0
        for (const n of bucket.sort((a,b)=>priority(a)-priority(b))) expand(n,history.length-i)
      }
      const h=history[i]
      if(h) items.push({id:id+'/'+i,title:h.role==='user'?'历史输入':'历史回复',role:h.role,text:h.content,turn:h.turn})
    }
    flush()
    entries.push({id:'$current',kind:'current',title:'当轮输入',text:assembly.input,role:'user',placement:relative})
    for(const n of tails) {
      if(n.kind==='text') entries.push({...n,kind:'tail',role:'user',effectiveDepth:0})
      else if(n.marker!=='chat_history' && n.marker!=='output_protocol') {
        const items=slotItems(n.marker,'user')
        entries.push({...n,kind:'tail',role:'user',text:items.map(i=>i.text).join(separator),items,effectiveDepth:0})
      }
    }
  }
  let hasFormat=false
  for(const n of sequence) {
    if(n.placement.kind!=='sequence') continue
    if(n.kind==='marker' && n.marker==='chat_history') emitHistory(n.id,n.title,true)
    else {
      if(n.kind==='marker' && n.marker==='output_protocol') {
        if(hasFormat) continue
        hasFormat=true
      }
      expand(n)
    }
  }
  if (!hasHistory) emitHistory('$history','对话历史',false)

  // Keep the original lore provenance on the deck when a turn-local activation moves to Depth 0.
  if (assembly.tailLore?.length) {
    const current=entries.findIndex(e=>e.kind==='current')
    const dynamic:AssemblyEntry[]=[]
    for (const entry of entries) {
      if (entry.kind==='tail' || !entry.items) continue
      const moved=entry.items.filter(item=>assembly.tailLore!.some(ref=>ref.bookId===item.bookId && ref.entryId===item.entryId))
      if (!moved.length) continue
      entry.items=entry.items.filter(item=>!moved.includes(item))
      dynamic.push({...entry,id:entry.id+'/current',kind:'tail',role:'user',effectiveDepth:0,placement:{kind:'user_suffix'},
        items:moved.map(item=>({...item,role:'user'})),text:moved.map(item=>item.text).join(separator)})
    }
    entries.splice(current+1,0,...dynamic)
  }
  const segments:ModelMessage[]=[]
  let prefixLength=0
  let prefix=true
  for(const e of entries) {
    if(e.kind==='tail') {
      const current=segments.at(-1)!
      if(e.text) current.content += separator+e.text
      continue
    }
    if(e.items && !e.items.length) continue
    const leading=e.role==='system' && e.placement.kind==='sequence' && (e.kind==='text'||e.marker==='output_protocol')
    prefix &&= leading
    for(const part of e.items ?? [e]) segments.push({role:part.role,content:part.text})
    if(prefix) prefixLength=segments.length
  }
  const policy=preset.mergePolicy ?? 'none'
  const wrap=(m:ModelMessage)=>{
    const w=preset.wrappers?.[m.role]
    return w ? w.prefix+m.content+w.suffix : m.content
  }
  let messages=segments
  if(policy==='merge_adjacent_role') messages=mergeAdjacent(segments,separator)
  if(policy==='single_user'||policy==='system_then_user') {
    const boundary=policy==='system_then_user'?prefixLength:0
    const system=segments.slice(0,boundary).filter(m=>m.content.trim()).map(wrap).join(separator)
    messages=system?[{role:'system',content:system}]:[]
    messages.push({role:'user',content:segments.slice(boundary).map(wrap).join(separator)})
  } else if(protocol==='google') {
    let leading=true
    messages=mergeAdjacent(messages.map(m=>{
      if(m.role!=='system') leading=false
      return !leading && m.role==='system' ? {...m,role:'user'} : m
    }),separator,true)
  }
  if(preset.assistantPrefill) messages=[...messages,{role:'assistant',content:preset.assistantPrefill}]
  return {entries,messages}
}

export function restoreWriterText(returnedText:string, prefill='') {
  return prefill && !returnedText.trimStart().startsWith(prefill.trim()) ? prefill+returnedText : returnedText
}
