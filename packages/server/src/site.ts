import type {InspectorStyle} from './inspector'
import { resolve, relative, extname } from 'node:path'
import { readFile, stat } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { serve } from '@hono/node-server'
import { Hono, type Context } from 'hono'
import { getMimeType } from 'hono/utils/mime'
import type { Manifest } from '@koma/protocol'
import type { Ledger } from './ledger'
import { inside } from './app-package'
import { api } from './http'

export async function serveStage<S>(ledger: Ledger<S>, info: Manifest, options: {
  root: string; surfaceRoot: string; port: number; surfacePort: number; devUrl?: string; inspector: boolean; resumeSurface?:boolean; presentationRoot?:string; vocabulary?:InspectorStyle; modelLabels?:string[]
}) {
  const {root,surfaceRoot,port,surfacePort,devUrl,inspector} = options
  const workbench = resolve(import.meta.dirname, '../../workbench/dist')
  const hostname = '127.0.0.1'
  const origin = 'http://' + hostname + ':' + port,
    surfaceOrigin = 'http://' + hostname + ':' + surfacePort
  const entry = await inside(surfaceRoot, info.entries.surface)
  const surfaceURL = devUrl
    ? new URL(devUrl)
    : new URL(relative(surfaceRoot, entry), surfaceOrigin + '/')
  if (
    surfaceURL.protocol !== 'http:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(surfaceURL.hostname) ||
    surfaceURL.username ||
    surfaceURL.password
  )
    throw Error('开发入口须使用本机 HTTP 服务')
  surfaceURL.searchParams.set('hosted', '1')
  surfaceURL.searchParams.set('hostOrigin', origin)
  if(options.resumeSurface) surfaceURL.searchParams.set('entry','resume')

  function localSite(expected: string) {
    const app = new Hono()
    app.use('*', async (c, next) => {
      if (c.req.header('host') !== new URL(expected).host) return c.text('Unknown host', 403)
      const from = c.req.header('origin')
      if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && from !== expected)
        return c.text('Origin mismatch', 403)
      c.header('X-Content-Type-Options', 'nosniff')
      await next()
    })
    return app
  }
  async function asset(c: Context, root: string, publicSurface = false) {
    let path: string
    try {
      path = decodeURIComponent(c.req.path).replace(/^\/+/, '') || 'index.html'
    } catch {
      return c.notFound()
    }
    const isSurfaceAsset = (name: string) =>
      /^(prototype|references|design-studio)\//.test(name) &&
      (name === 'design-studio/space.mjs' || /\.(html|css|js|json|webp|png|jpe?g|svg|woff2?|ttf|otf|mp[34]|m4a|ogg|wav|webm|ktx2|bin|gltf|glb|avif|ico)$/i.test(name))
    if (publicSurface && !isSurfaceAsset(path)) return c.notFound()
    try {
      const file = await inside(root, path)
      if (publicSurface && !isSurfaceAsset(relative(root, file))) return c.notFound()
      const meta = await stat(file)
      if (!meta.isFile()) return c.notFound()
      const type = extname(file)==='.mjs' ? 'text/javascript' : getMimeType(extname(file)) ?? 'application/octet-stream'
      return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, {
        headers: { 'Content-Type': type, 'Content-Length': String(meta.size) },
      })
    } catch {
      return c.notFound()
    }
  }
  const site = localSite(surfaceOrigin)
  site.use('*', async (c, next) => {
    c.header('Content-Security-Policy', 'frame-ancestors ' + origin)
    await next()
  })
  site.get('*', (c) => {
    const path = c.req.path.slice(1)
    return asset(c, Object.hasOwn(info.entries.shared ?? {},path) ? root : surfaceRoot,true)
  })
  const surfaceServer = devUrl
    ? undefined
    : serve({ hostname, port: surfacePort, fetch: site.fetch })
  const host = localSite(origin)
  const recapRulesFile=options.vocabulary?.stream?.recapRulesFile
  host.route('/', api(ledger, info, surfaceURL.href, 'local', inspector,options.vocabulary,options.modelLabels,
    recapRulesFile ? async()=>JSON.parse(await readFile(await inside(options.presentationRoot ?? root,recapRulesFile),'utf8')) : undefined))
  host.get('*', (c) => asset(c, workbench))
  const hostServer = serve({ hostname, port, fetch: host.fetch }, () =>
    console.log('Koma Stage ' + origin),
  )
  return {hostServer,surfaceServer}
}
