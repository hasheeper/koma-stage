import type { StateNode } from '@koma/protocol/state-vfs'

type Path = (string | number)[]
export type StateReference = {
  path: string
  key: Path
  dest: Path
  source: 'persist' | 'read'
}

// Identity is available only while the projection and checkpoint share the same objects.
// A composed fact may point to several independent branches of the state.
export function stateReferences(state: unknown, nodes?: Iterable<StateNode>) {
  const references: StateReference[] = []
  if (!nodes) return references
  const paths = new WeakMap<object, Path | null>()
  function walk(value: unknown, path: Path, visit: (value: object, path: Path) => boolean) {
    if (!value || typeof value !== 'object' || !visit(value,path)) return
    for (const [key, child] of Object.entries(value)) {
      walk(child, path.concat(Array.isArray(value) ? Number(key) : key), visit)
    }
  }
  walk(state, [], (value, path) => {
    paths.set(value, paths.has(value) ? null : path)
    return true
  })
  for (const node of nodes) {
    if (node.tier !== 'persistent' || !node.persist) continue
    const collect = (value: unknown, source: StateReference['source']) => {
      walk(value, [], (object, key) => {
        const dest = paths.get(object)
        if (dest) references.push({path:node.path, key, dest, source})
        return dest === undefined
      })
    }
    const start = references.length
    collect(node.persist(), 'persist')
    if (references.length === start) collect(node.read[2]?.(), 'read')
  }
  return references
}
