import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Readable, Transform } from 'node:stream'
import type { ServerResponse } from 'node:http'
import type { Hono } from 'hono'
import { gt } from 'semver'
import { type Boot, type Pending, clearFolder, move, paths, readPending, writeJSON } from './installation'
import { type Feed, decision, readEnvelope, verifyPatch } from './update-package'
import { stageVersion, protocolVersion, viewSchemaVersion } from './versions'

async function remote(url:string, timeout:number) {
  const response = await fetch(url,{signal:AbortSignal.timeout(timeout),redirect:'error',cache:'no-cache'})
  if (!response.ok || !response.body) throw Error('更新源响应 ' + response.status)
  return Readable.fromWeb(response.body as import('node:stream/web').ReadableStream<Uint8Array>)
}

function message(error:unknown) {
  if (error instanceof Error && error.name === 'TimeoutError') return '连接超时，请稍后重试'
  return error instanceof Error && error.name === 'Error' ? error.message : '检查网络或更新文件后重试'
}

export class Updates {
  private readonly boot:Boot
  private readonly files:ReturnType<typeof paths>
  private checkedAt?:number
  private feed?:Feed
  private envelope?:string
  private failure?:string
  private broken=false
  private checking?:Promise<void>
  private downloading=false
  private received=0
  private pending?:Pending
  private ready=false
  private closing=false
  private writes=0
  private ledgers = new Set<{readonly busy:boolean}>()
  constructor(boot:Boot) {
    this.boot=boot
    this.files=paths(boot.root,boot.config.appId)
  }
  onReady(data:unknown) {
    if (!data || typeof data!=='object' || !('ready' in data) || data.ready!==this.boot.bootId) return
    this.ready=true
    this.broken='broken' in data && !!data.broken
    if ('result' in data) this.boot.installed.result=String(data.result)
  }
  track(ledger:{readonly busy:boolean}) { this.ledgers.add(ledger) }

  private status() {
    const {config,installed,token,bootId}=this.boot
    const target=this.feed?.apps[config.appId]
    const plan=target && decision(config,target,this.broken)
    return {
      appId:config.appId,release:config.release,stageVersion,protocolVersion,viewSchemaVersion,
      token,bootId,ready:this.ready,broken:this.broken,offline:config.source==='off',
      previous:installed.previous,result:installed.result,checkedAt:this.checkedAt,
      checking:!!this.checking,downloading:this.downloading,received:this.received,
      error:this.failure,pending:this.pending?.to,target,plan,
      stageNotes:this.feed?.stage.version===stageVersion ? this.feed.stage.notes : undefined,
      host:this.feed && gt(this.feed.stage.version,stageVersion) ? this.feed.stage : undefined,
    }
  }

  private async check() {
    this.failure=undefined
    const {config}=this.boot
    try {
      const body=await remote(config.source,3000)
      let length=0
      const chunks:Buffer[]=[]
      for await (const chunk of body) {
        length+=chunk.length
        if (length>1024*1024) throw Error('清单过大')
        chunks.push(chunk)
      }
      const raw=Buffer.concat(chunks).toString('utf8')
      this.feed=readEnvelope(raw,config)
      this.envelope=raw
      this.checkedAt=Date.now()
      await writeJSON(join(this.files.work,'last-check.json'),this.checkedAt)
    } catch (error) {
      this.envelope=undefined
      this.feed=undefined
      this.failure=message(error)
    }
  }

  private async download(target:Feed['apps'][string], raw:string) {
    const files=this.files
    const {config}=this.boot
    this.downloading=true
    this.received=0
    this.failure=undefined
    try {
      await clearFolder(files.staging)
      await mkdir(files.staging)
      const file=join(files.staging,'patch.zip')
      const meter=new Transform({
        transform:(chunk,_,next)=>{
          this.received+=chunk.length
          if (this.received>target.sizeBytes) return next(Error('下载大小异常'))
          next(null,chunk)
        },
      })
      await pipeline(await remote(target.patchUrl,600000),meter,createWriteStream(file,{flags:'wx'}))
      await verifyPatch(file,config,target)
      await writeJSON(join(files.staging,'version.json'),JSON.parse(raw))
      await clearFolder(files.ready)
      await move(files.staging,files.ready)
      await this.queue('update',target.release,target.sha256)
    } catch (error) {
      await clearFolder(files.staging).catch(()=>{})
      this.failure=message(error)
    } finally {
      this.downloading=false
    }
  }

  private async queue(operation:Pending['operation'], to:string, sha256?:string) {
    const {config}=this.boot
    const job:Pending={
      id:randomUUID(), appId:config.appId, from:config.release, to, sha256,
      phase:'ready', operation, broken:this.broken,
    }
    await writeJSON(this.files.pending,job)
    this.pending=job
  }

  async register(host:Hono, stop:()=>void) {
    const {config,installed}=this.boot
    const last=Number(await readFile(join(this.files.work,'last-check.json'),'utf8').catch(()=>''))
    if (Number.isFinite(last) && last>0) this.checkedAt=last
    const active=()=>this.ready && !this.closing
    host.get('/api/updates/status',c=>c.json(this.status()))
    host.post('/api/updates/check',async c=>{
      if (!active() || this.downloading || this.pending || config.source==='off') return c.json(this.status())
      this.checking ??= this.check().finally(()=>{this.checking=undefined})
      await this.checking
      return c.json(this.status())
    })
    host.post('/api/updates/download',async c=>{
      const body=await c.req.json<{appId:string}>().catch(()=>null)
      if (!active() || body?.appId!==config.appId || this.checking) return c.json({code:'BUSY'},409)
      if (this.downloading || this.pending) return c.json(this.status())
      const target=this.feed?.apps[config.appId]
      if (!this.envelope || !target || !['app_patch','repair'].includes(decision(config,target,this.broken).kind))
        return c.json({code:'NO_PATCH'},409)
      void this.download(target,this.envelope)
      return c.json(this.status())
    })
    host.post('/api/updates/:operation',async c=>{
      const operation=c.req.param('operation')
      if (!['restart','rollback'].includes(operation)) return c.notFound()
      if (!active() || this.writes || this.downloading || [...this.ledgers].some(ledger=>ledger.busy))
        return c.json({code:'BUSY'},409)
      if (operation==='rollback' ? !installed.previous : !this.pending) return c.json({code:'NO_TARGET'},409)
      this.closing=true
      try {
        if (operation==='rollback') await this.queue('rollback',installed.previous!)
        const task=await readPending(this.files.pending)
        if (!task || task.id!==this.pending?.id) throw Error('补丁记录丢失或已变更')
        const outgoing=(c.env as {outgoing:ServerResponse}).outgoing
        // The launcher takes over only after the browser has received the acknowledgement.
        outgoing.once('finish',()=>setImmediate(stop))
        outgoing.once('close',()=>{ if (!outgoing.writableFinished) this.closing=false })
        return c.json({ok:true,bootId:this.boot.bootId})
      } catch (error) {
        this.closing=false
        return c.json({message:message(error)},500)
      }
    })
    host.use('*',async(c,next)=>{
      if (c.req.method==='GET' || c.req.method==='HEAD') return next()
      if (!active()) return c.json({code:'BUSY'},409)
      this.writes++
      try { await next() } finally { this.writes-- }
    })
  }
}

export type UpdateStatus = ReturnType<Updates['status']>
