import { afterEach, expect, it } from 'vitest'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { Json } from '@koma/protocol'
import { ModelSettings } from './model-settings'
import { api } from './http'
import { loadApp } from './app-package'
import { Ledger } from './ledger'
import { database } from './database'
import type { ProviderInput, SettingsInput } from './settings-contract'

const cleanup: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
})
const emptySamples = { gm: {}, writer: {} }
function folder() {
  const dir = mkdtempSync(join(tmpdir(), 'stage-models-'))
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
async function endpoint(
  handler: (req: IncomingMessage, res: ServerResponse, body: string) => Promise<void> | void,
) {
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    res.setHeader('content-type', 'application/json')
    await handler(req, res, body)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  cleanup.push(
    () =>
      new Promise<void>((r) => {
        server.close(() => r())
        server.closeAllConnections()
      }),
  )
  return 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/v1'
}
const pack = resolve(process.env.LUTIE_ROOT ?? '../project-lutie', 'dist-koma/lutie.koma-app')
const token = 'local-test-key-123456'
const provider = (id: string, baseUrl: string): ProviderInput => ({
  id,
  name: id,
  baseUrl,
  apiKey: token,
  protocol: 'openai-compatible',
  models: ['gm', 'writer', 'fast'],
})
const select = (id: string, modelId: string) => ({ providerId: id, modelId })
const edit = (p: ProviderInput): SettingsInput => ({
  expectedRevision: 0,
  mode: 'live',
  providers: [p],
  slots: { gm: select(p.id, 'gm'), writer: select(p.id, 'writer'), fast: null },
})

it('keeps keys write-only, persists atomically, rejects stale or dangling bindings and draft credential forwarding', () => {
  const dir = folder(),
    s = new ModelSettings(dir, emptySamples)
  const e = edit(provider('a', 'http://127.0.0.1:1/v1'))
  s.save(e)
  const safe = s.read()
  expect(JSON.stringify(safe)).not.toContain(token)
  expect(safe.providers[0]).toMatchObject({ hasApiKey: true, keySuffix: '3456' })
  expect(statSync(join(dir, 'settings/models.json')).mode & 0o777).toBe(0o600)
  expect(() => s.save(e)).toThrow('其他窗口')
  expect(() => s.save({ ...e, expectedRevision: 1, providers: [] })).toThrow('槽位')
  s.save({
    ...e,
    expectedRevision: 1,
    providers: [{ ...e.providers[0], apiKey: '', name: '重命名' }],
  })
  expect(new ModelSettings(dir, emptySamples).read()).toEqual(s.read())
  expect(s.read().providers[0].keySuffix).toBe('3456')
  return expect(
    s.discover({ id: 'a', protocol: 'openai-compatible', baseUrl: 'http://127.0.0.1:2/v1' }),
  ).rejects.toThrow('新地址')
})

it('keeps existing connections native, defaults new ones to text and persists explicit switches', () => {
  const dir = folder()
  new ModelSettings(dir, emptySamples)
  const old = provider('old', 'http://127.0.0.1:1/v1')
  const fresh = provider('new', 'http://127.0.0.1:2/v1')
  const { mode, slots } = edit(old)
  writeFileSync(join(dir, 'settings/models.json'), JSON.stringify({ revision: 1, mode, slots, providers: [old] }))
  const settings = new ModelSettings(dir, emptySamples)
  expect(settings.read().providers[0].toolTransport).toBe('native')
  const pairs = { mode, slots, providers: [old, fresh] }
  const saved = settings.save({ ...pairs, expectedRevision: 1 })
  expect(saved.providers.map(p => p.toolTransport)).toEqual(['native', 'text_compat'])
  settings.save({ ...pairs, expectedRevision: 2, providers: [
    { ...old, toolTransport: 'text_compat' }, { ...fresh, toolTransport: 'native' },
  ] })
  const reopened = new ModelSettings(dir, emptySamples)
  const retained = reopened.save({ ...pairs, expectedRevision: 3 })
  expect(retained.providers.map(p => p.toolTransport)).toEqual(['text_compat', 'native'])
})

it('probes text GM without native tools, rejects a plain OK and accepts a stop-stripped call', async () => {
  const requests: Record<string, unknown>[] = []
  let content = 'OK'
  const base = await endpoint((_req, res, body) => {
    requests.push(JSON.parse(body))
    res.end(JSON.stringify({ id: 'probe', model: 'gm', choices: [
      { index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' },
    ] }))
  })
  const settings = new ModelSettings(folder(), emptySamples)
  const p = provider('x', base)
  settings.save(edit(p))
  const saved = settings.source({ providerId: p.id })
  const config = { role: 'gm', reasoningEffort: 'high' } as const
  await expect(settings.test(saved, 'gm', config)).rejects.toThrow('未完成 GM 文本工具调用')
  expect(requests).toHaveLength(2)
  expect(JSON.stringify(requests[1].messages)).toContain('tool_result')
  content = '<tool_call name="probe_connection">{"value":"ok"}'
  await expect(settings.test(saved, 'gm', config)).resolves.toMatchObject({ ok: true })
  expect(requests).toHaveLength(3)
  for (const body of requests) {
    expect(body).toMatchObject({ stop: ['</tool_call>'], reasoning_effort: 'high' })
    expect(body.tools).toBeUndefined()
    expect(body.tool_choice).toBeUndefined()
  }
  await expect(settings.test({ ...saved, toolTransport: 'native' }, 'gm', config)).rejects.toThrow('未完成 GM 工具调用')
  expect(requests[3].tools).toMatchObject([{ function: { name: 'probe_connection' } }])
})

it('probes GM with a real tool call and sends the chosen Responses endpoint and reasoning effort', async () => {
  const requests:{path?:string; body:any}[]=[]
  const base=await endpoint((req,res,body)=>{
    requests.push({path:req.url,body:JSON.parse(body)})
    if(req.url==='/v1/responses') {
      res.end(JSON.stringify({id:'r1',model:'gpt-6.1-terra',created_at:0,usage:{input_tokens:1,output_tokens:1},
        output:[{type:'function_call',id:'f1',call_id:'c1',name:'probe_connection',arguments:'{"value":"ok"}'}]}))
    } else {
      res.end(JSON.stringify({id:'probe',model:'gpt-6.1-terra',choices:[{index:0,message:{role:'assistant',content:'OK'},finish_reason:'stop'}]}))
    }
  })
  const settings=new ModelSettings(folder(),emptySamples)
  const connection={id:'x',protocol:'openai-compatible' as const,toolTransport:'native' as const,baseUrl:base,apiKey:token}
  await expect(settings.test(connection,'gpt-6.1-terra',{role:'gm'})).rejects.toThrow('未完成 GM 工具调用')
  await expect(settings.test(connection,'gpt-6.1-terra',{role:'gm',endpoint:'responses',reasoningEffort:'none'})).resolves.toMatchObject({ok:true})
  expect(requests[0]).toMatchObject({path:'/v1/chat/completions',body:{tools:[{function:{name:'probe_connection'}}]}})
  expect(requests[1]).toMatchObject({path:'/v1/responses',body:{reasoning:{effort:'none'},tools:[{name:'probe_connection'}]}})
})

it('serves redacted settings, discovers four protocol catalogs, probes once and safely handles a missing catalog', async () => {
  const seen: string[] = []
  const base = await endpoint((req, res, body) => {
    seen.push(req.method + ' ' + req.url)
    const headers = req.headers
    if (req.url?.startsWith('/unsupported')) {
      res.statusCode = 404
      res.end(token)
      return
    }
    if (req.method === 'GET') {
      expect([headers.authorization, headers['x-api-key'], headers['x-goog-api-key']]).toContain(
        headers.authorization ? 'Bearer ' + token : token,
      )
      res.end(
        JSON.stringify(
          headers['x-goog-api-key']
            ? { models: [{ name: 'models/flash' }] }
            : { data: [{ id: 'flash' }, { id: 'flash' }] },
        ),
      )
    } else if (headers['x-goog-api-key']) {
      res.end(
        JSON.stringify({
          candidates: [
            { content: { role: 'model', parts: [{ text: 'OK' }] }, finishReason: 'STOP' },
          ],
        }),
      )
    } else if (headers['x-api-key']) {
      res.end(
        JSON.stringify({
          type: 'message',
          id: 'probe',
          role: 'assistant',
          model: 'writer',
          stop_reason: 'end_turn',
          content: [{ type: 'text', text: 'OK' }],
          usage: { input_tokens: 1, output_tokens: 1 },
        }),
      )
    } else {
      expect(JSON.parse(body).model).toBe('writer')
      res.end(
        JSON.stringify({
          id: 'probe',
          created: 0,
          model: 'writer',
          choices: [
            { index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' },
          ],
        }),
      )
    }
  })
  const s = new ModelSettings(folder(), emptySamples)
  const { info, extension } = await loadApp(pack)
  const db = database(':memory:')
  cleanup.push(() => db.close())
  const ledger = new Ledger(db, extension, info.release, undefined, false, s)
  const app = api(ledger, info, 'http://localhost/', 'local')
  const request = (name: string, method: string, body?: unknown) =>
    app.request('/api/settings/models' + name, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  const p = provider('x', base)
  expect((await request('', 'PUT', edit(p))).status).toBe(200)
  const get = await request('', 'GET')
  expect(get.headers.get('cache-control')).toBe('no-store')
  expect(await get.text()).not.toContain(token)
  for (const protocol of ['openai', 'openai-compatible', 'google', 'anthropic']) {
    const connection = { id: 'draft', baseUrl: base, apiKey: token, protocol }
    const r = await request('/discover', 'POST', { connection })
    expect(await r.json()).toEqual({ models: ['flash'] })
    const tested = await request('/test', 'POST', { connection, modelId: 'writer' })
    expect(await tested.json(), protocol).toMatchObject({ ok: true })
  }
  const c = { id: 'x', protocol: p.protocol, baseUrl: base }
  const probed = await request('/test', 'POST', { providerId: c.id, modelId: 'writer' })
  expect(await probed.json()).toMatchObject({ ok: true })
  expect(seen.filter((x) => x.startsWith('POST'))).toHaveLength(5)
  const rejected = await request('/discover', 'POST', {
    connection: { ...c, id: 'draft', baseUrl: base.replace('/v1', '/unsupported'), apiKey: token },
  })
  expect(rejected.status).toBe(502)
  expect(await rejected.text()).not.toContain(token)
  const denied = await request('/test', 'POST', {
    connection: { ...c, id: 'draft', baseUrl: base.replace('/v1', '/unsupported'), apiKey: token },
    modelId: 'writer',
  })
  expect(denied.status).toBe(502)
  expect(await denied.text()).not.toContain(token)
  expect(seen.filter((x) => x.startsWith('POST /unsupported'))).toHaveLength(1)
  expect(db.prepare('SELECT count(*) n FROM executions').get()?.n).toBe(0)
})

it('freezes bindings at acceptance through GM, Writer and repair, then uses the next revision', async () => {
  const calls: string[] = []
  let release!: () => void, entered!: () => void
  const blocked = new Promise<void>((r) => {
      release = r
    }),
    gmStarted = new Promise<void>((r) => {
      entered = r
    })
  let gmRound = 0,
    broken = false
  const { extension, info, samples } = await loadApp(pack)
  let echo = false
  const base = await endpoint(async (req, res, raw) => {
    const body = JSON.parse(raw),
      id = req.url!.split('/')[1],
      name = body.model
    calls.push(id + '/' + name)
    let message
    if (name === 'gm') {
      gmRound++
      if (gmRound === 1) {
        entered()
        await blocked
      }
      const selected = samples.gm[gmRound === 1 ? 'openScene' : 'respondScene']
      message = id === 'b' ? {
        role: 'assistant',
        content: '<tool_call name="' + selected.tool + '">' + JSON.stringify(selected.input),
      } : {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: randomUUID(),
            type: 'function',
            function: { name: selected.tool, arguments: JSON.stringify(selected.input) },
          },
        ],
      }
    } else {
      let value = samples.writer[gmRound === 0 ? 'whisper' : gmRound === 1 ? 'opening' : 'continue']
      if (gmRound === 1 && !broken) {
        broken = true
        value = 'broken format'
      }
      if (echo) value = token
      message = { role: 'assistant', content: value }
    }
    res.end(
      JSON.stringify({
        id: randomUUID(),
        created: 0,
        model: name,
        choices: [{ message, finish_reason: name === 'gm' && id === 'a' ? 'tool_calls' : 'stop' }],
      }),
    )
  })
  const s = new ModelSettings(folder(), samples),
    a = provider('a', base.replace('/v1', '/a')),
    b = provider('b', base.replace('/v1', '/b'))
  a.toolTransport = 'native'
  const first = edit(a)
  s.save(first)
  const db = database(':memory:')
  cleanup.push(() => db.close())
  const ledger = new Ledger(db, extension, info.release, undefined, false, s)
  ledger.mount('local', 'tab')
  const issue = (action: string, payload: Json = {}) => {
    const v = ledger.view('local')
    return ledger.execute({
      ...v,
      action,
      payload,
      expectedCheckpointId: v.checkpointId,
      clientRequestId: randomUUID(),
    })
  }
  await issue('whisper', { input: '在吗？' })
  s.save({ ...first, expectedRevision: 1, slots: { ...first.slots, fast: select('a', 'fast') } })
  await issue('whisper', { input: '还在吗？' })
  await issue('enterScene', { room: 'dining' })
  const opening = issue('openScene')
  await gmStarted
  try {
    s.save({ ...edit(b), expectedRevision: 2 })
  } finally {
    release()
  }
  const receipt = (await opening).receipt
  const next = await issue('respondScene', { pick: { kind: 'custom', text: '杯子里有什么？' } })
  const gm = ledger.journal.events(next.receipt.executionId).find(e => e.kind === 'model_start')
  expect(gm?.data).toMatchObject({ providerId: 'b', toolTransport: 'text_compat', stopSequences: ['</tool_call>'] })
  // The work binds both whispers to Writer. The repair still uses the accepted fast slot.
  expect(calls).toEqual(['a/writer', 'a/writer', 'a/gm', 'a/writer', 'a/fast', 'b/gm', 'b/writer'])
  const events = ledger.journal.events(receipt.executionId)
  expect(events[0].data).toMatchObject({ modelSettings: { mode: 'live', revision: 2 } })
  expect(events.filter((e) => e.kind === 'model_start').map((e) => e.data)).toEqual([
    expect.objectContaining({ providerId: 'a', modelId: 'gm', toolTransport: 'native' }),
    expect.objectContaining({ providerId: 'a', modelId: 'writer' }),
    expect.objectContaining({ providerId: 'a', modelId: 'fast', role: 'repair' }),
  ])
  expect(JSON.stringify(events)).not.toContain(token)
  echo = true
  const head = ledger.view('local').checkpointId
  await expect(
    issue('respondScene', { pick: { kind: 'custom', text: '再看看。' } }),
  ).rejects.toThrow()
  expect(ledger.view('local').checkpointId).toBe(head)
  for (const table of ['checkpoints', 'floors', 'executions', 'execution_events']) {
    expect(JSON.stringify(db.prepare('SELECT * FROM ' + table).all())).not.toContain(token)
  }
}, 10000)
