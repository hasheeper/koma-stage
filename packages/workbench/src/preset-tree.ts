import type {NativePreset,WriterPage} from '@koma/protocol'
import {object,type Turn,type Vocabulary} from './stream'
import type {DeckRow} from './stage-deck'
import {writerRequests} from './writer-evidence'

const policies:Record<NonNullable<NativePreset['mergePolicy']>,string>={
  none:'分段',merge_adjacent_role:'相邻合并',system_then_user:'系统与用户双段',single_user:'NoAss 单条',
}
export function presetHeader(turn:Turn,page:WriterPage,presets:Vocabulary['presets']) {
  const [event]=writerRequests(turn,page,'writer')
  const request=object(event?.data)
  const saved=turn.floor?.presentation.turns?.map(object).find(p=>p.toolCallId===page.toolCallId)
  const id=request.presetId ?? saved?.presetId
  const policy=request.mergePolicy
  return {
    title:typeof id==='string' ? presets[id]?.label ?? id : '演出预设',
    policy:typeof policy==='string' && Object.hasOwn(policies,policy)?policies[policy as keyof typeof policies]:undefined,
    hasRequest:Array.isArray(request.messages),
  }
}

interface Section {id:'before'|'history'|'after'|'recorded'; title:string; rows:DeckRow[]}
// Split only contiguous messages of one round. A depth insertion between them stays in place.
function historyRounds(row:DeckRow):DeckRow[] {
  const groups:DeckRow[]=[]
  for(const message of row.children ?? []) {
    let group=groups.at(-1)
    if(!group || group.turn!==message.turn) {
      group={...row,id:row.id+'/group/'+groups.length,turn:message.turn,
        title:message.turn===undefined?'对话历史':'第 '+message.turn+' 轮',excerpt:undefined,fields:[],children:[]}
      groups.push(group)
    }
    group.children!.push(message)
  }
  return groups
}
export function presetSections(order:DeckRow[]):Section[] {
  const before:Section={id:'before',title:'前置系统与设定',rows:[]}
  const chat:Section={id:'history',title:'对话历史与深度注入',rows:[]}
  const after:Section={id:'after',title:'历史后置收束',rows:[]}
  const current=order.findIndex(r=>r.kind==='current')
  const start=order.findIndex(r=>r.kind==='history' || r.placement==='in_chat' || r.kind==='current')
  const visible=(r:DeckRow)=>!r.children || r.children.length>0
  // Older wire-only pages can lack the current-input boundary.
  if(current<0) return [{id:'recorded',title:'已记录的序列',rows:order.filter(visible)}]
  order.forEach((row,index)=>{
    if(!visible(row)) return
    const group=index<start?before:index<=current?chat:after
    if(row.kind==='history') group.rows.push(...historyRounds(row))
    else group.rows.push(row.mounts?{...row,mounts:row.mounts.filter(visible)}:row)
  })
  return [before,chat,after].filter(section=>section.rows.length)
}
