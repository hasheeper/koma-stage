import {presentRecaps} from './recap-display'
import {loreLibrary} from './lore-library'
import { probe, discovery, settingsInput, SettingsError } from './settings-contract'
import { inspectorStyle,type InspectorStyle } from './inspector'
import { Hono } from 'hono'
import { validator } from 'hono/validator'
import { streamSSE } from 'hono/streaming'
import { command, identity, z, type Manifest, type Snapshot, type Receipt, type Identity } from '@koma/protocol'
import { Ledger, Rejected } from './ledger'
const mountBody = z.object({ mountId: z.uuid() })
const lookupBody = identity.extend({ sourceBranchId: z.string(), clientRequestId: z.string() })
const replayBody = identity.extend({expectedCheckpointId:z.string(),clientRequestId:z.uuid(),operation:z.enum(['retry','reroll'])})
export function api<S>(
  ledger: Ledger<S>,
  info: Manifest,
  surface: string,
  sessionId: string,
  inspector = true,
  vocabulary: InspectorStyle=inspectorStyle.parse({}),
  modelLabels:readonly string[]=[],
  loadRecapRules?:()=>Promise<unknown>,
) {
  const subscribers = new Set<(s: Snapshot, receipt?: Receipt) => void>()
  const publish = (s: Snapshot, r?: Receipt) => {
    for (const fn of subscribers) fn(s, r)
  }
  function settings() {
    if (!inspector || !ledger.settings) throw new SettingsError('此服务没有启用宿主模型编辑',404)
    return ledger.settings
  }
  const app = new Hono()
  app.use('/api/settings/*', async (c,next) => {
    c.header('Cache-Control','no-store')
    await next()
  })
  app.onError((err, c) => {
    if(err instanceof SettingsError) return c.json({message:err.message},err.status)
    if(c.req.path.startsWith('/api/settings/')) return c.json({message:err instanceof z.ZodError ? '请核对供应商名称、基础地址和模型绑定' : '宿主未能完成设置操作'},err instanceof z.ZodError ? 400 : 500)
    const code =
      err instanceof Rejected ? err.code : err instanceof z.ZodError ? 'INVALID_ACTION' : 'UNAVAILABLE'
    return c.json(
      { code, ...(err instanceof Rejected && err.executionId && {executionId:err.executionId}), retryable: ['HEAD_STALE', 'UNAVAILABLE'].includes(code) },
      code === 'UNAVAILABLE' ? 500 : 409,
    )
  })
  return app
    .get('/api/settings/models',c=>c.json(settings().read()))
    .put('/api/settings/models',validator('json',v=>settingsInput.parse(v)),c=>c.json(settings().save(c.req.valid('json'))))
    .post('/api/settings/models/test',validator('json',v=>probe.parse(v)),async c=>{
      const input=c.req.valid('json'), store=settings()
      return c.json(await store.test(store.source(input),input.modelId,input))
    })
    .post('/api/settings/models/discover',validator('json',v=>discovery.parse(v)),async c=>
      c.json(await settings().discover(settings().source(c.req.valid('json')))))
    .get('/api/bootstrap', (c) =>
      c.json({
        appId: info.appId,
        release: info.release,
        vocabulary, modelLabels:inspector ? modelLabels : [],
        modelsEnabled: !!ledger.models || !!ledger.settings,
        modelSettings: inspector && ledger.settings ? ledger.settings.read() : null,
        surface,
        sessionId,
        capabilities: { manualSaves: false, aiSettings: false, inspector },
      }),
    )
    .post('/api/executions/:id/stop',validator('json',raw=>identity.parse(raw)),c=>{
      const scope=c.req.valid('json')
      if(!inspector || scope.sessionId!==sessionId) throw new Rejected('INVALID_ACTION')
      return c.json({stopped:ledger.cancel(scope,c.req.param('id'))})
    })
    .post('/api/executions/:id/replay',validator('json',raw=>replayBody.parse(raw)),async c=>{
      const request=c.req.valid('json')
      if(!inspector || request.sessionId!==sessionId) throw new Rejected('INVALID_ACTION')
      return c.json(await ledger.replayExecution(request,c.req.param('id'),request.operation))
    })
    .get('/api/lore/:revision/:bookId/:entryId',c=>{
      const {revision,bookId,entryId}=c.req.param()
      const library=loreLibrary(ledger.extension.readLoreCatalog?.())
      const content=inspector && revision===library.revision ? library.texts.get(bookId)?.get(entryId) : undefined
      if(content===undefined) return c.json({message:'此版本的公开设定未载入'},404)
      return c.json({content},200)
    })
    .get('/api/view', (c) => c.json(ledger.view(sessionId)))
    .get('/api/executions', (c) => c.json(inspector ? ledger.executions(sessionId,c.req.query('branchId') ?? ledger.view(sessionId).branchId) : []))
    .get('/api/history', async (c) => c.json(inspector ? await presentRecaps(ledger.history(sessionId),loadRecapRules,c.req.raw.signal) : []))
    .post(
      '/api/mount',
      validator('json', (raw) => mountBody.parse(raw)),
      (c) => {
        const s = ledger.mount(sessionId, c.req.valid('json').mountId)
        publish(s)
        return c.json(s)
      },
    )
    .post(
      '/api/command',
      validator('json', (raw) => command.parse(raw)),
      async (c) => {
        const cmd = c.req.valid('json')
        if (ledger.extension.internalActions?.includes(cmd.action)) throw new Rejected('INVALID_ACTION')
        if (cmd.sessionId !== sessionId) throw new Rejected('MOUNT_STALE')
        const result = await (cmd.action==='returnBeforeEntry' ? ledger.returnBeforeEntry(cmd) : ledger.execute(cmd))
        return c.json(result)
      },
    )
    .post(
      '/api/receipt',
      validator('json', (raw) => lookupBody.parse(raw)),
      (c) => {
        const r = c.req.valid('json')
        if (r.sessionId !== sessionId) throw new Rejected('MOUNT_STALE')
        return c.json({ receipt: ledger.lookup(r, r.sourceBranchId, r.clientRequestId) })
      },
    )
    .get('/api/events', (c) =>
      streamSSE(c, async (stream) => {
        let finish!: () => void
        const ended = new Promise<void>((resolve) => {
          finish = resolve
        })
        const send = (s: Snapshot, receipt?: Receipt) => {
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
            error:{code:'UNAVAILABLE',retryable:true,executionId},
          })}).catch(finish)
        }
        const unsubscribePending = ledger.onPendingFailure(pendingFailed)
        const execution=(event:import('@koma/protocol').ExecutionEvent)=>{
          if(inspector && event.sessionId===sessionId) void stream.writeSSE({event:'execution',data:JSON.stringify(event)}).catch(finish)
        }
        ledger.journal.observers.add(execution)
        const changed=(value:import('./settings-contract').PublicSettings)=>{
          void stream.writeSSE({event:'model-settings',data:JSON.stringify({revision:value.revision})}).catch(finish)
        }
        if(inspector)ledger.settings?.observers.add(changed)
        subscribers.add(send)
        stream.onAbort(finish)
        try {
          const snapshot=ledger.view(sessionId)
          send(snapshot)
          const pending=ledger.pendingFailure(snapshot)
          if (pending) pendingFailed(pending.scope,pending.decisionId,pending.executionId)
          await ended
        } finally {
          ledger.settings?.observers.delete(changed)
          ledger.journal.observers.delete(execution)
          unsubscribe()
          unsubscribePending()
          subscribers.delete(send)
        }
      }),
    )
}
export type AppType = ReturnType<typeof api>
