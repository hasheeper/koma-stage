import type { Json } from '@koma/protocol'
import type { Change, Episode, RunInspection, StateInspection, StateReference } from '@koma/server/api'

type Path = StateReference['dest']
export type TreeMode = 'all' | 'diff' | 'linked'
export type VariableView = {checkpointId:string; mode:TreeMode; path:string; scope?:Episode}
export const operations = {add:'新增', remove:'移除', update:'更新', touch:'高光'}
export function pathName(parts: Path) {
  return parts.reduce<string>((path, key) => {
    if (typeof key === 'number') return path+'['+key+']'
    if (/^[a-zA-Z_$][\w$]*$/.test(key)) return path+(path ? '.' : '')+key
    return path+'['+JSON.stringify(key)+']'
  }, '')
}

export function containsPath(parent: string, child: string) {
  return !parent || child === parent || child.startsWith(parent+'.') || child.startsWith(parent+'[')
}

function branch(value?: Json): value is Json[] | Record<string,Json> {
  return !!value && typeof value === 'object'
}
function child(value: Json | undefined, key: string) {
  if (branch(value) && Object.hasOwn(value,key)) return (value as Record<string,Json>)[key]
}
function kind(value?: Json) {
  if (value === null) return 'null'
  return Array.isArray(value) ? 'array' : typeof value
}
export function display(value: Json) {
  if (!branch(value)) return JSON.stringify(value)
  const count = Object.keys(value).length || ''
  return Array.isArray(value) ? '['+count+']' : '{'+count+'}'
}

export interface TreeNode {
  path: string
  parts: Path
  label: string
  value: Json
  before?: Json
  type: string
  children: TreeNode[]
  action?: Exclude<Change['op'],'touch'>
  count: number
}

// undefined denotes an absent key. A whole subtree added or removed is one change.
export function stateTree(state: Json, previous: Json = state) {
  const nodes = new Map<string, TreeNode>()
  function build(before: Json | undefined, after: Json | undefined, parts: Path): TreeNode {
    const value = after === undefined ? before! : after
    const key = parts.at(-1)
    const path = pathName(parts)
    const same = kind(before) === kind(after)
    const node: TreeNode = {
      path, parts, label: typeof key === 'number' ? '['+key+']' : key === '' ? '""' : key ?? '$',
      value, before, type:kind(value), children:[], count:0,
    }
    nodes.set(path, node)
    if (before === undefined) node.action = 'add'
    else if (after === undefined) node.action = 'remove'
    else if (!same || (!branch(value) && before !== after)) node.action = 'update'
    if (branch(value)) {
      const keys = new Set(Object.keys(value))
      if (same && branch(before)) for (const k of Object.keys(before)) keys.add(k)
      for (const k of keys) {
        const item = child(value,k)
        const nested = build(same ? child(before,k) : item, item, parts.concat(Array.isArray(value) ? Number(k) : k))
        node.children.push(nested)
        node.count += nested.count
      }
    }
    if (node.action) node.count = 1
    return node
  }
  const root = build(previous,state,[])
  return {root, nodes}
}

export type StateTree = ReturnType<typeof stateTree>
export type VariableLink = {path: string; episode: Episode; mutation: Change; delta?: string}

export function targets(change: Change, refs: StateReference[], tree: StateTree) {
  if (!refs.length) return []
  const payload = change.payload
  const differences = change.op === 'update' && branch(payload) && 'before' in payload && 'after' in payload
    ? [...stateTree(payload.after,payload.before).nodes.values()].filter(n => n.action) : []
  const found = new Map<string, {path:string; delta?:string}>()
  for (const ref of refs) {
    if (ref.path !== change.path) continue
    const hits = differences.filter(n => ref.key.every((part,i) => part === n.parts[i]))
    if (ref.source === 'persist' && differences.length && !hits.length) continue
    const leaf = ref.source === 'persist' && hits.length === 1 ? hits[0] : undefined
    const path = pathName(ref.dest.concat(leaf?.parts.slice(ref.key.length) ?? []))
    const target = tree.nodes.get(path)
    if (!target || (change.op === 'remove' && target.action !== 'remove')) continue
    const delta = leaf?.action === 'update' && !branch(leaf.before) && !branch(leaf.value)
      ? display(leaf.before!)+' → '+display(leaf.value) : undefined
    found.set(path, {path,delta})
  }
  return [...found.values()]
}

function byFact(refs: StateReference[]) {
  const groups = new Map<string, StateReference[]>()
  for (const ref of refs) {
    const group = groups.get(ref.path) ?? []
    group.push(ref)
    groups.set(ref.path,group)
  }
  return groups
}

export function variableLinks(run: RunInspection, point: StateInspection, tree: StateTree) {
  const episodes = new Map(run.episodes.map(e => [e.episodeId,e]))
  // Checkpoints are newest first. Earlier views must not link to future episodes.
  const position = run.checkpoints.findIndex(p => p.id === point.checkpointId)
  if (position < 0) return []
  const visible = new Set(run.checkpoints.slice(position).map(p => p.id))
  const current = byFact(point.refs)
  const previous = byFact(point.previous?.refs ?? [])
  return run.mutations.flatMap(mutation => {
    const episode = episodes.get(mutation.sourceId)
    if (!episode || mutation.source !== 'episode' || mutation.checkpointId !== episode.checkpointId ||
        !visible.has(episode.checkpointId)) return []
    if (mutation.op === 'remove' && episode.checkpointId !== point.checkpointId) return []
    const refs = mutation.op === 'remove' ? previous : current
    return targets(mutation, refs.get(mutation.path) ?? [], tree).map(t => ({...t, episode, mutation}))
  })
}

export function relatedMemories(links: VariableLink[], path: string) {
  const direct = links.filter(link => containsPath(link.path, path))
  const matches = direct.length ? direct : links.filter(link => containsPath(path, link.path))
  const episodes = new Map<string,VariableLink>()
  for (const link of matches) {
    if (!episodes.has(link.episode.episodeId)) episodes.set(link.episode.episodeId,link)
  }
  return {nested:!!path && !direct.length && !!matches.length, links:[...episodes.values()]}
}

export function treeRows(tree: StateTree, view: VariableView, paths: Set<string>, open: Set<string>, more: Set<string>) {
  const rows: {node:TreeNode; depth:number; extra?:number}[] = []
  if (view.mode === 'diff' && !tree.root.count) return rows
  if (view.mode === 'linked' && !paths.size) return rows
  const scoped = view.mode === 'linked' ? [...paths] : undefined
  function visit(parent: TreeNode, depth: number) {
    let extra = 0
    for (const [index,node] of parent.children.entries()) {
      if (view.mode === 'diff' && parent.count && !parent.action && !node.count) continue
      if (scoped && !scoped.some(path => containsPath(path,node.path) || containsPath(node.path,path))) continue
      const long = parent.children.length > 16 && index >= 7
      const id = typeof node.value === 'string' && /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(node.value)
      if (view.mode === 'all' && (long || id) && !node.count && !containsPath(node.path,view.path)) {
        extra++
        if (!more.has(parent.path)) continue
      }
      rows.push({node,depth})
      if (node.children.length && open.has(node.path)) visit(node,depth+1)
    }
    if (extra) rows.push({node:parent,depth,extra})
  }
  if (tree.root.action || !['array','object'].includes(tree.root.type)) {
    rows.push({node:tree.root,depth:0})
    if (!open.has('')) return rows
  }
  visit(tree.root,0)
  return rows
}
