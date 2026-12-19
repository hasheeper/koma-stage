import type { DatabaseSync } from 'node:sqlite'
import type { ModelMessage } from 'ai'
import type { AgentExtension, Json, LoreCatalog, PlayerMessage } from '@koma/protocol'
import { projectState } from '@koma/protocol/state-vfs'
import { runPath, readEpisode } from './causality'
import { canonical, hash } from './database'
import { wire } from './models'

export const summaryVersion = 1
export type Reference = { checkpointId: string; episodeId?: string }
export type GMCall = {
  name: string
  id: string
  input: Record<string, unknown>
  value: Json
  assistant?: string
  text?: string
}
export interface GMTurn {
  prompt: string
  calls: GMCall[]
  text?: string
  contextHashes: Record<string,string>
  directories?: DirectoryBaseline
}
export type Line = {
  anchor: string
  baseline: string
  refs: Reference[]
  turns: Array<{id:string; turn:GMTurn}>
  join?: {id:string; executionId:string}
}

export function baseline<S>(agent:AgentExtension<S>, state:S, catalog:LoreCatalog, checkpointId:string, memo?:string) {
  const context = agent.projectAnchor?.(state,catalog) ??
    projectState(agent.stateVfs!(state),{perspective:'gm',lod:0}).map(({path,value})=>({path,value}))
  return JSON.stringify({checkpointId, memo, context})
}

// An anchor is immutable. Reopening a branch never rerenders its old prompt from today's assets.
export function loadLine(db:DatabaseSync, head:string):Line {
  const row = db.prepare(`${runPath}
    SELECT l.id,l.depth,a.baseline,a.refs FROM lineage l JOIN gm_anchors a ON a.checkpointId=l.id
    WHERE a.version=? ORDER BY l.depth LIMIT 1`).get(head,summaryVersion)
  if (!row) throw Error('当前周目缺少 GM 锚点')
  const turns = db.prepare(`${runPath}
    SELECT l.id,t.turn FROM lineage l JOIN gm_turns t ON t.checkpointId=l.id
    WHERE l.depth<? ORDER BY l.depth DESC`).all(head,row.depth)
  const join = db.prepare(`${runPath}
    SELECT l.id,j.executionId FROM lineage l JOIN gm_joins j ON j.checkpointId=l.id
    WHERE l.depth<? AND NOT EXISTS (
      SELECT 1 FROM lineage later JOIN gm_turns g ON g.checkpointId=later.id WHERE later.depth<l.depth
    ) ORDER BY l.depth LIMIT 1`).get(head,row.depth)
  return {
    anchor:String(row.id), baseline:String(row.baseline), refs:JSON.parse(String(row.refs)),
    turns:turns.map(t=>({id:String(t.id),turn:JSON.parse(String(t.turn))})),
    ...(join && {join:{id:String(join.id),executionId:String(join.executionId)}}),
  }
}

export function replay(line:Line, textTools:boolean):ModelMessage[] {
  const messages:ModelMessage[] = [{role:'user',content:line.baseline}]
  for (const {turn} of line.turns) {
    messages.push({role:'user',content:turn.prompt})
    for (const call of turn.calls) {
      const {id:toolCallId,name:toolName,input,value} = call
      if (textTools) {
        const text = call.assistant ?? (call.text ?? '') + '<tool_call name="' + toolName + '">' + JSON.stringify(input) + '</tool_call>'
        messages.push({role:'assistant',content:text},
          {role:'user',content:'<tool_result name="'+toolName+'">'+JSON.stringify(value)+'</tool_result>'})
      } else {
        const content = call.text ? [{type:'text' as const,text:call.text}] : []
        messages.push({role:'assistant',content:[...content,{type:'tool-call',toolCallId,toolName,input}]},
          {role:'tool',content:[{type:'tool-result',toolCallId,toolName,output:{type:'json',value}}]})
      }
    }
    if (turn.text) messages.push({role:'assistant',content:turn.text})
  }
  return messages
}

function object(value:Json):value is Record<string,Json> {
  return value !== null && typeof value==='object' && !Array.isArray(value)
}

// Keep immutable hashes outside model messages. Arrays are atomic, even when empty.
function hashes(value:Json,path:string[]=[],out:Record<string,string>={}) {
  const branch=object(value) && path.length<3
  out[JSON.stringify(path)]=branch ? 'object' : hash(canonical(value))
  if (branch) for (const [key,child] of Object.entries(value)) hashes(child,[...path,key],out)
  return out
}

export function contextDelta(line:Line,context:Json) {
  const contextHashes=hashes(context)
  const initial=JSON.parse(line.baseline).context
  const previous=line.turns.at(-1)?.turn.contextHashes ?? hashes(initial ?? null)
  const contextRemoved:string[][]=[]
  function diff(value:Json,path:string[]):Json|undefined {
    const key=JSON.stringify(path)
    if (previous[key]!==contextHashes[key]) return value
    // A newly frozen anchor predates incremental task fields. Establish changed
    // top-level groups once before issuing child patches against this baseline.
    if (!line.turns.length && path.length===1 && initial && canonical(initial[path[0]])!==canonical(value)) return value
    if (!object(value) || contextHashes[key]!=='object') return
    const fields=Object.entries(value).flatMap(([name,child])=>{
      const change=diff(child,[...path,name])
      return change===undefined ? [] : [[name,change]]
    })
    if (fields.length) return Object.fromEntries(fields)
  }
  // Old hashes were top-level only. Start a fresh baseline in that case.
  if (previous['[]']==='object') for (const key of Object.keys(previous)) {
    if (key in contextHashes) continue
    const path=JSON.parse(key)
    if (contextHashes[JSON.stringify(path.slice(0,-1))]==='object') contextRemoved.push(path)
  }
  return {contextHashes,context:diff(context,[]) ?? (context===null ? null : {}),contextRemoved}
}

type DirectoryBaseline={version:1; sets:Record<string,Record<string,string>>}
type Entry=string | {bookId:string;entryId?:string}
export function directoryDelta(line:Line|undefined) {
  const last=line?.turns.at(-1)?.turn.directories
  const baseline:DirectoryBaseline={version:1,sets:last?.version===1 ? {...last.sets} : {}}
  const removed:Record<string,Entry[]>={}
  function send<T extends Entry>(name:string,rows:readonly T[],scope?:string) {
    const slot=scope ? JSON.stringify([name,scope]) : name
    const old=baseline.sets[slot]
    const next:Record<string,string>={}
    const changed=rows.filter(row=>{
      const id=JSON.stringify(typeof row==='string' ? row : {bookId:row.bookId,entryId:row.entryId})
      next[id]=hash(canonical(row))
      return old?.[id]!==next[id]
    })
    baseline.sets[slot]=next
    if (!old) return changed
    const gone=Object.keys(old).filter(id=>!(id in next))
    if (gone.length) removed[name]=gone.map(id=>JSON.parse(id))
    return changed.length ? changed : undefined
  }
  return {baseline,removed,send}
}

export function projectChange(change:{op:string;payload:{before:Json;after:Json}}) {
  const {payload,...ref}=change
  if (change.op==='touch' || change.op==='remove') return ref
  const {before,after}=payload
  if (change.op!=='update' || !object(before) || !object(after)) return {...ref,after}
  const set=Object.fromEntries(Object.entries(after).filter(([key,value])=>
    !Object.hasOwn(before,key) || canonical(value)!==canonical(before[key])))
  const unset=Object.keys(before).filter(key=>!Object.hasOwn(after,key))
  return {...ref,set,...(unset.length && {unset})}
}

type Source = {
  checkpointId:string
  action?:string
  input?:Json
  clientRequestId?:string
  recap?:Json
  player?:PlayerMessage
  eventOrigin?:string
  performance?:Json[]
  zone?:Json
  stateDelta?:Json[]
  episodes?:{episodeId:string; title:string; startTurn:number; endTurn:number; summary:string}[]
  decisions?:{name:string; input:Record<string,unknown>}[]
}

export function sources<S>(db:DatabaseSync,agent:AgentExtension<S>,head:string,after:string,includeGM:boolean,includeFirstChanges=false) {
  // A GM call sees the world before it commits. Include its own subsequent state changes,
  // but its performed Writer result is already present in the replayed tool messages.
  const rows=db.prepare(`${runPath}
    SELECT l.id,f.action,f.input,t.turn,
      json_extract(f.presentation,'$.display') AS display, json_extract(f.presentation,'$.facts') AS facts,
      CASE WHEN json_type(f.presentation,'$.facts') IS NULL THEN json_extract(f.presentation,'$.result.recap.title') ELSE json_extract(f.presentation,'$.facts.recap.title') END AS title,
      CASE WHEN json_type(f.presentation,'$.facts') IS NULL THEN json_extract(f.presentation,'$.result.recap.overview') ELSE json_extract(f.presentation,'$.facts.recap.overview') END AS overview,
      (SELECT json_group_array(v.value->'$.value') FROM json_each(f.presentation,'$.turns') v) AS outputs,
      (SELECT json_group_array(json_object('source',source,'sourceId',sourceId,'path',path,'op',op,
        'payload',json(payload)) ORDER BY ordinal) FROM episode_mutations WHERE checkpointId=l.id) AS changes,
      (SELECT json_group_array(json_object('episodeId',episodeId,'title',title,'startTurn',startTurn,
        'endTurn',endTurn,'summary',summary) ORDER BY startTurn) FROM episodes WHERE checkpointId=l.id) AS episodes
    FROM lineage l LEFT JOIN floors f ON f.checkpointId=l.id LEFT JOIN gm_turns t ON t.checkpointId=l.id
    WHERE l.depth <= (SELECT depth FROM lineage WHERE id=?) AND l.id<>l.start
    ORDER BY l.depth DESC`).all(head,after)
  const result:Source[]=[]
  for (const row of rows) {
    if (row.id===after && !includeFirstChanges) continue
    const stateDelta=JSON.parse(String(row.changes))
    const episodes=JSON.parse(String(row.episodes))
    const item:Source={checkpointId:String(row.id)}
    if (stateDelta.length) item.stateDelta=includeGM ? stateDelta : stateDelta.map(projectChange)
    if (episodes.length) item.episodes=episodes
    if (!row.turn || includeGM) {
      const display=JSON.parse(String(row.display))
      if (row.action) item.action=String(row.action)
      if (row.title) item.recap=wire({title:row.title,overview:row.overview})
      const facts=JSON.parse(String(row.facts)) ?? display
      if (facts?.eventOrigin) item.eventOrigin=facts.eventOrigin
      if (display?.playerOrigin) item.player={text:display.text,playerOrigin:display.playerOrigin}
      else if (row.input && row.input!=='{}') item.input=JSON.parse(String(row.input))
      if (facts?.zone) item.zone=facts.zone
      const outputs:Json[]=JSON.parse(String(row.outputs))
      if (outputs.length) item.performance=outputs.map(value=>agent.projectPerformance?.(value) ?? value)
      else if (display?.summary) item.performance=display.summary
      if (row.turn) {
        const turn:GMTurn=JSON.parse(String(row.turn))
        const command=JSON.parse(turn.prompt).event
        item.action ??= command.action
        item.clientRequestId=command.clientRequestId
        if (!item.player) item.input=command.payload
        item.decisions=turn.calls.filter(c=>c.name==='run_writer').map(({name,input})=>({name,input}))
      }
    }
    if (item.action || item.stateDelta || item.episodes || item.decisions?.length) result.push(item)
  }
  return result
}

export function readRecord<S>(db:DatabaseSync,head:string,agent:AgentExtension<S>,number:number) {
  const ref=loadLine(db,head).refs[number-1]
  if (!ref) return {found:false}
  if (ref.episodeId) return wire(readEpisode(db,head,ref.episodeId) ?? {found:false})
  const row=db.prepare(`${runPath} SELECT parent FROM lineage WHERE id=? AND id<>start`).get(head,ref.checkpointId)
  if (!row) return {found:false}
  return wire(sources(db,agent,ref.checkpointId,String(row.parent),true)[0] ?? {found:false})
}
