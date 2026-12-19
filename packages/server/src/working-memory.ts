import type { DatabaseSync } from 'node:sqlite'
import { lensEntry, z, type AgentExtension, type ArchiveEpisode, type GameTool, type LoreCatalog,
  type TaskEvent, type ToolOutput, type WriterCall } from '@koma/protocol'
import {memoryBudget, projectState, type StatePath} from '@koma/protocol/state-vfs'
import { mergeLens } from '@koma/protocol/zone'
import { blame, episodeDetail, readEpisode, runPath } from './causality'
import { wire } from './models'
import { readRecord, sources, type Line } from './timeline'
import { recallEpisodes } from './recall'

const inspect = z.strictObject({
  paths: z.array(z.string().startsWith('/')).min(1).max(16),
  includeHistory: z.boolean().optional(),
})
const read = z.strictObject({episodeId:z.string().min(1),includeRawTurns:z.boolean().optional()})
const curate = z.strictObject({entries:z.array(lensEntry).min(1).max(16)})
const books = (catalog: LoreCatalog) => catalog.filter(b => b.scope === 'auxiliary' && b.enabled !== false)
const visibleHook = (hook?: string) => hook !== 'expired' && hook !== 'superseded'

// Capture the accepted checkpoint, never the session's moving head. The staged
// state can change through a tool, while its history stays bound to this branch.
export function workingMemory<S>(db: DatabaseSync, head: string, agent: AgentExtension<S>, event: TaskEvent) {
  // Scene facts created alongside published episodes may also have a local
  // snapshot. Let the work skip those duplicate sources, including suppressed ones.
  const coveredScenePaths = new Set(db.prepare(`${runPath}
    SELECT DISTINCT m.path FROM lineage l JOIN episode_mutations m ON m.checkpointId=l.id
    WHERE m.source='scene' AND m.op='add' AND EXISTS (
      SELECT 1 FROM episodes e WHERE e.checkpointId=l.id
    )`).all(head).map(row=>String(row.path)))
  let archive:ArchiveEpisode[] | undefined
  function search(state:S,catalog:LoreCatalog,question?:string) {
    if (!agent.searchMemory) return []
    // One immutable corpus per accepted head. A scene can own several disjoint episodes.
    archive ??= db.prepare(`${runPath}
      SELECT e.episodeId,e.checkpointId,e.title,e.digest,e.summary,e.quote,e.startTurn,e.endTurn,
        (SELECT json_group_array(DISTINCT path) FROM episode_mutations m
          WHERE m.checkpointId=l.id AND m.source='scene' AND m.op='add') AS scenePaths,
        (SELECT json_group_array(DISTINCT path) FROM episode_mutations m
          WHERE m.checkpointId=l.id AND m.source='episode' AND m.sourceId=e.episodeId) AS paths
      FROM lineage l JOIN episodes e ON e.checkpointId=l.id ORDER BY l.depth,e.startTurn DESC`)
      .all(head).map(row=>({...row,scenePaths:JSON.parse(String(row.scenePaths)),paths:JSON.parse(String(row.paths))}) as ArchiveEpisode)
    return agent.searchMemory(state,event,archive,catalog,question)
  }
  const nodes = (state: S, call?: WriterCall) => [...agent.stateVfs!(state,event,call)]
  const candidates = (state:S) => nodes(state).filter(n =>
    n.focusable && n.visibility !== 'gm_only' && visibleHook(n.hook)).map(n => n.path)
  const tools: Record<string,GameTool<S>> = {
    read_record: {
      description:'按交接备忘录的 [编号] 取回本周目对应原始互动或状态变化。',
      schema:z.strictObject({number:z.int().positive()}),
      execute(_state,input) {
        return {value:readRecord(db,head,agent,Number(input.number))}
      },
    },
    inspect_state: {
      description:'按完整路径读取当前事实。includeHistory 可附本周目路径变化，episode 来源的 sourceId 可供 read_episode 查询。',
      schema:inspect,
      execute(state,input) {
        const {paths, includeHistory} = inspect.parse(input)
        const requested = new Set(paths as StatePath[])
        const facts = projectState(nodes(state),{perspective:'gm',lod:2,paths:requested})
        return {value:wire([...requested].map(path => ({
          path, value:facts.find(f => f.path === path)?.value ?? null,
          ...(includeHistory && {history:blame(db,head,path)}),
        })))}
      },
    },
    read_episode: {
      description:'按宿主 episodeId 查阅可达分幕的完整摘要、留影与实际变化。includeRawTurns 可附原始轮次。',
      schema:read,
      execute(_state,input) {
        const {episodeId,includeRawTurns} = read.parse(input)
        const result = (includeRawTurns ? readEpisode : episodeDetail)(db,head,episodeId)
        return {value:result ? wire(result) : {found:false}}
      },
    },
    curate_scene_context: {
      description:'调焦本场 Writer。target 为 path、episode 或 book，id 取自索引或下钻结果。select 选入，emphasize 前景突出并可附 hint，de_emphasize 简写，suppress 移出。同一目标以最后一次为准。',
      schema:curate,
      execute(state,input,_event,catalog=[]): ToolOutput {
        const current = agent.sceneLens?.(state,event)
        if (!current || !agent.prepareLens) return {value:{accepted:false}}
        const changes = curate.parse(input).entries
        const paths = new Set<string>(candidates(state))
        const ids = new Set(books(catalog).map(b=>b.bookId))
        for (const item of changes) {
          const allowed = item.target === 'path' ? paths.has(item.id) : item.target === 'book' ?
            ids.has(item.id) : !!episodeDetail(db,head,item.id)
          if (!allowed) return {value:{accepted:false,unavailable:item.id}}
        }
        const lens = mergeLens(current,changes)
        return {
          value:{accepted:true},
          mutation:agent.prepareLens(lens),
        }
      },
    },
  }
  if (!agent.prepareLens || !agent.sceneLens) delete tools.curate_scene_context
  function recall(state:S, call?:WriterCall) {
    const lens = call ? agent.sceneLens?.(state,event) ?? [] : []
    const suppressed = new Set(lens.filter(x=>x.target==='path' && x.mode==='suppress').map(x=>x.id))
    const paths = nodes(state,call).filter(n => n.tier === 'persistent' && n.touched &&
      visibleHook(n.hook) && !suppressed.has(n.path)).map(n=>n.path)
    // Reserve a fixed share in every Writer prefix, even on a miss or a later rewrite.
    const limits=call && agent.searchMemory ? {episodes:memoryBudget.episodes-2,history:300} : undefined
    return recallEpisodes(db,head,paths,lens,limits)
  }
  function index(state:S,catalog:LoreCatalog) {
    const memo = nodes(state).find(n=>n.path==='/notes/gm_memo' && n.visibility==='gm_only')?.read[0]?.()
    return {
      ...(typeof memo==='string' && {gm_memo:[...memo].slice(0,memoryBudget.memoChars).join('')}),
      paths:candidates(state),
      books:books(catalog).map(({bookId,name})=>({bookId,name})),
      lens:agent.sceneLens?.(state,event),
    }
  }
  const since = (line:Line) => sources(db,agent,head,line.turns.at(-1)?.id ?? line.anchor,false,!!line.turns.length)
  return {tools,recall,index,coveredScenePaths,since,search}
}

export type WorkingMemory<S> = ReturnType<typeof workingMemory<S>>
