import {cards,progressEvent} from './reading'
export type {Card,ReadingRow} from './reading'
export type AuditFloor=ReturnType<Ledger<unknown>['history']>[number]
import {presentRecaps} from './recap-display'
import {loreLibrary} from './lore-library'
import { probe, discovery, settingsInput, SettingsError } from './settings-contract'
import { inspectorConfig, inspectorStyle,type InspectorStyle } from './inspector'
import { Hono, type Context } from 'hono'
import { validator } from 'hono/validator'
import { streamSSE } from 'hono/streaming'
import {
  folioRequest, replayRequest, command, identity, publicActivitySpec, sameMount, z,
  type Manifest, type Snapshot, type Receipt, type Identity, type SurfaceActivity, type ExecutionEvent,
} from '@koma/protocol'
import { Ledger, Rejected, saveTarget } from './ledger'
import { activityProjector } from './surface-activity'
const mountBody = z.object({ mountId: z.uuid(),target:saveTarget.optional(),resume:z.boolean().optional() })
const named=z.object({name:z.string().trim().min(1).max(64)})
const slotChange=folioRequest.pick({slot:true,version:true,note:true,expectedCheckpointId:true})
  .extend({operation:z.enum(['save','note','delete'])})
const lookupBody = identity.extend({ sourceBranchId: z.string(), clientRequestId: z.string() })
const detailBody=identity.extend({previous:z.string().min(1).optional()})
const readingBody=detailBody.extend({zoneId:z.string().min(1).optional(),floorIds:z.array(z.string().min(1)).min(1).optional()})
const inspectionBody = identity.extend({ checkpointId: z.string().min(1) })
const contextAction=inspectionBody.extend({action:z.enum(['start','schedule','cancel','stop']),jobId:z.uuid().optional()})
const archiveBody=inspectionBody.extend({cut:z.string().min(1),number:z.int().positive().optional()})
export type ContextInspection = NonNullable<ReturnType<Ledger<unknown>['inspectContext']>>
export type ArchiveInspection = ReturnType<Ledger<unknown>['inspectArchive']>
const turnsBody = inspectionBody.extend({episodeId:z.string().min(1)})
export type { Episode, Change } from './causality'
export type { StateReference } from './state-references'
export type RunInspection = ReturnType<Ledger<unknown>['inspectRun']>
export type StateInspection = ReturnType<Ledger<unknown>['inspectState']>
export type EpisodeTurns = ReturnType<Ledger<unknown>['inspectTurns']>
const replayBody = identity.extend({expectedCheckpointId:z.string(),clientRequestId:z.uuid(),operation:z.enum(['resume','retry','reroll']),attempt:z.int().positive().optional()})
export function settingsApi(center?:import('./model-settings').ModelSettings) {
  function settings() {
    if (!center) throw new SettingsError('此服务没有启用宿主模型编辑',404)
    return center
  }
  const routes=new Hono()
  routes.use('/api/settings/*',async (c,next)=>{
    c.header('Cache-Control','no-store')
    await next()
  })
  routes.onError((err,c)=>{
    if(err instanceof SettingsError) return c.json({message:err.message},err.status)
    const invalid=err instanceof z.ZodError
    return c.json({message:invalid ? '请核对供应商名称、基础地址和模型绑定' : '宿主未能完成设置操作'},invalid ? 400 : 500)
  })
  return routes
    .get('/api/settings/models',c=>c.json(settings().read()))
    .put('/api/settings/models',validator('json',v=>settingsInput.parse(v)),c=>c.json(settings().save(c.req.valid('json'))))
    .post('/api/settings/models/test',validator('json',v=>probe.parse(v)),async c=>{
      const input=c.req.valid('json'), store=settings()
      return c.json(await store.test(store.source(input),input.modelId,input))
    })
    .post('/api/settings/models/discover',validator('json',v=>discovery.parse(v)),async c=>
      c.json(await settings().discover(settings().source(c.req.valid('json')))))
}
export function api<S>(
  ledger: Ledger<S>,
  info: Manifest,
  surface: string,
  defaultSessionId: string,
  inspector = true,
  vocabulary: InspectorStyle=inspectorStyle.parse({}),
  modelLabels:readonly string[]=[],
  loadRecapRules?:()=>Promise<unknown>,
) {
  const session=(c:Context)=>c.req.header('x-stage-session') ?? c.req.query('session') ?? defaultSessionId
  const activity = publicActivitySpec.safeParse(ledger.extension.publicActivity).data
  const listeners = new Set<(message: SurfaceActivity) => void>()
  if (activity) {
    // Pair once per work, so a reconnect can receive the next live step without replaying history.
    const project = activityProjector(activity)
    ledger.journal.observers.add(event => {
      const message = project(event)
      if (message) for (const send of listeners) send(message)
    })
  }
  function inspect<T extends Identity>(input:T, c:Context) {
    c.header('Cache-Control','no-store')
    if (!inspector || input.sessionId !== session(c)) throw new Rejected('INVALID_ACTION')
    return input
  }
  async function read(scope:z.infer<typeof readingBody>,signal:AbortSignal) {
    const {rows,...meta}=ledger.reading(scope,scope)
    const projected=await presentRecaps(rows,loadRecapRules,signal)
    const chronological=projected.reverse()
    return {...meta,cards:scope.zoneId ? chronological : cards(ledger.db,chronological)}
  }
  const point = validator('json',(raw,c)=>inspect(inspectionBody.parse(raw),c))
  const subscribers = new Set<(s: Snapshot, receipt?: Receipt) => void>()
  const publish = (s: Snapshot, r?: Receipt) => {
    for (const fn of subscribers) fn(s, r)
  }
  const app = new Hono()
  app.onError((err,c)=>{
    const code =
      err instanceof Rejected ? err.code : err instanceof z.ZodError ? 'INVALID_ACTION' : 'UNAVAILABLE'
    return c.json(
      { code, ...(err instanceof Rejected && err.executionId && ledger.journal.failureInfo(err.executionId)), retryable: ['HEAD_STALE', 'UNAVAILABLE'].includes(code) },
      code === 'UNAVAILABLE' ? 500 : 409,
    )
  })
  return app
    .route('/',settingsApi(inspector ? ledger.settings : undefined))
    .post('/api/inspection/context',point,c=>{
      const input=c.req.valid('json')
      return c.json(ledger.inspectContext(input,input.checkpointId))
    })
    .post('/api/inspection/compact',validator('json',(raw,c)=>inspect(contextAction.parse(raw),c)),c=>{
      const input=c.req.valid('json')
      return c.json(ledger.manageContext(input,input.checkpointId,input.action,input.jobId))
    })
    .post('/api/inspection/archive',validator('json',(raw,c)=>inspect(archiveBody.parse(raw),c)),c=>{
      const input=c.req.valid('json')
      return c.json(ledger.inspectArchive(input,input.checkpointId,input.cut,input.number))
    })
    .post('/api/inspection/run',point,c=>{
      const input=c.req.valid('json')
      return c.json(ledger.inspectRun(input,input.checkpointId))
    })
    .post('/api/inspection/state',point,c=>{
      const input=c.req.valid('json')
      return c.json(ledger.inspectState(input,input.checkpointId))
    })
    .post('/api/inspection/turns',validator('json',(raw,c)=>inspect(turnsBody.parse(raw),c)),c=>{
      const input=c.req.valid('json')
      return c.json(ledger.inspectTurns(input,input.checkpointId,input.episodeId))
    })
    .get('/api/sessions',c=>{
      const {sessions,otherVersions}=ledger.catalog()
      return c.json({sessions:ledger.directory(sessions),otherVersions,slots:ledger.extension.saveSlots ?? []})
    })
    .post('/api/sessions',validator('json',v=>named.extend({clientRequestId:z.uuid()}).parse(v)),c=>{
      const {clientRequestId,name}=c.req.valid('json')
      return c.json(ledger.createSession(clientRequestId,name))
    })
    .patch('/api/sessions/:sid',validator('json',v=>named.parse(v)),c=>{
      ledger.editDirectory(c.req.param('sid'),undefined,c.req.valid('json').name)
      return c.json({ok:true})
    })
    .delete('/api/sessions/:sid',c=>{
      ledger.editDirectory(c.req.param('sid'),undefined)
      return c.json({ok:true})
    })
    .patch('/api/sessions/:sid/branches/:bid',validator('json',v=>named.parse(v)),c=>{
      ledger.editDirectory(c.req.param('sid'),c.req.param('bid'),c.req.valid('json').name)
      return c.json({ok:true})
    })
    .delete('/api/sessions/:sid/branches/:bid',c=>{
      ledger.editDirectory(c.req.param('sid'),c.req.param('bid'))
      return c.json({ok:true})
    })
    .post('/api/sessions/:sid/branches/:bid/show',c=>{
      ledger.showBranch(c.req.param('sid'),c.req.param('bid'))
      return c.json({ok:true})
    })
    .get('/api/sessions/:sid/branches/:bid/checkpoints',c=>c.json(ledger.branchPoints(c.req.param('sid'),c.req.param('bid'))))
    .get('/api/sessions/:sid/slots',c=>c.json(ledger.readFolio(c.req.param('sid'))))
    .post('/api/sessions/:sid/slots',validator('json',v=>slotChange.parse(v)),c=>
      c.json(ledger.updateSlot(c.req.param('sid'),c.req.valid('json'))))
    .post('/api/folio',validator('json',v=>folioRequest.parse(v)),c=>{
      const input=c.req.valid('json')
      if(input.sessionId!==session(c)) throw new Rejected('MOUNT_STALE')
      const result=ledger.folio(input)
      if (result.snapshot) publish(result.snapshot)
      return c.json(result)
    })
    .post('/api/unmount',validator('json',v=>identity.extend({confirmed:z.boolean()}).parse(v)),c=>{
      const scope=c.req.valid('json')
      if(scope.sessionId!==session(c)) throw new Rejected('MOUNT_STALE')
      return c.json({left:ledger.unmount(scope,scope.confirmed)})
    })
    .get('/api/bootstrap', (c) =>
      c.json({
        appId: info.appId,
        release: info.release,
        vocabulary:inspectorConfig(vocabulary,ledger.extension), modelLabels:inspector ? modelLabels : [],
        modelsEnabled: !!ledger.models || !!ledger.settings,
        modelSettings: inspector && ledger.settings ? ledger.settings.read() : null,
        surface,
        sessionId:session(c),
        capabilities: { manualSaves: !!ledger.extension.saveSlots?.length, aiSettings: false, inspector,
          ...(activity && {activity:true}) },
      }),
    )
    .post('/api/executions/:id/stop',validator('json',raw=>identity.parse(raw)),c=>{
      const scope=c.req.valid('json')
      if(!inspector || scope.sessionId!==session(c)) throw new Rejected('INVALID_ACTION')
      return c.json({stopped:ledger.cancel(scope,c.req.param('id'))})
    })
    .post('/api/executions/:id/replay',validator('json',raw=>replayBody.parse(raw)),async c=>{
      const request=c.req.valid('json')
      if(!inspector || request.sessionId!==session(c)) throw new Rejected('INVALID_ACTION')
      return c.json(await ledger.replayExecution(request,c.req.param('id'),request.operation))
    })
    .get('/api/lore/:revision/:bookId/:entryId',c=>{
      const {revision,bookId,entryId}=c.req.param()
      const library=loreLibrary(ledger.extension.readLoreCatalog?.())
      const content=inspector && revision===library.revision ? library.texts.get(bookId)?.get(entryId) : undefined
      if(content===undefined) return c.json({message:'此版本的公开设定未载入'},404)
      return c.json({content},200)
    })
    .post('/api/replay',validator('json',raw=>replayRequest.parse(raw)),c=>{
      const request=c.req.valid('json')
      if (request.sessionId!==session(c)) throw new Rejected('MOUNT_STALE')
      return c.json({replay:ledger.readReplay(request,request.expectedCheckpointId,request.replayId)})
    })
    .get('/api/view', (c) => c.json(ledger.view(session(c))))
    .post('/api/executions/:id/input',validator('json',(raw,c)=>inspect(identity.parse(raw),c)),c=>
      c.json(ledger.retryInput(c.req.valid('json'),c.req.param('id'))))
    .post('/api/executions/:id/detail',validator('json',(raw,c)=>inspect(detailBody.parse(raw),c)),c=>{
      const scope=c.req.valid('json')
      return c.json(ledger.executionDetail(scope,c.req.param('id'),scope.previous))
    })
    .get('/api/history',async c=>{
      c.header('Cache-Control','no-store')
      if (!inspector) return c.json([])
      const {scope}=ledger.connection(session(c))
      return c.json((await read(scope,c.req.raw.signal)).cards)
    })
    .post('/api/history',validator('json',(raw,c)=>inspect(readingBody.parse(raw),c)),async c=>
      c.json(await read(c.req.valid('json'),c.req.raw.signal)))
    .post(
      '/api/mount',
      validator('json', (raw) => mountBody.parse(raw)),
      (c) => {
        const id=session(c), {mountId,target,resume}=c.req.valid('json')
        if (id!==defaultSessionId && !ledger.db.prepare('SELECT 1 FROM sessions WHERE id=?').get(id))
          throw new Rejected('INVALID_ACTION')
        const s=ledger.mount(id,mountId,undefined,target)
        publish(s)
        return c.json({...s,entryIntent:resume && (s.checkpointCount ?? s.checkpoints.length)>1 ? 'resume' as const : 'title' as const})
      },
    )
    .post(
      '/api/command',
      validator('json', (raw) => command.parse(raw)),
      async (c) => {
        const cmd = c.req.valid('json')
        if (ledger.extension.internalActions?.includes(cmd.action)) throw new Rejected('INVALID_ACTION')
        if (cmd.sessionId !== session(c)) throw new Rejected('MOUNT_STALE')
        const result = await (cmd.action==='returnBeforeEntry' ? ledger.returnBeforeEntry(cmd) : ledger.execute(cmd))
        return c.json(result)
      },
    )
    .post(
      '/api/receipt',
      validator('json', (raw) => lookupBody.parse(raw)),
      (c) => {
        const r = c.req.valid('json')
        if (r.sessionId !== session(c)) throw new Rejected('MOUNT_STALE')
        return c.json({ receipt: ledger.lookup(r, r.sourceBranchId, r.clientRequestId) })
      },
    )
    .get('/api/events', (c) =>
      streamSSE(c, async (stream) => {
        const sessionId=session(c)
        let finish!: () => void
        const ended = new Promise<void>((resolve) => {
          finish = resolve
        })
        let mount: Identity | undefined
        const send = (s: Snapshot, receipt?: Receipt) => {
          if (s.sessionId!==sessionId) return
          mount = identity.parse(s)
          void stream
            .writeSSE({
              id: String(s.revision),
              event: 'view',
              data: JSON.stringify({ snapshot: s, receipt }),
            })
            .catch(finish)
        }
        const unsubscribe = ledger.onCommit((s,r) => { if (s.sessionId === sessionId) send(s,r) })
        const pendingFailed = (scope:Identity, decisionId:string, executionId?:string) => {
          if (scope.sessionId !== sessionId) return
          void stream.writeSSE({event:'background-error',data:JSON.stringify({
            ...identity.parse(scope), type:'error', clientRequestId:'background/'+decisionId,
            error:{code:'UNAVAILABLE',retryable:true,...(executionId && ledger.journal.failureInfo(executionId))},
          })}).catch(finish)
        }
        const unsubscribePending = ledger.onPendingFailure(pendingFailed)
        const execution = (event: ExecutionEvent) => {
          if (event.sessionId !== sessionId) return
          const progress=progressEvent(event)
          if (progress) void stream.writeSSE({event:'execution',data:JSON.stringify(progress)}).catch(finish)
        }
        const sendActivity = (message: SurfaceActivity) => {
          if (mount && sameMount(mount, message)) void stream.writeSSE({event:'activity',data:JSON.stringify(message)}).catch(finish)
        }
        const contextChanged=(id:string)=>{
          if (id===sessionId) void stream.writeSSE({event:'context',data:'{}'}).catch(finish)
        }
        if (inspector) ledger.contextObservers.add(contextChanged)
        if (inspector) ledger.journal.observers.add(execution)
        if (activity) listeners.add(sendActivity)
        const changed=(value:import('./settings-contract').PublicSettings)=>{
          void stream.writeSSE({event:'model-settings',data:JSON.stringify({revision:value.revision})}).catch(finish)
        }
        if(inspector)ledger.settings?.observers.add(changed)
        subscribers.add(send)
        stream.onAbort(finish)
        try {
          // The mounted client already has the view returned by the handshake.
          // Other SSE consumers still receive the original view-first stream.
          const mounted=c.req.query('mounted')
          if (mounted) {
            const {scope,revision,progress}=ledger.connection(sessionId)
            mount=scope
            if (mounted!==scope.mountId || String(revision)!==c.req.query('revision')) send(ledger.view(sessionId))
            void stream.writeSSE({event:'progress',data:JSON.stringify(inspector ? progress : [])}).catch(finish)
          } else send(ledger.view(sessionId))
          const pending=mount && ledger.pendingFailure(mount)
          if (pending) pendingFailed(pending.scope,pending.decisionId,pending.executionId)
          await ended
        } finally {
          ledger.settings?.observers.delete(changed)
          ledger.contextObservers.delete(contextChanged)
          ledger.journal.observers.delete(execution)
          listeners.delete(sendActivity)
          unsubscribe()
          unsubscribePending()
          subscribers.delete(send)
        }
      }),
    )
}
export type AppType = ReturnType<typeof api>
