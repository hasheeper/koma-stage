import { z, type ZoneRef } from '@koma/protocol'
import type { Turn } from './stream'

const trackList = z.object({subEpisodes:z.array(z.object({
  subEpisodeId:z.string().min(1), zoneId:z.string().min(1), title:z.string().min(1),
  startTurn:z.int().positive(), endTurn:z.int().positive(),
}))})
export interface EpisodeAnchor {id:string; title:string; start:number; end:number; turnId:string}
export interface SceneZone {ref:ZoneRef; turns:Turn[]; anchor:string; episodes:EpisodeAnchor[]; closing?:string; settlement?:Turn}

export function groupZones(turns:Turn[], active?:ZoneRef | null) {
  const zones = new Map<string,SceneZone>()
  const main:Turn[] = []
  const closing=new Map<string,SceneZone>()
  for (const turn of turns) {
    if (!turn.zone) {main.push(turn); continue}
    const id = turn.zone.zoneId
    let group = zones.get(id)
    if (!group) {
      group = {ref:turn.zone, turns:[], anchor:turn.id, episodes:[]}
      zones.set(id,group)
      main.push(turn)
    }
    if (turn.floor && turn.zone.zoneTurn >= group.ref.zoneTurn) group.ref = turn.zone
    group.turns.push(turn)
    if(turn.closes) {group.closing=turn.closes;closing.set(turn.closes,group)}
  }
  if (active && !zones.has(active.zoneId)) zones.set(active.zoneId,{ref:active,turns:[],anchor:'',episodes:[]})
  for(const turn of turns) {
    const group=turn.settlementFor ? closing.get(turn.settlementFor) : undefined
    if(!group) continue
    group.settlement=turn
    for(const track of turn.floor?.presentation.recap?.episodes ?? []) {
      const start=group.turns.find(t=>t.floor && t.zone?.zoneTurn===track.startTurn)
      if(start && track.endTurn>=track.startTurn && track.endTurn<=group.ref.zoneTurn)
        group.episodes.push({id:track.id,title:track.title,start:track.startTurn,end:track.endTurn,turnId:start.id})
    }
  }
  // Only published settlement output can name an episode and its turn range.
  for (const turn of turns) {
    if (!turn.floor || !turn.summary) continue
    for (const output of turn.outputs) {
      if (!('json' in output)) continue
      const parsed = trackList.safeParse(output.json)
      if (!parsed.success) continue
      for (const track of parsed.data.subEpisodes) {
        const group = zones.get(track.zoneId)
        const start = group?.turns.find(t => t.floor && t.zone?.zoneTurn === track.startTurn)
        if (!group || !start || track.startTurn > track.endTurn || track.endTurn > group.ref.zoneTurn) continue
        if (!group.episodes.some(t => t.id === track.subEpisodeId)) {
          group.episodes.push({id:track.subEpisodeId,title:track.title,start:track.startTurn,end:track.endTurn,turnId:start.id})
        }
      }
    }
  }
  for (const zone of zones.values()) zone.episodes.sort((a,b) => a.start-b.start)
  return {zones,main:main.filter(t=>!t.settlementFor || !closing.has(t.settlementFor))}
}
