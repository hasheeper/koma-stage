import type { LensEntry, ZoneState, DispatchPolicy } from './index'

export function enterZone(zoneId:string, title:string): ZoneState {
  return {zoneId, title, zoneTurn:0, injections:[]}
}

export function advanceZone(zone:ZoneState): ZoneState {
  return {...zone, zoneTurn:zone.zoneTurn+1}
}

export function leaveZone(zone:ZoneState) {
  return {state:null, reference:{zoneId:zone.zoneId, title:zone.title, zoneTurn:zone.zoneTurn, phase:'leave' as const}}
}

export function addNote(zone:ZoneState, text:string): ZoneState {
  return {...zone, injections:[...zone.injections,{turn:zone.zoneTurn+1,text}]}
}

export function activateLore(zone:ZoneState, ref:{bookId:string;entryId:string}): ZoneState {
  const active = zone.activeLore ?? []
  if (active.some(e=>e.bookId===ref.bookId && e.entryId===ref.entryId)) return zone
  return {...zone,activeLore:[...active,{...ref,turn:zone.zoneTurn+1}]}
}

export function mergeLens(current:readonly LensEntry[], changes:readonly LensEntry[]) {
  const byTarget = new Map([...current,...changes].map(entry=>[entry.target+':'+entry.id,entry]))
  return [...byTarget.values()]
}

export function suggestClose(lane:DispatchPolicy['lane'], writer?:boolean, gm?:boolean) {
  return writer===true && (lane==='direct_writer' || (lane==='agent' && gm===true))
}

/** Reserve at least one real turn per remaining episode. Never mutate the proposal. */
export function partitionEpisodes<T extends {id:string; startTurn:number; endTurn:number}>(parts:readonly T[], turns:number): T[] {
  const ordered = [...parts].sort((a,b)=>a.startTurn-b.startTurn || a.endTurn-b.endTurn)
  if (!Number.isSafeInteger(turns) || !parts.length || parts.length>turns || new Set(parts.map(e=>e.id)).size!==parts.length)
    throw Error('分幕编号重复或幕数超过实际轮次')
  let next = 1
  return ordered.map((part,index)=>{
    const startTurn = next
    const remaining = parts.length-index-1
    const endTurn = remaining ? Math.max(startTurn,Math.min(turns-remaining,part.endTurn)) : turns
    next = endTurn+1
    return {...part,startTurn,endTurn}
  })
}
