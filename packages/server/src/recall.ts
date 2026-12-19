import type { DatabaseSync } from 'node:sqlite'
import type { EpisodeMemory, LensEntry } from '@koma/protocol'
import { estimateTokens, memoryBudget } from '@koma/protocol/state-vfs'
import { runPath } from './causality'

type Hit = { path: string; op: string }
type Candidate = EpisodeMemory & { hits: Hit[] }
type Limits = { episodes: number; history: number }

// Rows are ordered newest first. Count every matching path even when a second
// path, a recent turn or a director selection supplied the winning reason.
export function selectEpisodes(rows: Candidate[], lens: readonly LensEntry[], limits: Limits = memoryBudget) {
  const modes = new Map(lens.filter(x => x.target === 'episode').map(x => [x.id, x.mode]))
  const paths = new Map<string, { hard: Set<string>; touches: Set<string> }>()
  const ranking = new Map<string, { rank: number; reasons: Set<string> }>()
  function nominate(id: string, rank: number, reason: string) {
    const entry = ranking.get(id) ?? { rank, reasons: new Set<string>() }
    entry.rank = Math.min(rank, entry.rank)
    entry.reasons.add(reason)
    ranking.set(id, entry)
  }
  for (const [index, row] of rows.entries()) {
    const id = row.episodeId
    const mode = modes.get(id)
    if (mode === 'suppress') continue
    if (mode) nominate(id, mode === 'de_emphasize' ? 4 : 0, 'lens')
    if (index < 2) nominate(id, 2, 'recent')
    for (const {path, op} of row.hits) {
      const group = paths.get(path) ?? { hard: new Set<string>(), touches: new Set<string>() }
      if (op === 'touch') group.touches.add(id)
      else group.hard.add(id)
      paths.set(path, group)
    }
  }
  for (const [path, {hard, touches}] of paths) {
    const ids = [...hard]
    if (ids.length) {
      nominate(ids.at(-1)!, 1, 'origin:' + path)
      nominate(ids[0], 1, 'latest:' + path)
    }
    for (const id of touches) nominate(id, 3, 'touch:' + path)
  }
  const candidates = rows.filter(row => ranking.has(row.episodeId))
    .sort((a,b) => ranking.get(a.episodeId)!.rank - ranking.get(b.episodeId)!.rank)
  const counts = new Map<string, number>()
  const episodes: EpisodeMemory[] = []
  let tokens = 0
  for (const {episodeId, digest, quote, hits} of candidates) {
    if (episodes.length >= limits.episodes) break
    const related = new Set(hits.map(hit => hit.path))
    if ([...related].some(path => (counts.get(path) ?? 0) >= 2)) continue
    const cost = estimateTokens('· ' + digest + ' · ' + quote + '\n')
    if (tokens + cost > limits.history) break
    tokens += cost
    for (const path of related) counts.set(path, (counts.get(path) ?? 0) + 1)
    const reasons = ranking.get(episodeId)!.reasons
    for (const path of related) {
      if (![...reasons].some(r => r.endsWith(':' + path))) reasons.add('path:' + path)
    }
    episodes.push({episodeId, digest, quote, reasons: [...reasons]})
  }
  return { episodes, tokens }
}

export function recallEpisodes(db: DatabaseSync, head: string, paths: string[], lens: readonly LensEntry[], limits?:Limits) {
  const picked = lens.filter(x => x.target === 'episode').map(x => x.id)
  const rows = db.prepare(`${runPath}, visible AS (
    SELECT e.episodeId, e.digest, e.quote, row_number() OVER (ORDER BY l.depth,e.startTurn DESC) AS recency
    FROM episodes e JOIN lineage l ON l.id=e.checkpointId
  )
  SELECT v.*, m.path, m.op FROM visible v
    LEFT JOIN episode_mutations m ON m.source='episode' AND m.sourceId=v.episodeId
      AND m.path IN (SELECT value FROM json_each(?))
    WHERE v.recency<=2 OR m.path IS NOT NULL OR v.episodeId IN (SELECT value FROM json_each(?))
    ORDER BY v.recency,m.ordinal`).all(head, JSON.stringify(paths), JSON.stringify(picked))
  const candidates = new Map<string, Candidate>()
  for (const row of rows) {
    const id = String(row.episodeId)
    const entry: Candidate = candidates.get(id) ?? {
      episodeId:id, digest:String(row.digest), quote:String(row.quote), hits:[],
    }
    if (row.path) entry.hits.push({path:String(row.path), op:String(row.op)})
    candidates.set(id,entry)
  }
  return selectEpisodes([...candidates.values()],lens,limits)
}
