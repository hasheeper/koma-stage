import {object, type ToolRow, type Turn} from './stream'

export type TraceItem =
  | {type:'tool'; label:string; row:ToolRow; seq:number}
  | {type:'note'; label:string; round:number; text:string; seq:number}
  | {type:'verification'; id:string; label:string; message:string; seq:number}
  | {type:'repair'; id:string; label:string; message:string; seq:number; count:number}

const states = {run:'正在',done:'已',error:'未能',stopped:'已停止'}

export function turnProcess(turn:Turn, inZone:boolean):TraceItem[] {
  const items:TraceItem[] = []
  const toolSeq = new Map<string,number>()
  const returns = turn.events.filter(e => e.kind==='tool_result')
  for (const e of turn.events) {
    if (e.kind==='tool_call') toolSeq.set(String(object(e.data).toolCallId),e.seq)
  }
  if (!inZone && turn.lane==='agent') {
    for (const row of turn.tools) {
      items.push({type:'tool',label:states[row.state]+row.verb,row,seq:toolSeq.get(row.id) ?? 0})
    }
  }
  if (inZone && turn.zone) {
    const number = turn.zone.zoneTurn
    const seen = new Set<string>()
    for (const text of turn.floor?.reading?.notes ?? []) {
      seen.add(text)
      items.push({type:'note',label:'新增本场场记',round:number,text,seq:0})
    }
    for (const page of turn.pages) {
      const notes=page.entries ? page.entries.filter(e=>e.marker==='gm_notes').flatMap(e=>e.items ?? []) : page.deck?.injections ?? []
      for (const note of notes) {
        if (note.turn !== number || seen.has(note.text)) continue
        seen.add(note.text)
        const result = returns.find(e => {
          const v = object(object(e.data).value)
          return v.turn===number && v.text===note.text
        })
        items.push({type:'note',label:'新增本场场记',round:number,text:note.text,seq:result?.seq ?? page.contextSeq ?? 0})
      }
    }
  }
  // A format error is not itself a repair. Transport retries of one repair share its error.
  const issues = new Map<string,{seq:number; message:string}>()
  let count = 0
  for (const e of turn.events) {
    const d = object(e.data), id = String(d.toolCallId)
    if (e.kind==='writer_response' && typeof d.question==='string') {
      const reply=turn.events.find(row=>row.kind==='writer_response' && object(row.data).questionSeq===e.seq)
      const checked=object(reply?.data)
      const ids=Array.isArray(checked.ids) ? checked.ids.join('、') : ''
      const elapsed=reply ? ((reply.at-e.at)/1000).toFixed(1)+' 秒' : ''
      const message=[d.question,checked.note,ids,elapsed].filter(Boolean).join(' · ')
      items.push({type:'verification',id,label:reply?'旧事查证完成':'Writer 请求查证',seq:e.seq,message})
    }
    if (e.kind==='format_error') {
      issues.set(id,{seq:e.seq,message:String(object(d.error).message ?? '')})
    }
    if (e.kind==='model_start' && d.role==='repair') {
      const issue = issues.get(id)
      if (!issue) continue
      issues.delete(id)
      items.push({type:'repair',id,label:'格式修复',seq:e.seq,count:++count,message:issue.message})
    }
  }
  return items.sort((a,b) => a.seq-b.seq)
}
