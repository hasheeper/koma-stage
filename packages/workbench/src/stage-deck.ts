import type {AssemblyEntry, StageDeck, WriterPage} from '@koma/protocol'
import {object, type Turn} from './stream'
import {messageText, writerMessages} from './writer-evidence'

export type DeckPart = 'order' | 'lore' | 'injections'
export type RuleField = [label:string, value:string]
type RowKind = 'prompt' | 'world' | 'history' | 'note' | 'current' | 'tail' | 'message' | 'field' | 'scene'
export interface DeckRow {
  id:string
  kind:RowKind
  placement?:AssemblyEntry['placement']['kind']
  turn?:number
  title:string
  tag?:string
  text:string
  fields:RuleField[]
  dot?:'enabled'|'new'
  excerpt?:string
  children?:DeckRow[]
  mounts?:DeckRow[]
  wire?:{index:number; message:Record<string,unknown>}[]
}
const length = (s:string) => Array.from(s).length
export const rowSize = (row:DeckRow) => row.children
  ? row.children.reduce((n,child)=>n+length(child.text),0)
  : length(row.text)
const roleTag = (role:string) => role==='system' ? 'SYS' : role==='assistant' ? 'ASST' : role.toUpperCase()
const fieldText = (v:unknown) => typeof v==='string' ? v : JSON.stringify(v,null,2)
function parse(text:string):unknown {
  try { return JSON.parse(text) } catch { return undefined }
}
function unique(indices:number[]) {return indices.length===1 ? indices[0] : -1}
function declaredDepth(placement:string) {
  const value=object(parse(placement)).fromTail
  return typeof value==='number' && Number.isSafeInteger(value) && value>=0 ? value : undefined
}

function messageRecord(raw:Record<string,unknown>,index:number) {
  const parts=raw.content
  const plain=typeof parts==='string' || (Array.isArray(parts) && parts.every(p=>object(p).type==='text' && typeof object(p).text==='string'))
  const text=plain ? messageText(parts) : JSON.stringify(parts,null,2) ?? ''
  return {raw,index,text,role:String(raw.role),parsed:plain ? parse(text) : undefined,plain}
}
type Message = ReturnType<typeof messageRecord>
const address = (m:Message):RuleField => ['实发消息','#'+(m.index+1)]
const evidence = (m:Message) => [{index:m.index,message:m.raw}]

/** Attribute a past message to a specific round only when its complete recorded text agrees. */
function historyRound(m:Message, prior:readonly Turn[]) {
  if (!m.plain) return
  const matches=prior.filter(t=>{
    if (m.role==='user') return !!t.question && t.origin?.method!=='action' && t.question===m.text
    if (m.role!=='assistant') return false
    const blocks=t.pages.flatMap(p=>p.blocks)
    if (Array.isArray(m.parsed)) {
      const beats=m.parsed
      return blocks.length>0 && beats.length===blocks.length && blocks.every((b,i)=>{
        const beat=object(beats[i])
        return beat.text===b.text && (!b.speaker || beat.speaker===b.speaker)
      })
    }
    return blocks.length===1 && blocks[0].text===m.text
  })
  return matches.length===1 ? matches[0].zone?.zoneTurn : undefined
}

function rangeLabel(values:(number|undefined)[]) {
  if (!values.length || values.some((n,i)=>n===undefined || (i>0 && (n<values[i-1]! || n>values[i-1]!+1)))) return
  const first=values[0],last=values.at(-1)
  return first===last ? '第 '+first+' 轮' : '第 '+first+'–'+last+' 轮'
}

function nativeRows(entries:AssemblyEntry[],round?:number,books?:WriterPage['loreBooks']):Record<DeckPart,DeckRow[]> {
  const order:DeckRow[]=[], lore:DeckRow[]=[], injections:DeckRow[]=[]
  for (const [index,e] of entries.entries()) {
    const id='entry/'+index+'/'+e.id
    const p=e.placement
    const fields:RuleField[]=[['位置',{sequence:'按序排列',in_chat:'历史内',user_suffix:'当轮输入末尾'}[p.kind]],['角色',roleTag(e.role)]]
    if(p.kind==='in_chat') {
      fields.push(['深度','@D'+p.depth],['同层顺序',String(p.order)])
      if(e.effectiveDepth!==undefined && e.effectiveDepth!==p.depth) fields.push(['实际深度','@D'+e.effectiveDepth])
    }
    const notes=e.marker==='gm_notes', world=e.marker==='world_lore_before'||e.marker==='world_lore_after'
    const role=roleTag(e.role)
    const tag=p.kind==='sequence'?role:p.kind==='user_suffix'?'@D0 · USER':'@D'+(e.effectiveDepth ?? p.depth)+' · '+(notes?'GM场记':role)
    const kind:RowKind=e.kind==='tail'?'tail':world?'world':notes?'note':e.marker==='character_and_scene'?'scene':
      e.marker==='chat_history'?'history':e.kind==='current'?'current':'prompt'
    if(world && books) {
      fields.splice(0,fields.length,['所属插槽',e.marker==='world_lore_before'?'角色设定前':'角色设定后'],['消息角色',role])
      if(p.kind==='in_chat') fields.push([e.effectiveDepth===undefined?'声明深度':'实际深度','@D'+(e.effectiveDepth ?? p.depth)])
      if(p.kind==='user_suffix') fields.push(['挂载','当轮输入末尾'])
    }
    const children=e.items?.map((i,j):DeckRow=>({
      id:id+'/'+j,kind:notes?'note':world?'field':'message',title:i.title,tag:notes?tag:roleTag(i.role),
      text:i.text,turn:i.turn,dot:notes && i.turn===round?'new':undefined,
      fields:world && books && i.bookId ? [...fields,['所属书目',books.find(b=>b.bookId===i.bookId)?.name ?? i.bookId]] : [...fields.filter(([key])=>key!=='角色'),['角色',roleTag(i.role)],...(i.turn===undefined?[]:[['轮次',String(i.turn)] as RuleField])],
    }))
    if(world && children) lore.push(...children)
    if(notes && children) injections.push(...children)
    const row:DeckRow={id,kind,placement:p.kind,title:e.title,text:e.text,fields,children,tag:children && p.kind==='sequence'?undefined:tag,
      dot:kind==='prompt'?'enabled':undefined,excerpt:kind==='history'?rangeLabel((e.items ?? []).map(i=>i.turn)):undefined}
    const previous=order.at(-1)
    if(kind==='tail' && previous?.kind==='current') (previous.mounts ??= []).push(row)
    else order.push(row)
  }
  return {order,lore,injections}
}

export function deckRows(turn:Turn,page:WriterPage,scene:readonly Turn[]=[]):Record<DeckPart,DeckRow[]> {
  if(page.entries) return nativeRows(page.entries,turn.zone?.zoneTurn,page.loreBooks)
  const messages=writerMessages(turn,page,'writer').map(messageRecord)
  const deck:StageDeck=page.deck ?? {layers:[],lore:[],injections:[]}
  const rows=new Map<number,DeckRow>()
  const historyIndices=new Set<number>()
  const deepRows=new Map<number,{row:DeckRow; role:string; note:boolean; declared?:number}>()
  const active=deck.layers.filter(l=>l.enabled && l.template)
  const prefix=active.filter(l=>l.placement==='system-prefix')
  const tails=active.filter(l=>l.placement==='current-user-suffix')
  const available=(test:(m:Message)=>boolean)=>messages.filter(m=>!rows.has(m.index) && m.plain && test(m)).map(m=>m.index)
  let complete=!!page.deck

  // The current input and all suffixes share ONE user message. Match the entire suffix at its end.
  const last=messages.at(-1)
  if (last?.role==='user' && (page.deck || (last.plain && !!turn.question && last.text===turn.question))) {
    const suffix=tails.map(l=>l.template).join('\n\n')
    const joined=!!suffix && last.plain && (last.text===suffix || last.text.endsWith('\n\n'+suffix))
    const text=joined ? last.text.slice(0,Math.max(0,last.text.length-suffix.length-2)) : last.text
    if (tails.length && !joined) complete=false
    rows.set(last.index,{kind:'current',id:'current',title:'当轮输入',tag:'USER',text,
      fields:[address(last),['role','user']],wire:evidence(last),
      mounts:joined ? tails.map((l,i)=>({kind:'tail',id:'tail-'+i,title:l.label,tag:'@D0 · USER',
        text:l.template,fields:[['placement',l.placement],['挂载','同一条 User 消息的末尾'],address(last)]})) : undefined})
  } else if (tails.length) complete=false

  for (const [i,l] of active.entries()) {
    if (l.placement==='current-user-suffix') continue
    const order=prefix.indexOf(l)
    const candidates=available(m=>m.role===l.role && m.text===l.template)
    const index=order>=0 && candidates.includes(order) ? order : unique(candidates)
    if (index<0) {complete=false;continue}
    const role=messages[index].role
    const row:DeckRow={kind:'prompt',id:'layer-'+i,title:l.label,tag:roleTag(role),text:l.template,
      dot:'enabled',fields:[['placement',l.placement==='[object Object]' ? '未留存' : l.placement],['role',role],address(messages[index])],wire:evidence(messages[index])}
    rows.set(index,row)
    if (order<0) deepRows.set(index,{row,role,note:false,declared:declaredDepth(l.placement)})
  }

  const byMessage=new Map<number,Map<string,DeckRow>>()
  const lore=deck.lore.map((entry,i):DeckRow=>{
    const index=unique(available(m=>{
      const values=object(m.parsed)
      return Object.hasOwn(values,entry.id) && fieldText(values[entry.id])===entry.text
    }))
    const row:DeckRow={kind:'field',id:'lore-'+i,title:entry.label,text:entry.text,
      fields:[['投影字段',entry.id]],dot:'enabled'}
    if (index<0) {complete=false;row.fields.push(['实发位置','无法核对']);return row}
    const m=messages[index]
    row.fields.push(address(m),['role',m.role])
    const fields=byMessage.get(index) ?? new Map()
    fields.set(entry.id,row)
    byMessage.set(index,fields)
    return row
  })
  for (const [index,fields] of byMessage) {
    const m=messages[index]
    const children=Object.keys(object(m.parsed)).flatMap(key=>fields.get(key) ?? [])
    rows.set(index,{kind:'world',id:'world-'+index,title:'世界书',excerpt:'本轮激活',text:'',children,
      fields:[address(m),['role',m.role]],wire:evidence(m)})
  }

  const injections=deck.injections.map((note,i):DeckRow=>({
    kind:'note',id:'note-'+i,title:note.text.split(/[。！？\n]/u)[0] || '本场场记',tag:'GM 场记',text:note.text,
    fields:[['来源','GM 场记'],['注入轮次','第 '+note.turn+' 轮']],dot:note.turn===turn.zone?.zoneTurn?'new':'enabled',
  }))
  // Identical notes can legitimately recur. Resolve them in declared order only if
  // the number of still-unclaimed system messages agrees with the snapshot.
  const notesByText=new Map<string,DeckRow[]>()
  for (const row of injections) {
    const group=notesByText.get(row.text) ?? []
    group.push(row)
    notesByText.set(row.text,group)
  }
  for (const [text,group] of notesByText) {
    const found=available(m=>m.role==='system' && m.text===text)
    if (found.length!==group.length) {
      complete=false
      for (const row of group) row.fields.push(['实发位置','无法核对'])
      continue
    }
    group.forEach((row,i)=>{
      const index=found[i],m=messages[index]
      row.fields.push(address(m),['role',m.role])
      row.wire=evidence(m)
      rows.set(index,row)
      deepRows.set(index,{row,role:m.role,note:true})
    })
  }

  const zone=turn.zone
  const prior=zone ? scene.filter(t=>t.floor && t.zone?.zoneId===zone.zoneId && t.zone.zoneTurn>0 && t.zone.zoneTurn<zone.zoneTurn) : []
  const historyRounds=new Map<number,number|undefined>()
  const remaining=messages.filter(m=>!rows.has(m.index))
  if (remaining.some(m=>m.role!=='user' && m.role!=='assistant')) complete=false
  for (const m of remaining) {
    const round=historyRound(m,prior)
    const history=(m.role==='user' || m.role==='assistant') && (complete || round!==undefined)
    if (history) {historyIndices.add(m.index);historyRounds.set(m.index,round)}
    rows.set(m.index,{kind:'message',id:'wire-'+m.index,title:history ? (m.role==='assistant' ? '历史回复' : '历史输入') : '实发消息',
      turn:round,tag:roleTag(m.role),text:m.text,fields:[address(m),['role',m.role]],wire:evidence(m)})
  }
  // Depth counts original history messages to the right, excluding other injections and the current input.
  for (const [index,{row,note,role,declared}] of deepRows) {
    const effective=complete ? [...historyIndices].filter(i=>i>index).length : undefined
    row.placement='in_chat'
    const depth=effective ?? declared
    if (depth!==undefined) row.tag='@D'+depth+' · '+(note?'GM场记':roleTag(role))
    if (declared!==undefined) row.fields.push(['声明深度','@D'+declared])
    if (effective!==undefined) row.fields.push(['实际插入点','距历史末尾 '+effective+' 条消息'])
  }
  const order:DeckRow[]=[]
  for (let i=0;i<messages.length;) {
    if (!historyIndices.has(i)) {order.push(rows.get(i)!);i++;continue}
    const start=i, children:DeckRow[]=[], rounds:(number|undefined)[]=[]
    while (historyIndices.has(i)) {
      children.push(rows.get(i)!)
      rounds.push(historyRounds.get(i++))
    }
    order.push({kind:'history',id:'history-'+start,title:'对话历史',excerpt:rangeLabel(rounds),text:'',children,fields:[]})
  }
  return {order,lore,injections}
}
