// A work binds these lazy projections to one immutable checkpoint. Only projected
// values leave the reader. In particular, the writer never reads the GM source.
export type StatePath = `/${string}`
export type StateTier = 'ephemeral' | 'persistent'
type Levels<T> = {
  0?: () => T | undefined
  1?: () => T | undefined
}
export type StateNode<T = unknown> = {
  path: StatePath
  tier: StateTier
  /** Transient selection metadata, never persisted as a change or a highlight. */
  touched?: boolean
  focusable?: boolean
  hook?: 'open' | 'settled' | 'superseded' | 'expired'
  /** Stable evidence only. Exclude focus, visibility and other derived presentation changes. */
  persist?: () => unknown
  read: Levels<T> & { 2?: () => unknown }
} & (
  | { visibility: 'public' | 'gm_only' }
  | { visibility: 'masked'; writer: Levels<T> }
)

export type StateQuery = {
  perspective: 'gm' | 'writer'
  lod?: 0 | 1 | 2
  paths?: ReadonlySet<StatePath>
  tier?: StateTier
}
export interface StateFact<T = unknown> {
  path: StatePath
  tier: StateTier
  visibility: StateNode['visibility']
  lod: 0 | 1 | 2
  value: T
}

export type MutationSource = 'episode' | 'scene' | 'season' | 'action' | 'run'
export type EpisodeMemory = {
  episodeId: string
  digest: string
  quote: string
  reasons?: readonly string[]
}

export const memoryBudget = { directory: 500, scene: 1200, history: 800, episodes: 6, memoChars: 2000 } as const

// Use the workbench's CJK estimate throughout assembly and audit.
export function estimateTokens(text: string) {
  const wide = text.match(/[ᄀ-ᇿ⺀-꓏가-힯豈-﫿＀-￯]/gu)?.length ?? 0
  return Math.ceil(wide + (Array.from(text).length - wide) / 4)
}
/** Intermediate immutable states live only until the host computes this transaction's deltas. */
export type EpisodeStep<S> = {
  sourceEpisodeId: string
  title: string
  startTurn: number
  endTurn: number
  summary: string
  digest: string
  quote: string
  touch: readonly string[]
  after: S
}

export function projectState<T>(nodes: Iterable<StateNode<T>>, query: StateQuery & { lod?: 0 | 1 }): StateFact<T>[]
export function projectState(nodes: Iterable<StateNode>, query: StateQuery): StateFact[]
export function projectState(nodes: Iterable<StateNode>, query: StateQuery): StateFact[] {
  const { perspective, lod, paths, tier } = query
  const facts: StateFact[] = []
  if (perspective === 'writer' && lod === 2) return facts
  const levels = lod === undefined ? [0, 1] as const : [lod]
  const seen = new Set<StatePath>()
  for (const node of nodes) {
    const { path, visibility } = node
    if (paths && !paths.has(path)) continue
    if (tier && tier !== node.tier) continue
    if (perspective === 'writer' && visibility === 'gm_only') continue
    if (seen.has(path)) throw Error('重复的状态路径 ' + path)
    seen.add(path)
    const source = perspective === 'writer' && visibility === 'masked' ? node.writer : node.read
    for (const level of levels) {
      if (level !== 2 && node.hook && node.hook !== 'open' &&
          !(level === 1 && node.hook === 'settled' && node.touched)) continue
      const value = level === 2 ? node.read[2]?.() : source[level]?.()
      if (value !== undefined) facts.push({ path, tier: node.tier, visibility, lod: level, value })
    }
  }
  return facts
}

export {writerQuestion, queryHint, verification, verificationInstruction, type QueryMode} from './writer-query'
