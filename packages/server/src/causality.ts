import { randomUUID } from 'node:crypto'
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite'
import type { AgentExtension, EpisodeMemory, Json, MutationSource, Outcome } from '@koma/protocol'
import { canonical } from './database'
import { wire } from './models'

// The run boundary is inclusive even when a new run keeps its predecessor as parent.
export const runPath = `WITH RECURSIVE lineage(id,parent,start,depth) AS (
  SELECT id,parent,runStart,0 FROM checkpoints WHERE id=?
  UNION ALL
  SELECT c.id,c.parent,l.start,l.depth+1 FROM lineage l JOIN checkpoints c ON c.id=l.parent
  WHERE l.id<>l.start
)`

export type Episode = Omit<EpisodeMemory,'reasons'> & {
  checkpointId: string
  sourceEpisodeId: string
  zoneId: string
  gmFloorId: string
  startTurn: number
  endTurn: number
  startFloorId: string
  endFloorId: string
  title: string
  summary: string
}
export type Change = {
  checkpointId: string
  ordinal: number
  source: MutationSource
  sourceId: string
  path: string
  op: 'add' | 'remove' | 'update' | 'touch'
  payload: Json
}

export function recentEpisodes(db: DatabaseSync, head: string) {
  return db.prepare(`${runPath}
    SELECT e.episodeId,e.digest,e.quote FROM episodes e JOIN lineage l ON l.id=e.checkpointId
    ORDER BY l.depth,e.startTurn DESC LIMIT 2`).all(head).reverse() as Pick<EpisodeMemory,'episodeId'|'digest'|'quote'>[]
}

function parseChanges(rows: Record<string, SQLOutputValue>[]) {
  return rows.map(row => ({ ...row, payload: JSON.parse(String(row.payload)) }) as Change)
}

export function inspectMemories(db: DatabaseSync, head: string) {
  const episodes = db.prepare(`${runPath}
    SELECT e.* FROM episodes e JOIN lineage l ON l.id=e.checkpointId
    ORDER BY l.depth,e.startTurn DESC`).all(head) as Episode[]
  const mutations = parseChanges(db.prepare(`${runPath}
    SELECT m.* FROM episode_mutations m JOIN lineage l ON l.id=m.checkpointId
    JOIN episodes e ON e.episodeId=m.sourceId AND e.checkpointId=m.checkpointId
    WHERE m.source='episode' ORDER BY l.depth,m.ordinal`).all(head))
  return {episodes, mutations}
}

export function sceneChanges(db: DatabaseSync, checkpointId: string) {
  return parseChanges(db.prepare(`SELECT * FROM episode_mutations
    WHERE checkpointId=? AND source='scene' ORDER BY ordinal`).all(checkpointId))
}

// The same GM floor can be confirmed on sibling branches. Only this head's join counts.
export function recapChanges(db: DatabaseSync, head: string, floorIds?:string[]) {
  type Applied = {sourceEpisodeId:string; changes:{path:string; op:'add'|'remove'|'update'}[]}
  const byFloor = new Map<string, Applied[]>()
  const rows = db.prepare(`${runPath}
    SELECT e.gmFloorId,e.sourceEpisodeId,
      json_group_array(json_object('path',m.path,'op',m.op) ORDER BY m.ordinal) FILTER (WHERE m.path IS NOT NULL) AS changes
    FROM episodes e JOIN lineage ON e.checkpointId=lineage.id
    LEFT JOIN episode_mutations m ON m.checkpointId=e.checkpointId AND m.source='episode'
      AND m.sourceId=e.episodeId AND m.op<>'touch'
    ${floorIds ? 'WHERE e.gmFloorId IN (SELECT value FROM json_each(?))' : ''}
    GROUP BY e.episodeId ORDER BY e.startTurn`).all(head,...(floorIds ? [JSON.stringify(floorIds)] : []))
  for (const row of rows) {
    const floor = String(row.gmFloorId)
    const episodes = byFloor.get(floor) ?? []
    episodes.push({sourceEpisodeId:String(row.sourceEpisodeId),changes:JSON.parse(String(row.changes))})
    byFloor.set(floor,episodes)
  }
  return byFloor
}

function changes(db: DatabaseSync, head: string, filter: 'episode' | 'path', value: string) {
  const where = filter === 'episode' ? "m.source='episode' AND m.sourceId=?" : 'm.path=?'
  const rows = db.prepare(`${runPath}
    SELECT m.* FROM episode_mutations m JOIN lineage l ON l.id=m.checkpointId
    WHERE ${where} ORDER BY l.depth DESC,m.ordinal`).all(head, value)
  return parseChanges(rows)
}

export function blame(db: DatabaseSync, head: string, path: string) {
  return changes(db, head, 'path', path)
}

export function episodeDetail(db: DatabaseSync, head: string, episodeId: string) {
  const episode = db.prepare(`${runPath}
    SELECT e.* FROM episodes e JOIN lineage l ON l.id=e.checkpointId
    WHERE e.episodeId=?`).get(head, episodeId) as Episode | undefined
  if (episode) return {...episode, mutations: changes(db, head, 'episode', episodeId)}
}

const zoneSQL = `CASE WHEN json_type(f.presentation,'$.facts') IS NULL THEN json_extract(f.presentation,'$.display.zone')
  ELSE json_extract(f.presentation,'$.facts.zone') END`

export function readEpisode(db: DatabaseSync, head: string, episodeId: string) {
  const episode = episodeDetail(db, head, episodeId)
  if (!episode) return
  const turns = db.prepare(`${runPath}
    SELECT f.id,f.input,json_extract(f.presentation,'$.display.text') AS playerText,
      CASE WHEN json_type(f.presentation,'$.turns')='array' THEN
      (SELECT json_group_array(t.value->'$.value') FROM json_each(f.presentation,'$.turns') t)
      ELSE json_extract(f.presentation,'$.display.summary') END AS outputs
    FROM floors f JOIN lineage l ON l.id=f.checkpointId
    WHERE json_extract(${zoneSQL},'$.zoneId')=?
      AND json_extract(${zoneSQL},'$.zoneTurn') BETWEEN ? AND ?
    ORDER BY l.depth DESC`).all(head,episode.zoneId,episode.startTurn,episode.endTurn)
  if (turns[0]?.id !== episode.startFloorId || turns.at(-1)?.id !== episode.endFloorId ||
      turns.length !== episode.endTurn-episode.startTurn+1) throw Error('分幕楼层与当前谱系不一致')
  return {
    ...episode,
    turns: turns.map(row => ({
      floorId: String(row.id), input: JSON.parse(String(row.input)) as Json,
      ...(typeof row.playerText === 'string' && {playerText:row.playerText}),
      outputs: JSON.parse(String(row.outputs ?? '[]')) as Json[],
    })),
  }
}

function sceneFloors(db: DatabaseSync, checkpointId: string, gmFloorId: string) {
  const rows = db.prepare(`${runPath}
    SELECT f.id, json_extract(${zoneSQL},'$.zoneId') AS zone,
      json_extract(${zoneSQL},'$.zoneTurn') AS turn
    FROM lineage l JOIN floors f ON f.checkpointId=l.id
    WHERE f.id=? OR json_extract(${zoneSQL},'$.zoneTurn')>0
    ORDER BY l.depth`).all(checkpointId,gmFloorId)
  const zone = rows[1]?.zone
  if (rows[0]?.id !== gmFloorId || typeof zone !== 'string' || !zone) throw Error('缺少本场 GM 交付或对白楼层')
  const turns = rows.filter(row => row.zone === zone).reverse()
  if (turns.some((row,index) => row.turn !== index+1)) throw Error('本场轮次缺失或重复')
  return { zone, turns }
}

// Compare the work's stable facts, never the projected prompt, UI deltas or raw GM proposal.
function facts<S>(read: NonNullable<AgentExtension<S>['stateVfs']>, state: S) {
  const values = new Map<string, string>()
  for (const node of read(state)) {
    if (node.tier !== 'persistent' || !node.persist) continue
    const value = node.persist()
    if (value === undefined) continue
    if (values.has(node.path)) throw Error('重复的持久状态路径 ' + node.path)
    values.set(node.path, canonical(wire(value)))
  }
  return values
}

export function publishChanges<S>(db: DatabaseSync, read: NonNullable<AgentExtension<S>['stateVfs']>,
    before: S, outcome: Outcome<S>, checkpointId: string, executionId: string, gmFloorId?: string) {
  if (!db.isTransaction) throw Error('持久变更必须随检查点提交')
  let previous = outcome.runStart ? new Map<string,string>() : facts(read,before)
  const insert = db.prepare(`INSERT INTO episode_mutations
    (checkpointId,ordinal,source,sourceId,path,op,payload) VALUES(?,?,?,?,?,?,?)`)
  let ordinal = 0
  function record(after: S, source: MutationSource, sourceId: string, touch: readonly string[] = []) {
    const current = facts(read,after)
    const write = (path: string, op: Change['op'], payload: string) =>
      insert.run(checkpointId,++ordinal,source,sourceId,path,op,payload)
    for (const [path,value] of current) {
      const old = previous.get(path)
      if (old === undefined) write(path,'add',`{"after":${value}}`)
      else if (old !== value) write(path,'update',`{"before":${old},"after":${value}}`)
    }
    for (const [path,old] of previous) {
      if (!current.has(path)) write(path,'remove',`{"before":${old}}`)
    }
    if (touch.length > 2) throw Error('每幕最多两条高光路径')
    for (const path of new Set(touch)) {
      const value = current.get(path)
      if (value === undefined) throw Error('高光路径缺少事实 ' + path)
      write(path,'touch',`{"value":${value}}`)
    }
    previous = current
  }
  if (outcome.episodes?.length) {
    if (!gmFloorId || outcome.source !== 'scene') throw Error('分幕缺少场结算来源')
    const {zone,turns} = sceneFloors(db,checkpointId,gmFloorId)
    const add = db.prepare(`INSERT INTO episodes
      (episodeId,sourceEpisodeId,checkpointId,zoneId,gmFloorId,startFloorId,endFloorId,
       startTurn,endTurn,title,summary,digest,quote) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    let next = 1
    for (const step of outcome.episodes) {
      const {startTurn,endTurn} = step
      if (startTurn !== next || endTurn < startTurn || !turns[endTurn-1]) throw Error('分幕轮次超出本场对白')
      const id = randomUUID()
      add.run(id,step.sourceEpisodeId,checkpointId,zone,gmFloorId,turns[startTurn-1].id,turns[endTurn-1].id,
        startTurn,endTurn,step.title,step.summary,step.digest,step.quote)
      record(step.after,'episode',id,step.touch)
      next = endTurn + 1
    }
    if (next !== turns.length+1) throw Error('分幕没有覆盖全部对白')
  }
  record(outcome.state,outcome.runStart ? 'run' : outcome.source ?? 'action',executionId)
}
