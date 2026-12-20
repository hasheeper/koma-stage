import {createReader} from './reader'
import { hostModels } from './host-models'
import { hc } from 'hono/client'
import type { AppType } from '@koma/server/api'
import { shallowRef, ref } from 'vue'
import {
  executionEvent,
  surfaceActivity,
  type ExecutionEvent,
  command,
  identity,
  hello,
  up,
  snapshot,
  sameMount,
  receipt,
  failure,
  recoveryPoint,
  z,
  type Command,
  type Json,
  type Receipt,
  type Snapshot, type ReplayRequest, type FolioRequest,
} from '@koma/protocol'
const params=new URLSearchParams(location.search)
const sessionId=params.get('session')
export const workKey=params.get('work') ?? '0'
export function apiClient(key:string,session?:string|null) {
  const prefix=/^[1-9]\d*$/.test(key) ? '/works/'+key : ''
  return hc<AppType>(location.origin+prefix,session ? {headers:{'x-stage-session':session}} : {})
}
export const client=apiClient(workKey,sessionId)
export type Bootstrap = Awaited<
  ReturnType<Awaited<ReturnType<typeof client.api.bootstrap.$get>>['json']>
>
export type {History} from './reader'
const backgroundFailure = identity.extend({type:z.literal('error'),clientRequestId:z.string().startsWith('background/'),error:failure})
type RetryOutcome = { receipt?: Receipt; error?: z.infer<typeof failure> }
const unavailable = {code:'UNAVAILABLE',retryable:true} as const
export function surface(frame: () => HTMLIFrameElement | null, toggle: () => void, configure: () => Promise<boolean>, launcher:()=>void) {
  const config = shallowRef<Bootstrap>(),
    current = shallowRef<Snapshot>()
  const models = hostModels(client)
  const contextRevision=ref(0)
  const title=ref(false)
  const records = shallowRef<Map<string, ExecutionEvent[]>>(new Map())
  const reader=createReader(client,current,records)
  function merge(event:ExecutionEvent) {
    if (!current.value || !sameMount(event,current.value)) return
    const id=event.executionId
    const merged=new Map(records.value)
    const prior=merged.get(id) ?? []
    if (prior.some(e=>e.seq===event.seq)) return
    reader.invalidate(id)
    if (!reader.active && ['done','cancelled','failed'].includes(event.kind)) merged.delete(id)
    else if (!reader.active) merged.set(id,[...prior.filter(e=>e.kind==='running').slice(-1),event])
    else merged.set(id,[...prior,event])
    records.value=merged
  }
  function closeReader() {
    reader.close()
    records.value=new Map([...records.value].filter(([,events])=>!['done','failed','cancelled'].includes(events.at(-1)!.kind)))
  }
  async function cancel(executionId: string) {
    const scope = current.value
    if (!scope) return
    try {
      const r = await client.api.executions[':id'].stop.$post({
        param: { id: executionId },
        json: identity.parse(scope),
      })
      if (!r.ok) throw Error()
    } catch {
      error.value = '停止请求未送达，请再试一次。'
    }
  }
  const error = ref(''),
    ready = ref(false),
    working = ref(0)
  let port: MessagePort | undefined,
    events: EventSource | undefined,
    timer: ReturnType<typeof setTimeout> | undefined,
    handshake = 0
  const forwarded = new Set<string>(),
    seenMounts = new Set<string>()
  let modelRecovery: {requestId:string;scope:ReturnType<typeof identity.parse>} | undefined
  let retrying: {scope:Snapshot;action:string;payload:Json;result:Promise<RetryOutcome>} | undefined
  function finishModelRecovery() {
    const pending=modelRecovery
    modelRecovery=undefined
    if (pending && current.value && sameMount(pending.scope,current.value))
      port?.postMessage({...pending.scope,type:'ui.inspector.configured',requestId:pending.requestId})
  }
  let mounting = Promise.resolve()
  function clear() {
    closeReader()
    modelRecovery=undefined
    retrying=undefined
    handshake++
    events?.close()
    port?.close()
    clearTimeout(timer)
    port = undefined
    events = undefined
    forwarded.clear()
    ready.value = false
  }
  function fail(reason: string) {
    clear()
    error.value = reason
  }
  function apply(s: Snapshot, completed?: Receipt, change=completed) {
    const before = current.value
    if (!before || s.sessionId !== before.sessionId) return
    if (s.revision < before.revision) {
      if (completed && sameMount(s, before))
        port?.postMessage({ ...identity.parse(before), type: 'receipt', receipt: completed })
      return
    }
    if (s.mountId !== before.mountId) {
      fail('此观测已由另一个窗口接管。')
      return
    }
    if (s.revision > before.revision) {
      const type = s.mountEpoch === before.mountEpoch ? 'commit' : 'replace'
      if ((type === 'commit' && s.branchId !== before.branchId) || s.mountEpoch < before.mountEpoch)
        return
      const replaced=type==='replace' || before.runStart!==s.runStart || !!change?.replacesCheckpointId
      if (replaced) {
        modelRecovery=undefined
        retrying=undefined
        records.value = new Map()
      }
      current.value = s
      if (replaced) {
        if (reader.active) void reader.open(s.activeZone?.zoneId)
      } else if (s.checkpointId!==before.checkpointId) reader.commit(s,change)
      port?.postMessage({ ...s, type, completed })
    } else if (completed)
      port?.postMessage({ ...identity.parse(s), type: 'receipt', receipt: completed })
  }
  async function readReplay(request:ReplayRequest) {
    const channel=port
    const response=await client.api.replay.$post({json:request}).catch(()=>undefined)
    const data=response?.ok ? await response.json().catch(()=>undefined) : undefined
    if (channel===port && current.value && sameMount(current.value,request))
      channel?.postMessage({...identity.parse(request),type:'ui.replay.result',requestId:request.requestId,replay:data?.replay})
  }
  async function folio(request:FolioRequest) {
    const channel=port
    try {
      const response=await client.api.folio.$post({json:request})
      if (!response.ok) throw Error()
      const data=await response.json()
      if (!current.value || channel!==port) return
      if (data.snapshot) apply(data.snapshot)
      channel?.postMessage({...identity.parse(current.value),type:'ui.folio.result',requestId:request.requestId,folio:data.folio})
    } catch {
      channel?.postMessage({...identity.parse(request),type:'ui.folio.result',requestId:request.requestId,
        error:'无法同步当前进度，请重新打开留影簿核对。'})
    }
  }
  async function recoverReceipt(scope:Pick<Command,'mountId'|'branchId'>,clientRequestId:string) {
    const live=snapshot.parse(await (await client.api.view.$get()).json())
    if (live.mountId!==scope.mountId || current.value?.mountId!==scope.mountId) return
    const response=await client.api.receipt.$post({
      json:{...identity.parse(live),sourceBranchId:scope.branchId,clientRequestId},
    })
    const saved=response.ok ? (await response.json()).receipt : null
    if (saved) return {live,saved}
  }
  async function send(c: Command, fromGame = false) {
    const departure = current.value
    if (!departure || !sameMount(departure, c)) return
    // A parallel retry from the game joins the drawer request.
    if (fromGame && retrying?.scope && sameMount(retrying.scope,c) && c.expectedCheckpointId===retrying.scope.checkpointId &&
        c.action===retrying.action && JSON.stringify(c.payload)===JSON.stringify(retrying.payload)) {
      const attempt=retrying
      const {receipt, error}=await attempt.result
      if (current.value && sameMount(c,current.value)) {
        if (receipt) port?.postMessage({...identity.parse(c),type:'receipt',receipt:{...receipt,clientRequestId:c.clientRequestId}})
        else port?.postMessage({...identity.parse(c),type:'error',clientRequestId:c.clientRequestId,error:error ?? unavailable})
      }
      return
    }
    if (fromGame) forwarded.add(c.clientRequestId)
    working.value++
    try {
      let r: Awaited<ReturnType<typeof client.api.command.$post>>
      try {
        r = await client.api.command.$post({ json: c })
      } catch (e) {
        // A lost HTTP response may follow a successful COMMIT. Read the receipt using the current mount.
        const recovered=await recoverReceipt(c,c.clientRequestId)
        if (!recovered) throw e
        apply(recovered.live, fromGame ? recovered.saved : undefined,recovered.saved)
        return
      }
      if (!r.ok) throw await r.json()
      const data = await r.json(),
        s = snapshot.parse(data.snapshot),
        result = receipt.parse(data.receipt)
      if (current.value?.mountId !== c.mountId) return
      if (!sameMount(current.value, c) && !sameMount(current.value, s)) return
      apply(s, fromGame ? result : undefined,result)
    } catch (e) {
      const problem = failure.safeParse(e)
      if (fromGame)
        port?.postMessage({
          ...identity.parse(c),
          type: 'error',
          clientRequestId: c.clientRequestId,
          error: problem.success ? problem.data : { code: 'UNAVAILABLE', retryable: true },
        })
      else error.value = '操作未完成，请刷新当前分支后重试。'
    } finally {
      working.value--
      forwarded.delete(c.clientRequestId)
    }
  }
  function action(name: string, payload: Json = {}) {
    const s = current.value
    if (s)
      return send({
        ...identity.parse(s),
        clientRequestId: crypto.randomUUID(),
        expectedCheckpointId: s.checkpointId,
        action: name,
        payload,
      })
  }
  async function replay(executionId:string, operation:'retry'|'resume'|'reroll') {
    const scope=current.value
    if (!scope || working.value) return
    const input=operation==='reroll' ? undefined : await client.api.executions[':id'].input.$post({
      param:{id:executionId},json:identity.parse(scope),
    }).then(res=>res.ok ? res.json() : undefined).catch(()=>undefined)
    if (current.value!==scope || working.value || !reader.active || reader.archive.value) return
    if (operation!=='reroll' && !input) {
      error.value='这次操作已过期，请刷新当前记录。'
      return
    }
    const failureEvent=reader.records.value.get(executionId)?.findLast(e=>e.kind==='failed' || e.kind==='cancelled')
    const point=z.object({recovery:recoveryPoint}).safeParse(failureEvent?.data).data?.recovery
    if (operation==='resume' && !point) return
    const clientRequestId=crypto.randomUUID()
    const requestId=operation==='resume' ? point!.clientRequestId : clientRequestId
    // Keep the delivered scene playable until a replacement actually commits.
    const handshake = input && !input.rerollFrom ? {
      ...identity.parse(scope),type:'ui.surface.retry',executionId,requestId,action:input.action,
    } as const : undefined
    let complete!: (outcome:RetryOutcome)=>void
    const result=new Promise<RetryOutcome>(resolve=>{complete=resolve})
    const attempt=input && {scope,...input,result}
    let outcome: RetryOutcome = {error:unavailable}
    forwarded.add(requestId)
    working.value++
    if (handshake) retrying=attempt
    if (handshake) port?.postMessage({...handshake,phase:'start'})
    try {
      const response=await client.api.executions[':id'].replay.$post({param:{id:executionId},json:{
        ...identity.parse(scope),expectedCheckpointId:scope.checkpointId,clientRequestId,operation,attempt:operation!=='reroll' ? point?.attempt : undefined,
      }})
      const body=await response.json()
      if (response.ok && 'snapshot' in body) {
        const accepted='receipt' in body ? receipt.parse(body.receipt) : undefined
        apply(snapshot.parse(body.snapshot),accepted)
        outcome={receipt:accepted}
      } else {
        const problem=failure.safeParse(body)
        if (problem.success) outcome={error:problem.data}
        if ('code' in body && body.code==='HEAD_STALE') error.value='观测进度已经更新，请在当前轮次重新选择。'
        else if (!('executionId' in body)) error.value='这次操作未能送达，请再试一次。'
      }
    } catch {
      const recovered=await recoverReceipt(scope,requestId).catch(()=>undefined)
      if (recovered) {
        apply(recovered.live,recovered.saved)
        outcome={receipt:recovered.saved}
      } else error.value='这次操作未能送达，请再试一次。'
    } finally {
      if (handshake && current.value && sameMount(scope,current.value)) port?.postMessage({...handshake,phase:'end',outcome})
      complete(outcome)
      if (retrying===attempt) retrying=undefined
      forwarded.delete(requestId)
      working.value--
    }
  }
  async function onHello(e: MessageEvent) {
    const cfg = config.value,
      f = frame()
    if (!cfg || !f || e.source !== f.contentWindow || e.origin !== new URL(cfg.surface).origin) return
    const h = hello.safeParse(e.data)
    if (!h.success || seenMounts.has(h.data.mountId)) return
    seenMounts.add(h.data.mountId)
    clear()
    error.value = ''
    if (!h.data.versions.includes(1)) {
      fail('这个作品需要其他版本的工作台。')
      return
    }
    const token = handshake
    try {
      const latest = mounting.then(async () => {
        if (token !== handshake) return
        const target=params.get('target')
        const result=await client.api.mount.$post({json:{mountId:h.data.mountId,
          resume:params.has('resume'),target:target ? JSON.parse(target) : undefined}})
        if (!result.ok) throw Error()
        if (target) {
          params.delete('target')
          window.history.replaceState(null,'','/?'+params.toString())
        }
        return snapshot.extend({entryIntent:z.enum(['resume','title']).optional()}).parse(await result.json())
      })
      mounting = latest.then(
        () => {},
        () => {},
      )
      const s = await latest
      if (!s || token !== handshake) return
      current.value = s
      records.value = new Map()
      const channel = new MessageChannel()
      let subscribed = false
      port = channel.port1
      port.onmessage = ({ data }) => {
        const m = up.safeParse(data)
        if (!m.success || !current.value || !sameMount(current.value, m.data)) return
        if (m.data.type === 'ready') {
          clearTimeout(timer)
          subscribed = !!cfg.capabilities.activity && m.data.activity === true
          title.value=m.data.title===true
          ready.value = true
          return
        }
        if (!ready.value) return
        if (m.data.type==='ui.surface.title') {
          title.value=m.data.visible
          return
        }
        if (m.data.type==='ui.replay') return void readReplay(m.data)
        if (m.data.type==='ui.folio') return void folio(m.data)
        if (m.data.type==='ui.launcher') return launcher()
        if (m.data.type === 'ui.inspector.toggle') {
          if (cfg.capabilities.inspector) toggle()
          return
        }
        if (m.data.type==='ui.inspector.configure') {
          modelRecovery={requestId:m.data.requestId,scope:identity.parse(current.value)}
          void configure().then(open=>{if (!open) finishModelRecovery()},finishModelRecovery)
          return
        }
        if (['switch', 'fork', 'resetRun'].includes(m.data.action)) return
        void send(command.parse(m.data), true)
      }
      f.contentWindow!.postMessage(
        {
          ...s,
          type: 'init',
          version: 1,
          appId: cfg.appId,
          release: cfg.release,
          resourceRoot: e.origin + '/',
          capabilities: cfg.capabilities,
        },
        e.origin,
        [channel.port2],
      )
      timer = setTimeout(() => fail('观察舱连接超时，请重新打开。'), 12000)
      const eventUrl=client.api.events.$url()
      eventUrl.searchParams.set('mounted',s.mountId)
      eventUrl.searchParams.set('revision',String(s.revision))
      if (sessionId) eventUrl.searchParams.set('session',sessionId)
      events=new EventSource(eventUrl)
      const refreshModels = () => {
        if (token === handshake && cfg.modelSettings) void models.refresh().catch(() => {})
      }
      events.addEventListener('model-settings', refreshModels)
      events.addEventListener('context',()=>{
        if (token===handshake) contextRevision.value++
      })
      let connected=false
      events.addEventListener('open', () => {
        if (token !== handshake) return
        if (connected) {
          contextRevision.value++
          refreshModels()
        }
        connected=true
      })
      events.addEventListener('progress',ev=>{
        if (token!==handshake) return
        const fresh=executionEvent.array().safeParse(JSON.parse(ev.data))
        if (!fresh.success) return
        const ids=new Set(fresh.data.map(e=>e.executionId))
        const next=new Map(records.value)
        let missedEnd=false
        for (const [id,list] of next) {
          if (!ids.has(id) && !['done','cancelled','failed'].includes(list.at(-1)!.kind)) {
            next.delete(id)
            missedEnd=true
          }
        }
        records.value=next
        for (const event of fresh.data) merge(event)
        if (missedEnd && reader.active && !reader.archive.value) void reader.load(true)
      })
      events.addEventListener('execution', (ev) => {
        if (token !== handshake) return
        const parsed = executionEvent.safeParse(JSON.parse((ev as MessageEvent).data))
        if (parsed.success) {
          merge(parsed.data)
          if (['running','failed','cancelled','done'].includes(parsed.data.kind)) contextRevision.value++
        }
      })
      events.addEventListener('activity', (ev) => {
        if (!subscribed || token !== handshake || !current.value) return
        const parsed = surfaceActivity.safeParse(JSON.parse(ev.data))
        if (!parsed.success || !sameMount(current.value, parsed.data)) return
        if (forwarded.has(parsed.data.clientRequestId)) channel.port1.postMessage(parsed.data)
      })
      events.addEventListener('background-error', (ev) => {
        if (token !== handshake || !current.value) return
        const parsed = backgroundFailure.safeParse(JSON.parse(ev.data))
        if (parsed.success && sameMount(current.value, parsed.data)) port?.postMessage(parsed.data)
      })
      events.addEventListener('view', (ev) => {
        if (token !== handshake) return
        const event = z
          .object({ snapshot, receipt: receipt.optional() })
          .safeParse(JSON.parse((ev as MessageEvent).data))
        if (!event.success) return
        const { snapshot: s, receipt: r } = event.data
        apply(s, r && forwarded.has(r.clientRequestId) ? r : undefined,r)
      })
    } catch {
      if (token === handshake) fail('无法接入观测记录。')
    }
  }
  async function start() {
    window.addEventListener('message', onHello)
    try {
      const response=await client.api.bootstrap.$get()
      if (!response.ok) throw Error()
      config.value=await response.json()
      if (config.value?.modelSettings) models.accept(config.value.modelSettings)
      timer = setTimeout(() => fail('观察舱未响应，请重新打开。'), 15000)
    } catch {
      fail('宿主暂未连接。')
    }
  }
  function restore() {
    if (port && current.value)
      port.postMessage({ ...identity.parse(current.value), type: 'ui.surface.restoreFocus' })
  }
  function stop() {
    clear()
    window.removeEventListener('message', onHello)
  }
  return { config, models, contextRevision, current, title, reader, closeReader, records, cancel, error, ready, working, start, stop, action, replay, restore,
    finishModelRecovery, hasModelRecovery:()=>!!modelRecovery }
}
