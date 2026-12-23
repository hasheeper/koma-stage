import {compatible, saveLineFor} from './versions'
import type { Updates } from './updates'
import type {InspectorStyle} from './inspector'
import { resolve, relative, extname, basename, posix, sep } from 'node:path'
import { readFile, realpath, stat } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { serve } from '@hono/node-server'
import { Hono, type Context } from 'hono'
import { getMimeType } from 'hono/utils/mime'
import type { Manifest } from '@koma/protocol'
import type { Ledger } from './ledger'
import { inside,verifyApp } from './app-package'
import type { DatabaseSync } from 'node:sqlite'
import type { ModelSettings } from './model-settings'
import { api,settingsApi } from './http'

type Options = {
  root: string; surfaceRoot: string; port: number; surfacePort: number; devUrl?: string; inspector: boolean; resumeSurface?:boolean; presentationRoot?:string; vocabulary?:InspectorStyle; modelLabels?:string[]
}
export async function serveStage<S>(ledger:Ledger<S>,info:Manifest,options:Options) {
  const {hostServer,surfaceServers}=await serveLibrary([{
    ...options,info,load:async()=>({ledger,vocabulary:options.vocabulary}),
  }],options.port,options.inspector,ledger.db,ledger.settings)
  return {hostServer,surfaceServer:surfaceServers[0]}
}
type Registration<S>=Options & {info?:Manifest;load:()=>Promise<{ledger:Ledger<S>;vocabulary?:InspectorStyle}>}

export async function serveLibrary<S>(works:Registration<S>[],port:number,inspector:boolean,db:DatabaseSync,settings?:ModelSettings,updates?:Updates,stop?:()=>void) {
  const workbench = resolve(import.meta.dirname, '../../workbench/dist')
  const hostname = '127.0.0.1'
  const origin = 'http://'+hostname+':'+port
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
  async function asset(c: Context, root: string, allowed?: (path:string)=>boolean) {
    let path: string
    try {
      path = decodeURIComponent(c.req.path).replace(/^\/+/, '') || 'index.html'
    } catch {
      return c.notFound()
    }
    if (allowed && !allowed(path)) return c.notFound()
    try {
      const file = await inside(root, path)
      if (allowed && !allowed(relative(root, file).split(sep).join('/'))) return c.notFound()
      const meta = await stat(file)
      if (!meta.isFile()) return c.notFound()
      const type = extname(file)==='.mjs' ? 'text/javascript' : getMimeType(extname(file)) ?? 'application/octet-stream'
      return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, {
        headers: { 'Cache-Control':'no-cache', 'Content-Type': type, 'Content-Length': String(meta.size) },
      })
    } catch {
      return c.notFound()
    }
  }
  const host=localSite(origin)
  if (updates && stop) await updates.register(host,stop)
  if (!inspector) host.get('/',c=>c.req.query('view') ? asset(c,workbench) : c.redirect('/?view=play'))
  const surfaceServers:ReturnType<typeof serve>[]=[]
  const apps:{key:string;appId:string;release:string;saveLine?:string;title:string;cover?:string;problem?:string}[]=[]
  if (inspector && settings) host.route('/',settingsApi(settings))
  const recent=db.prepare(`SELECT s.id,s.name,s.release,s.saveLine,s.lastPlayed,b.name AS branch,b.id AS branchId,b.head
    FROM sessions s JOIN branches b ON b.id=s.branchId WHERE s.app=?
    AND s.archivedAt IS NULL AND b.archivedAt IS NULL ORDER BY s.lastPlayed DESC,s.rowid DESC`)
  host.get('/api/apps',c=>c.json({modelsEnabled:inspector && !!settings,updatesEnabled:!!updates,apps:apps.map(item=>{
    const sessions=item.problem ? [] : recent.all(item.appId)
      .filter(row=>compatible(item.appId,item,{release:String(row.release),saveLine:row.saveLine as string|null}))
    return {...item,count:sessions.length,recent:sessions.slice(0,10).map(s=>({...s,name:s.name || '本地观测'}))}
  })}))
  for (const [index,options] of works.entries()) {
    const {root,surfaceRoot,surfacePort,devUrl}=options
    const key=String(index)
    try {
      const info=options.info ?? (await verifyApp(root)).info
      if (apps.some(app=>app.appId===info.appId && (app.release===info.release || compatible(info.appId,app,info))))
        throw Error('该版本已注册')
      const publicRoot=await realpath(surfaceRoot)
      const packageRoot=await realpath(root)
      const entry=await inside(publicRoot,info.entries.surface)
      const surface=relative(publicRoot,entry).split(sep).join('/')
      const directory=posix.dirname(surface)
      const dirs=info.entries.publicDirs ?? (directory==='prototype'
        ? ['prototype','references','design-studio'] : [directory])
      const allowed=(name:string) => name!==info.entries.server.path &&
        (name===surface || dirs.some(dir=>name.startsWith(dir+'/'))) &&
        /\.(html|css|m?js|json|webp|png|jpe?g|svg|woff2?|ttf|otf|mp[34]|m4a|ogg|wav|webm|ktx2|bin|gltf|glb|avif|ico)$/i.test(name)
      if (!devUrl && (!allowed(surface) || !/\.html$/i.test(surface))) throw Error('作品 Surface 入口必须是可公开访问的 HTML')
      const surfaceOrigin='http://'+hostname+':'+surfacePort
      const surfaceURL=devUrl ? new URL(devUrl) : new URL(surface,surfaceOrigin+'/')
      if (surfaceURL.protocol!=='http:' || !['127.0.0.1','localhost','[::1]'].includes(surfaceURL.hostname) ||
        surfaceURL.username || surfaceURL.password) throw Error('开发入口须使用本机 HTTP 服务')
      surfaceURL.searchParams.set('hosted','1')
      surfaceURL.searchParams.set('release',info.release)
      surfaceURL.searchParams.set('hostOrigin',origin)
      if(options.resumeSurface) surfaceURL.searchParams.set('entry','resume')
      let cover:string|undefined
      const file=info.catalog?.cover
      if (file && /\.(webp|png|jpe?g|avif)$/i.test(file)) {
        const picture=await inside(root,file)
        cover='/api/covers/'+key
        host.get(cover,async()=>new Response(await readFile(picture),{headers:{'Cache-Control':'no-cache','Content-Type':getMimeType(extname(file))!}}))
      }
      apps.push({key,appId:info.appId,release:info.release,saveLine:saveLineFor(info.appId,info) ?? undefined,title:info.catalog?.title ?? info.appId,cover})
      if (!devUrl) {
        const site=localSite(surfaceOrigin)
        site.use('*',async(c,next)=>{
          c.header('Content-Security-Policy','frame-ancestors '+origin)
          await next()
        })
        site.get('*',c=>asset(c,Object.hasOwn(info.entries.shared ?? {},c.req.path.slice(1)) ? packageRoot : publicRoot,allowed))
        surfaceServers.push(serve({hostname,port:surfacePort,fetch:site.fetch}))
      }
      async function runtime() {
        const {ledger,vocabulary}=await options.load()
        updates?.track(ledger)
        const rules=vocabulary?.stream?.recapRulesFile
        return api(ledger,info,surfaceURL.href,index===0 ? 'local' : 'local-'+info.appId+'-'+info.release,
          inspector,vocabulary,options.modelLabels,rules ?
            async()=>JSON.parse(await readFile(await inside(options.presentationRoot ?? root,rules),'utf8')) : undefined)
      }
      let runtimeApi:ReturnType<typeof runtime>|undefined
      const prefix=index===0 ? '' : '/works/'+key
      host.get(prefix+'/api/apps/'+encodeURIComponent(info.appId)+'/sessions',async c=>{
        const routes=await (runtimeApi ??= runtime())
        return routes.request('/api/sessions')
      })
      host.all(prefix+'/api/*',async c=>{
        try {
          const routes=await (runtimeApi ??= runtime())
          const url=new URL(c.req.url)
          url.pathname=url.pathname.slice(prefix.length)
          return routes.fetch(prefix ? new Request(url,c.req.raw) : c.req.raw)
        } catch {
          runtimeApi=undefined
          return c.json({message:'作品加载失败，请核对作品版本与入口。'},503)
        }
      })
    } catch (error) {
      apps.push({key,title:basename(root),appId:'',release:'',problem:
        error instanceof Error && /^(作品|共享|该版本|开发入口)/.test(error.message) ? error.message : '作品清单或资源不完整'})
    }
  }
  host.get('*', (c) => asset(c, workbench))
  const hostServer = serve({ hostname, port, fetch: host.fetch }, () =>
    console.log('Koma Stage ' + origin),
  )
  return {hostServer,surfaceServers}
}
