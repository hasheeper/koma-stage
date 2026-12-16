import { describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import {
  defineKomaApp, down, init, manifest, surfaceActivity, up, z,
  type EventKind, type Json, type PublicActivitySpec,
} from '@koma/protocol'
import { api } from './http'
import { database } from './database'
import { Ledger } from './ledger'
import { mockModels, response } from './model-fixture.test-support'
import { activityProjector } from './surface-activity'

const scope = { sessionId: 's', branchId: 'b', mountId: 'm', mountEpoch: 1 }
const request = { ...scope, clientRequestId: 'request', executionId: 'execution' }
const spec = { actions: ['play'], agent: 'plan', tools: { read: 'lookup', run_writer: 'perform' } }

function fixture() {
  const project = activityProjector(spec)
  let seq = 0
  return (kind: EventKind, data: Json = {}, clientRequestId = request.clientRequestId) =>
    project({ ...request, clientRequestId, kind, data, at: 1, seq: ++seq })
}

describe('optional public activity', () => {
  it('accepts legacy handshakes and rejects arbitrary data on public messages', () => {
    expect(up.parse({ ...scope, type: 'ready' })).not.toHaveProperty('activity')
    expect(init.shape.capabilities.safeParse({ inspector: false, manualSaves: false, aiSettings: false }).success).toBe(true)
    const emit = fixture()
    emit('running', { action: 'play', payload: 'private' })
    const start = emit('model_start', { role: 'gm', messages: ['private'] })
    expect(down.parse(start)).toEqual({
      ...request, type: 'ui.surface.activity', key: 'plan', stepId: 2, seq: 2, phase: 'start',
    })
    expect(down.safeParse({ ...start, data: {} }).success).toBe(false)
    expect(emit('model_error', { role: 'gm' })).toBeUndefined()
    expect(emit('model_start', { role: 'gm' })).toBeUndefined()
    expect(emit('model_response', { role: 'gm' })).toMatchObject({ stepId: 2, phase: 'complete' })
    expect(emit('model_start', { role: 'gm' })).toBeUndefined()
  })

  it('pairs repeated tools by invocation and publishes only the parsed Writer response', () => {
    const emit = fixture()
    emit('running', { action: 'play' })
    expect(emit('tool_call', { name: 'secret', toolCallId: 'hidden' })).toBeUndefined()
    const first = emit('tool_call', { name: 'read', toolCallId: 'first', input: 'private' })
    const second = emit('tool_call', { name: 'read', toolCallId: 'second' })
    expect(first?.stepId).not.toBe(second?.stepId)
    expect(emit('tool_result', { toolCallId: 'second', value: 'private' })).toMatchObject({
      key: 'lookup', phase: 'complete', stepId: second?.stepId,
    })
    expect(emit('tool_error', { toolCallId: 'first' })).toBeUndefined()
    expect(emit('tool_result', { toolCallId: 'first' })).toBeUndefined()
    const call = { toolCallId: 'provider-id', name: 'run_writer' }
    const start = emit('tool_call', call)
    expect(emit('writer_response', call)).toBeUndefined()
    expect(emit('writer_result', { ...call, page: 'private' })).toEqual({
      ...request, type: 'ui.surface.activity', key: 'perform', stepId: start?.seq, seq: 10, phase: 'response',
    })
    expect(emit('tool_result', call)).toMatchObject({ stepId: start?.seq, phase: 'complete' })
  })

  it.each(['done', 'failed', 'cancelled'] as const)('drops stale and background events after %s', kind => {
    const emit = fixture()
    emit('running', { action: 'play' })
    emit(kind)
    expect(emit('model_start', { role: 'gm' })).toBeUndefined()
    emit('running', { action: 'other' })
    expect(emit('model_start', { role: 'gm' })).toBeUndefined()
    emit('running', { action: 'play' }, 'background/notes')
    expect(emit('model_start', { role: 'gm' }, 'background/notes')).toBeUndefined()
  })

  it('supports a Lutie-independent app across direct_writer, retry replay, stop cancellation and legacy opt-out', async () => {
    type DemoState = { lines: string[] }
    const demoInfo = manifest.parse({
      appId: 'demo-stage',
      release: '0.1.0',
      protocolVersion: 1,
      viewSchemaVersion: 1,
      entries: {
        surface: 'index.html',
        server: { path: 'server.mjs', sha256: '0'.repeat(64) },
      },
    })
    function makeWork(publicActivity?: PublicActivitySpec) {
      return defineKomaApp<DemoState>({
        appId: 'demo-stage',
        ...(publicActivity && { publicActivity }),
        initial: () => ({ lines: [] }),
        state: z.object({ lines: z.array(z.string()) }),
        projectView: s => s,
        apply(s, action, payload, _floorId, prepared) {
          if (action === 'direct' || action === 'guided') {
            const text = z.string().parse(prepared)
            return { state: { lines: [...s.lines, text] }, result: { text }, display: { label: action } }
          }
          if (action === 'noop') return { state: s, result: payload }
          throw new z.ZodError([])
        },
        agent: {
          skill: 'demo',
          dispatch(_s, event) {
            if (event.action === 'direct') {
              return { lane: 'direct_writer', writer: { presetId: 'say', mode: 'say', decision: 'say', brief: null } }
            }
            if (event.action === 'guided') {
              return { lane: 'agent', task: 'deliver', tools: ['run_writer'], stopAfter: 'run_writer', maxSteps: 2 }
            }
            return { lane: 'reducer' }
          },
          projectContext: s => s,
          projectWriter: () => ({
            preset: {
              schemaVersion: 1,
              presetId: 'say',
              codecRef: 'plain',
              sequence: [{ id: 's', title: 'sys', kind: 'text', role: 'system', placement: { kind: 'sequence' }, text: 'demo' }],
            },
            input: 'say',
            history: [],
            slots: {},
            format: 'plain',
            decode: raw => ({ value: raw, mutation: { action: 'direct', payload: {}, prepared: raw } }),
          }),
          tools: {},
        },
      })
    }
    async function sse(host: ReturnType<typeof api>) {
      const reader = (await host.request('/api/events')).body!.pipeThrough(new TextDecoderStream()).getReader()
      let buffer = ''
      return {
        async next() {
          while (!buffer.includes('\n\n')) {
            const chunk = await reader.read()
            if (chunk.done) throw Error('SSE closed early')
            buffer += chunk.value
          }
          const end = buffer.indexOf('\n\n')
          const lines = buffer.slice(0, end).split('\n')
          buffer = buffer.slice(end + 2)
          const event = lines.find(line => line.startsWith('event: '))!.slice(7)
          const data = JSON.parse(lines.find(line => line.startsWith('data: '))!.slice(6))
          return { event, data }
        },
        close: () => reader.cancel(),
      }
    }

    // 1. Legacy app without publicActivity omits capability and emits no activity events.
    const legacyDb = database(':memory:')
    const legacyModels = mockModels(
      async () => response([{ type: 'text', text: '' }]),
      async () => response([{ type: 'text', text: 'legacy-line' }]),
    )
    const legacyLedger = new Ledger(legacyDb, makeWork(undefined), '0.1.0', legacyModels)
    const legacyMount = legacyLedger.mount('s', randomUUID())
    const legacyApi = api(legacyLedger, demoInfo, '/surface', 's', false)
    const legacyBoot = await (await legacyApi.request('/api/bootstrap')).json()
    expect(legacyBoot.capabilities.activity).toBeUndefined()
    const legacyStream = await sse(legacyApi)
    try {
      expect((await legacyStream.next()).event).toBe('view')
      const res = await legacyApi.request('/api/command', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId: legacyMount.sessionId, branchId: legacyMount.branchId,
          mountId: legacyMount.mountId, mountEpoch: legacyMount.mountEpoch,
          clientRequestId: randomUUID(), expectedCheckpointId: legacyMount.checkpointId,
          action: 'direct', payload: {},
        }),
      })
      expect(res.status).toBe(200)
      expect((await legacyStream.next()).event).toBe('view')
    } finally {
      await legacyStream.close()
      legacyDb.close()
    }

    // 2. Non-Lutie app with publicActivity: direct_writer (no fabricated agent step), failure -> retry replay, and stop cancel.
    const db = database(':memory:')
    let gmAttempt = 0
    let cancelGate!: () => void
    const hold = new Promise<void>(resolve => { cancelGate = resolve })
    const models = mockModels(
      async args => {
        gmAttempt++
        if (gmAttempt === 1) throw new Error('temporary gm failure')
        if (gmAttempt === 3) {
          await new Promise<void>((_resolve, reject) => {
            args.abortSignal?.addEventListener('abort', () => reject(args.abortSignal!.reason), { once: true })
            void hold.then(() => reject(new Error('released')))
          })
        }
        return response([{
          type: 'tool-call', toolName: 'run_writer', toolCallId: 'w-' + gmAttempt,
          input: JSON.stringify({ presetId: 'say', mode: 'say', decision: 'say', brief: null }),
        }])
      },
      async () => response([{ type: 'text', text: 'hello' }]),
    )
    const work = makeWork({ actions: ['direct', 'guided'], agent: 'plan', tools: { run_writer: 'perform' } })
    const ledger = new Ledger(db, work, '0.1.0', models)
    const mounted = ledger.mount('s', randomUUID())
    const host = api(ledger, demoInfo, '/surface', 's', true)
    const boot = await (await host.request('/api/bootstrap')).json()
    expect(boot.capabilities.activity).toBe(true)
    const stream = await sse(host)
    const nextActivity = async () => {
      while (true) {
        const msg = await stream.next()
        if (msg.event === 'activity') return surfaceActivity.parse(msg.data)
      }
    }
    try {
      expect((await stream.next()).event).toBe('view')
      const base = {
        sessionId: mounted.sessionId, branchId: mounted.branchId,
        mountId: mounted.mountId, mountEpoch: mounted.mountEpoch,
      }
      // 2a. direct_writer emits only perform/start -> response -> complete (no fabricated plan step).
      const directId = randomUUID()
      const directRes = await host.request('/api/command', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...base, clientRequestId: directId, expectedCheckpointId: mounted.checkpointId, action: 'direct', payload: {} }),
      })
      expect(directRes.status).toBe(200)
      const directSteps = [await nextActivity(), await nextActivity(), await nextActivity()]
      expect(directSteps.map(s => `${s.clientRequestId === directId}:${s.key}/${s.phase}`)).toEqual([
        'true:perform/start', 'true:perform/response', 'true:perform/complete',
      ])
      const afterDirect = ledger.view('s')

      // 2b. Guided command fails on attempt 1, then drawer replay (retry) succeeds with fresh requestId activities.
      const failId = randomUUID()
      const failedRes = await host.request('/api/command', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...base, clientRequestId: failId, expectedCheckpointId: afterDirect.checkpointId, action: 'guided', payload: {} }),
      })
      expect(failedRes.status).toBe(500)
      const failedBody = await failedRes.json()
      expect(typeof failedBody.executionId).toBe('string')
      const failedStep = await nextActivity()
      expect([failedStep.clientRequestId, failedStep.key, failedStep.phase]).toEqual([failId, 'plan', 'start'])

      const retryId = randomUUID()
      const retryRes = await host.request('/api/executions/' + failedBody.executionId + '/replay', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...base, expectedCheckpointId: afterDirect.checkpointId, clientRequestId: retryId, operation: 'retry' }),
      })
      expect(retryRes.status).toBe(200)
      const retrySteps = [
        await nextActivity(), await nextActivity(),
        await nextActivity(), await nextActivity(), await nextActivity(),
      ]
      expect(retrySteps.map(s => `${s.clientRequestId === retryId}:${s.key}/${s.phase}`)).toEqual([
        'true:plan/start', 'true:plan/complete',
        'true:perform/start', 'true:perform/response', 'true:perform/complete',
      ])
      const afterRetry = ledger.view('s')

      // 2c. Cancelled execution stops cleanly and never emits completion.
      const cancelId = randomUUID()
      const pendingCancel = host.request('/api/command', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...base, clientRequestId: cancelId, expectedCheckpointId: afterRetry.checkpointId, action: 'guided', payload: {} }),
      })
      const started = await nextActivity()
      expect([started.clientRequestId, started.key, started.phase]).toEqual([cancelId, 'plan', 'start'])
      const stopRes = await host.request('/api/executions/' + started.executionId + '/stop', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(base),
      })
      expect(stopRes.status).toBe(200)
      const cancelled = await pendingCancel
      expect(cancelled.status).toBe(409)
      expect((await cancelled.json()).code).toBe('CANCELLED')
      expect(ledger.view('s').checkpointId).toBe(afterRetry.checkpointId)
      // Verify no trailing activity leaked after cancellation before the next view event.
      const noopRes = await host.request('/api/command', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...base, clientRequestId: randomUUID(), expectedCheckpointId: afterRetry.checkpointId, action: 'noop', payload: {} }),
      })
      expect(noopRes.status).toBe(200)
      let sawActivityAfterCancel = false
      while (true) {
        const msg = await stream.next()
        if (msg.event === 'activity') sawActivityAfterCancel = true
        if (msg.event === 'view') break
      }
      expect(sawActivityAfterCancel).toBe(false)
    } finally {
      cancelGate()
      await stream.close()
      db.close()
    }
  })
})
