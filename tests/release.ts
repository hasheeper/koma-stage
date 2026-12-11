import { execFileSync } from 'node:child_process'
import { open, readdir, realpath } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { loadApp } from '../packages/server/src/app-package'
type Package = {
  path: string
  dependencies?: Record<string, Package>
  optionalDependencies?: Record<string, Package>
}
const packages = JSON.parse(
  execFileSync('pnpm', ['list', '-r', '--prod', '--depth', 'Infinity', '--json'], { encoding: 'utf8' }),
) as Package[]
const roots = new Set<string>()
function visit(p: Package) {
  if (roots.has(p.path)) return
  roots.add(p.path)
  for (const child of Object.values({ ...p.dependencies, ...p.optionalDependencies })) visit(child)
}
for (const pkg of packages) visit(pkg)
const app = resolve(process.argv[2] ?? '../project-lutie/dist-koma/lutie.koma-app')
await loadApp(app)
const seen = new Set<string>()
let files = 0
async function inspect(dir: string) {
  const actual = await realpath(dir)
  if (seen.has(actual)) return
  seen.add(actual)
  for (const file of await readdir(actual, { withFileTypes: true })) {
    if (file.name === 'node_modules') continue
    const path = join(actual, file.name)
    if (file.isDirectory()) {
      await inspect(path)
      continue
    }
    if (/\.(?:node|dylib|so(?:\.\d+)*|dll|exe)$/i.test(file.name)) throw Error('原生依赖 ' + path)
    const f = await open(path)
    try {
      const header = Buffer.alloc(4)
      await f.read(header, 0, 4, 0)
      if (
        header.subarray(0, 2).toString() === 'MZ' ||
        [
          '7f454c46',
          'feedface',
          'feedfacf',
          'cefaedfe',
          'cffaedfe',
          'cafebabe',
          'bebafeca',
          'cafebabf',
          'bfbafeca',
        ].includes(header.toString('hex'))
      )
        throw Error('原生可执行文件 ' + path)
      files++
    } finally {
      await f.close()
    }
  }
}
for (const root of roots) {
  if (root === process.cwd()) continue
  await inspect(root.startsWith(resolve('packages') + '/') ? join(root, 'dist') : root)
}
await inspect(app)
console.log('生产依赖、三包产物与作品包通过二进制检查，共 ' + files + ' 个文件。')
