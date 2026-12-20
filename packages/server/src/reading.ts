import type {DatabaseSync} from 'node:sqlite'
import type {ExecutionEvent, Json, WriterPage, ReadingBlock} from '@koma/protocol'
import {runPath} from './causality'
import type {Ledger} from './ledger'

export type Selection = {
  head:string
  zoneId?:string
  executionId?:string
  floorIds?:string[]
  light?:boolean
  archived?:boolean
}

// Keep the audit blobs out of the list query. Only fetch a reading page when
// it belongs to the requested room (or is a standalone publication).
const zone = "coalesce(json_extract(f.presentation,'$.facts.zone.zoneId'),json_extract(f.presentation,'$.display.zone.zoneId'))"
export function floorQuery(selection?:Selection) {
  const light=selection?.light
  const projection=light ? `
    json_object(
      'clientRequestId',e.clientRequestId,'executionId',e.id,'checkpointId',f.checkpointId,
      'floorId',f.id,'replayed',json('false'),'result',null,
      'publicReplies',coalesce(json_extract(e.receipt,'$.publicReplies'),json('[]'))
    ) receipt,
    json_object(
      'display',json_extract(f.presentation,'$.display'),
      'result',CASE WHEN json_type(f.presentation,'$.facts') IS NULL THEN json_extract(f.presentation,'$.result') END,
      'turns',json(CASE WHEN ${zone} IS NULL OR ${selection?.zoneId ? 1 : 0} THEN
        (SELECT json_group_array(json_object(
          'toolCallId',t.value->>'toolCallId','presetId',t.value->>'presetId','uiDensity',t.value->>'uiDensity',
          'mode',t.value->>'mode','publication',coalesce(t.value->'publication',json_object('scope','scene','format','json')),
          'value',CASE WHEN json_type(t.value,'$.page') IS NULL THEN t.value->'value' END,
          'page',CASE WHEN json_type(t.value,'$.page.blocks')='array' THEN
            json_object('blocks',t.value->'$.page.blocks','toolCallId',t.value->>'$.page.toolCallId') END
        )) FROM json_each(f.presentation,'$.turns') t)
        ELSE '[]' END)
    ) presentation,
    json_extract(f.presentation,'$.facts') facts,
    json_extract(f.presentation,'$.turns[#-1].mode') lastMode` : 'f.presentation,e.receipt,e.evidence'
  const filter = selection?.executionId ? ' AND e.id=?' : selection?.zoneId ? ' AND '+zone+'=?' : ''
  return `${runPath} SELECT f.id,f.action,f.input,l.id checkpointId,l.parent,${projection}
    FROM floors f JOIN executions e ON e.id=f.executionId JOIN lineage l ON l.id=f.checkpointId
    WHERE 1=1${filter}${selection?.floorIds ? ' AND f.id IN (SELECT value FROM json_each(?))' : ''}
    ORDER BY l.depth`
}

const object=(data:Json)=>data && typeof data==='object' && !Array.isArray(data) ? data : {}
// The journal remains the source for audits. This projection is also used on
// the always-connected game channel, including while the drawer is closed.
const fields={
  running:['action','expectedCheckpointId','settlementFor','player','rerollFrom'],
  dispatch:['lane'],
  model_start:['role','presetId','toolCallId'],
  model_response:['role','status'], model_error:['role','status'],
  tool_call:['name','toolCallId'], tool_result:['name','toolCallId'], tool_error:['name','toolCallId'],
  writer_response:['question','questionSeq','note','ids','toolCallId'],
  format_error:['toolCallId'],
  done:['floorId','publicReplies'],
  failed:['kind','code','recovery'], cancelled:['kind','code','recovery'],
} as Partial<Record<ExecutionEvent['kind'],string[]>>

export function progressEvent(event:ExecutionEvent): ExecutionEvent | undefined {
  const keys=fields[event.kind]
  if (!keys) return
  const d=object(event.data)
  if (event.kind==='writer_response' && !d.question && !d.questionSeq) return
  const data:Record<string,Json>={}
  for (const key of keys) if (d[key]!=null) data[key]=d[key]
  if (event.kind==='done' && d.floorId) delete data.publicReplies
  if (event.kind==='running') data.payload=null
  if (event.kind==='failed' || event.kind==='format_error') {
    const error=object(d.error)
    data.error={name:String(error.name ?? ''),message:String(error.message ?? '').slice(0,250)}
  }
  return {...event,data}
}

// Select the same small set of fields on reopen. In particular, failed attempts
// may contain several large model responses that only belong in the audit.
const progressFields=Object.entries(fields).map(([kind,keys])=>{
  const columns=keys.map(key=>`'${key}',json_extract(v.data,'$.${key}')`)
  if (kind==='failed' || kind==='format_error')
    columns.push("'error',json_object('name',v.data->>'$.error.name','message',substr(v.data->>'$.error.message',1,250))")
  return `WHEN '${kind}' THEN json_object(${columns.join(',')})`
}).join(' ')
export function progressLog(db:DatabaseSync,ids:string[]) {
  if (!ids.length) return []
  const rows=db.prepare(`SELECT e.sessionId,e.branchId,e.clientRequestId,v.executionId,v.mountId,v.mountEpoch,
    v.seq,v.at,v.kind,CASE v.kind ${progressFields} END data
    FROM executions e JOIN execution_events v ON v.executionId=e.id
    WHERE e.id IN (SELECT value FROM json_each(?)) ORDER BY e.rowid,v.seq`).all(JSON.stringify(ids))
  return rows.flatMap(row=>row.data ? progressEvent({...row,data:JSON.parse(String(row.data))} as ExecutionEvent) ?? [] : [])
}

// The permission for a public read can be inherited. Other non-floor
// executions must belong to this branch and point at a reachable checkpoint.
export function looseExecutions(db:DatabaseSync, sessionId:string, branch:string, head:string, executionId?:string) {
  return db.prepare(`${runPath}
    SELECT e.id FROM executions e JOIN execution_events v ON v.executionId=e.id AND v.seq=1
    WHERE e.sessionId=? AND (e.branchId=? OR e.id IN (SELECT executionId FROM branch_public_reads WHERE branchId=?))
    AND CASE WHEN e.status='done' THEN
      json_array_length(e.receipt,'$.publicReplies')>0 AND json_extract(e.receipt,'$.floorId') IS NULL
      AND json_extract(e.receipt,'$.checkpointId') IN (SELECT id FROM lineage)
    ELSE json_extract(v.data,'$.expectedCheckpointId') IN (SELECT id FROM lineage) END
    ${executionId ? 'AND e.id=?' : ''} ORDER BY e.rowid`).all(head,sessionId,branch,branch,...(executionId?[executionId]:[]))
}

type Floor = ReturnType<Ledger<unknown>['history']>[number]
type Step = {seq:number;kind:ExecutionEvent['kind'];data:Json}
export type ReadingRow = {
  id:string; checkpointId:string; executionId:string; action:string; at:number; canFork:boolean; parent?:string; branchId?:string
  display:Floor['presentation']['display']; closes?:string; settlementFor?:string
  presentation:{hasRecapSource?:boolean;appliedChanges?:Floor['presentation']['appliedChanges'];recap?:Floor['presentation']['recap'];recapView?:Floor['presentation']['recap'];recapRuleError?:string}
  pages?:WriterPage[]; outputs?:Floor['presentation']['outputs']; steps?:Step[]
  preset?:string; compact?:boolean; notes?:string[]
  preview?:ReadingBlock; counts?:number[]
}
export type Card = ReadingRow & { rounds?:ReadingRow[]; settlement?:ReadingRow }

export function readingRows(db:DatabaseSync, branch:string, floors:Floor[], inZone:boolean) {
  const start=db.prepare(`SELECT e.branchId,v.at,json_extract(v.data,'$.expectedCheckpointId') parent
    FROM executions e JOIN execution_events v ON v.executionId=e.id WHERE e.id=? AND v.seq=1`)
  const steps=db.prepare(`SELECT seq,kind,CASE
    WHEN kind='dispatch' THEN json_object('lane',json_extract(data,'$.lane'))
    WHEN kind='model_start' THEN json_object('role',json_extract(data,'$.role'),'toolCallId',json_extract(data,'$.toolCallId'))
    WHEN kind LIKE 'tool_%' THEN json_object('name',json_extract(data,'$.name'),'toolCallId',json_extract(data,'$.toolCallId'))
    WHEN kind='writer_response' THEN json_object('question',json_extract(data,'$.question'),'questionSeq',json_extract(data,'$.questionSeq'),'note',json_extract(data,'$.note'),'ids',json_extract(data,'$.ids'),'toolCallId',json_extract(data,'$.toolCallId'))
    ELSE json_object('toolCallId',json_extract(data,'$.toolCallId')) END data
    FROM execution_events WHERE executionId=? AND (kind IN ('dispatch','model_start','tool_call','tool_result','tool_error','format_error')
      OR (kind='writer_response' AND (json_type(data,'$.question')='text' OR json_type(data,'$.questionSeq')='integer'))) ORDER BY seq`)
  const notes=db.prepare(`SELECT DISTINCT json_extract(item.value,'$.text') text FROM floors f,
    json_each(f.presentation,'$.turns') t, json_each(t.value,'$.page.entries') e,json_each(e.value,'$.items') item
    WHERE f.id=? AND e.value->>'marker'='gm_notes' AND item.value->>'turn'=?`)
  return floors.map(f=>{
    const {display,recap,closes,settlementFor,pages,turns}=f.presentation
    const executionId=f.receipt.executionId
    const first=start.get(executionId)
    const row:ReadingRow={id:f.id,checkpointId:f.checkpointId,canFork:f.canFork,executionId,action:f.action,at:Number(first?.at ?? 0),
      ...(first?.branchId && first.branchId!==branch && {branchId:String(first.branchId)}),
      ...(first?.parent && {parent:String(first.parent)}),display,closes,settlementFor,presentation:{recap,hasRecapSource:f.presentation.hasRecapSource,appliedChanges:f.presentation.appliedChanges}}
    if (display.zone && !inZone) {
      const {label,zone,playerOrigin,text}=display
      row.display=zone.zoneTurn===0 ? {label,zone,playerOrigin,text} : {label,zone}
      if (zone.zoneTurn!==1) return row
    }
    if (pages.length) row.pages=pages
    const outputs=[...f.receipt.publicReplies ?? [], ...f.presentation.outputs.filter(o=>!pages.length || o.scope==='agent')]
    if (outputs.length && (!display.zone || inZone)) row.outputs=outputs
    const value=object(turns?.[0] ?? null)
    if (typeof value.presetId==='string') row.preset=value.presetId
    if (value.uiDensity==='compact') row.compact=true
    const trace=steps.all(executionId)
    if (trace.length) row.steps=trace.map(e=>({seq:Number(e.seq),kind:e.kind as Step['kind'],data:JSON.parse(String(e.data))}))
    if (inZone && display.zone) {
      const added=notes.all(f.id,display.zone.zoneTurn)
      if (added.length) row.notes=added.map(n=>String(n.text))
    }
    return row
  })
}

export function cards(db:DatabaseSync,rows:ReadingRow[]) {
  const result:Card[]=[]
  const zones=new Map<string,Card>()
  const closing=new Map<string,Card>()
  for (const row of rows) {
    const zone=row.display.zone
    if (!zone) continue
    const card=zones.get(zone.zoneId)
    if (card) (card.rounds ??= []).push(row)
    else zones.set(zone.zoneId,row)
    if (row.closes) closing.set(row.closes,zones.get(zone.zoneId)!)
  }
  for (const row of rows) {
    const zone=row.display.zone
    const target=row.settlementFor && closing.get(row.settlementFor)
    if (target) target.settlement=row
    else if (!zone || zones.get(zone.zoneId)===row) result.push(row)
  }
  const latest=db.prepare(`SELECT
    (SELECT b.value FROM json_each(f.presentation,'$.turns[#-1].page.blocks') b
      ORDER BY (coalesce(b.value->>'role','')!='narrator' AND coalesce(b.value->>'speaker','') NOT IN ('','旁白')) DESC,
        b.key DESC LIMIT 1) line,
    (SELECT json_array(
      count(*) FILTER (WHERE item.value->>'kind' IN ('text','tail') OR item.value->>'marker'='output_protocol'),
      CASE WHEN json_type(f.presentation,'$.turns[#-1].page.loreBooks')='array' THEN
        (SELECT count(*) FROM json_each(f.presentation,'$.turns[#-1].page.loreBooks') b,json_each(b.value,'$.entries') e
          WHERE e.value->>'active')
        ELSE coalesce(sum(json_array_length(item.value,'$.items')) FILTER (WHERE item.value->>'marker' IN ('world_lore_before','world_lore_after')),0) END,
      coalesce(sum(json_array_length(item.value,'$.items')) FILTER (WHERE item.value->>'marker'='gm_notes'),0))
      FROM json_each(f.presentation,'$.turns[#-1].page.entries') item HAVING count(*)>0) counts
    FROM floors f WHERE f.id=?`)
  for (const card of zones.values()) {
    if (card.settlement?.presentation.recap) continue
    const last=card.rounds?.at(-1) ?? card
    const data=latest.get(last.id)
    if (data?.line) {
      const line=JSON.parse(String(data.line)) as ReadingBlock
      last.preview={...line,text:line.text.slice(0,120)}
    }
    if (data?.counts) last.counts=JSON.parse(String(data.counts))
  }
  return result
}
