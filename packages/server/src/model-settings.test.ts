import { expect, it } from 'vitest'
import { randomBytes } from 'node:crypto'
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { generateText } from 'ai'
import { ModelKeys } from './model-keys'
import { ModelSettings } from './model-settings'
import { api } from './http'
import { loadApp } from './app-package'
import { Ledger } from './ledger'
import { database } from './database'

import { cleanup, emptySamples, folder, endpoint, token, provider, select, edit } from './settings.test-support'
import {buildHearing} from '../../../tests/hearing-fixture'

const account = randomBytes(32)
function settingsAt(dir: string, key = account, legacy?: string) {
  return new ModelSettings(dir, emptySamples, legacy, new ModelKeys(() => key))
}

it('keeps keys write-only, persists atomically, rejects stale or dangling bindings and draft credential forwarding', () => {
  const dir = folder(),
    s = settingsAt(dir)
  const e = edit(provider('a', 'http://127.0.0.1:1/v1'))
  s.save(e)
  const safe = s.read()
  expect(JSON.stringify(safe)).not.toContain(token)
  expect(safe.providers[0]).toMatchObject({ hasApiKey: true, keySuffix: '3456' })
  const file = join(dir, 'settings/models.json')
  if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
  const stored = readFileSync(file, 'utf8')
  expect(stored).not.toContain(token)
  expect(JSON.parse(stored).providers[0]).not.toHaveProperty('apiKey')
  expect(safe.providers[0]).not.toHaveProperty('sealedApiKey')
  const original = JSON.parse(stored).providers[0].sealedApiKey
  expect(original).toMatch(/^v1\./)
  for (const change of [{ baseUrl: 'https://new.invalid' }, { protocol: 'openai' as const }]) {
    const changed = { ...e.providers[0], ...change, apiKey: '' }
    expect(() => s.save({ ...e, expectedRevision: 1, providers: [changed] })).toThrow('重新输入')
  }
  expect(() => s.save(e)).toThrow('其他窗口')
  expect(() => s.save({ ...e, expectedRevision: 1, providers: [] })).toThrow('槽位')
  s.save({
    ...e,
    expectedRevision: 1,
    providers: [{ ...e.providers[0], apiKey: '', name: '重命名' }],
  })
  expect(JSON.parse(readFileSync(file, 'utf8')).providers[0].sealedApiKey).not.toBe(original)
  expect(settingsAt(dir).read()).toEqual(s.read())
  expect(s.read().providers[0].keySuffix).toBe('3456')
  return expect(
    s.discover({ id: 'a', protocol: 'openai-compatible', baseUrl: 'http://127.0.0.1:2/v1' }),
  ).rejects.toThrow('新地址')
})

it('keeps existing connections native, defaults new ones to text and persists explicit switches', () => {
  const dir = folder()
  settingsAt(dir)
  const old = provider('old', 'http://127.0.0.1:1/v1')
  const fresh = provider('new', 'http://127.0.0.1:2/v1')
  const { mode, slots } = edit(old)
  writeFileSync(join(dir, 'settings/models.json'), JSON.stringify({ revision: 1, mode, slots, providers: [old] }))
  const settings = settingsAt(dir)
  expect(settings.read().providers[0].toolTransport).toBe('native')
  expect(readFileSync(join(dir, 'settings/models.json'), 'utf8')).not.toContain(token)
  expect(settingsAt(dir).read()).toEqual(settings.read())
  const pairs = { mode, slots, providers: [old, fresh] }
  const saved = settings.save({ ...pairs, expectedRevision: 1 })
  expect(saved.providers.map(p => p.toolTransport)).toEqual(['native', 'text_compat'])
  settings.save({ ...pairs, expectedRevision: 2, providers: [
    { ...old, toolTransport: 'text_compat' }, { ...fresh, toolTransport: 'native' },
  ] })
  const reopened = settingsAt(dir)
  const retained = reopened.save({ ...pairs, expectedRevision: 3 })
  expect(retained.providers.map(p => p.toolTransport)).toEqual(['text_compat', 'native'])
})

it('keeps bindings and sealed values on account change, then accepts a replacement key', async () => {
  const dir = folder()
  const next = randomBytes(32)
  const e = edit(provider('a', 'https://example.invalid/v1'))
  settingsAt(dir).save(e)
  const file = join(dir, 'settings/models.json')
  const before = readFileSync(file, 'utf8')
  const moved = settingsAt(dir, next)
  expect(moved.capture().mode).toBe('mock')
  expect(moved.read()).toMatchObject({
    slots: e.slots, providers: [{ hasApiKey: false, needsApiKey: true, keySuffix: '' }],
  })
  expect(readFileSync(file, 'utf8')).toBe(before)
  const blank = { ...e.providers[0], apiKey: '', name: '重命名' }
  await expect(moved.discover(blank)).rejects.toThrow('重新输入')
  expect(() => moved.save({ ...edit(blank), expectedRevision: 1 })).toThrow('重新输入')
  moved.save({ ...edit(blank), expectedRevision: 1, mode: 'mock' })
  expect(settingsAt(dir).read().providers[0].hasApiKey).toBe(true)
  expect(settingsAt(dir, next).read().providers[0].needsApiKey).toBe(true)
  const replacement = randomBytes(16).toString('hex') + '7890'
  const saved = moved.save({ ...edit({ ...blank, apiKey: replacement }), expectedRevision: 2 })
  expect(saved.mode).toBe('live')
  expect(saved.providers[0]).toMatchObject({ needsApiKey: false, keySuffix: '7890' })
  expect(settingsAt(dir, next).read()).toEqual(saved)
  expect(settingsAt(dir).capture().mode).toBe('mock')
})

it('allows Live after replacing the bound key while an unused connection is still locked', () => {
  const dir = folder()
  const next = randomBytes(32)
  const e = edit(provider('a', 'https://example.invalid/v1'))
  const other = provider('b', 'https://other.invalid')
  settingsAt(dir).save({ ...e, providers: [...e.providers, other] })
  const moved = settingsAt(dir, next)
  moved.save({ ...e, expectedRevision: 1, providers: [...e.providers, { ...other, apiKey: '' }] })
  const reopened = settingsAt(dir, next).read()
  expect(reopened.mode).toBe('live')
  expect(reopened.providers.map(p => p.needsApiKey)).toEqual([false, true])
})

it('binds encrypted keys to the endpoint and handles unreadable ciphertext as a missing key', () => {
  const dir = folder()
  const e = edit(provider('a', 'https://example.invalid/v1'))
  settingsAt(dir).save(e)
  const file = join(dir, 'settings/models.json')
  const disk = JSON.parse(readFileSync(file, 'utf8'))
  for (const change of [{ baseUrl: 'https://other.invalid' }, { protocol: 'openai' }, { sealedApiKey: 'v1.invalid' }]) {
    const providers = [{ ...disk.providers[0], ...change }]
    writeFileSync(file, JSON.stringify({ ...disk, providers }))
    const reopened = settingsAt(dir)
    expect(reopened.read().providers[0].needsApiKey).toBe(true)
    expect(reopened.capture().mode).toBe('mock')
  }
})

it('imports legacy bindings once and never persists their plaintext key', () => {
  const dir = folder()
  const config = join(dir, 'legacy.json')
  const binding = { provider: 'openai', model: 'test', apiKey: token }
  writeFileSync(config, JSON.stringify({ gm: binding, writer: binding }))
  const imported = settingsAt(dir, account, config)
  expect(readFileSync(join(dir, 'settings/models.json'), 'utf8')).not.toContain(token)
  expect(imported.read().providers[0].keySuffix).toBe('3456')
  expect(settingsAt(dir).read()).toEqual(imported.read())
})

it('keeps Mock keyless and refuses to persist a secret if account storage is unavailable', () => {
  const dir = folder()
  const keys = new ModelKeys(() => { throw Error('storage unavailable') })
  const settings = new ModelSettings(dir, emptySamples, undefined, keys)
  const file = join(dir, 'settings/models.json')
  const before = readFileSync(file, 'utf8')
  expect(() => settings.save(edit(provider('a', 'https://example.invalid')))).toThrow('加密')
  expect(settings.read().revision).toBe(0)
  expect(readFileSync(file, 'utf8')).toBe(before)
  expect(readdirSync(join(dir, 'settings'))).toEqual(['models.json'])
  settingsAt(dir).save(edit(provider('a', 'https://example.invalid')))
  expect(new ModelSettings(dir, emptySamples, undefined, keys).capture().mode).toBe('mock')
})

it('uses only declared limits on the wire and reports truncated generations and probes', async () => {
  const requests: Record<string, unknown>[] = []
  let finish = 'stop'
  const base = await endpoint((_req, res, body) => {
    requests.push(JSON.parse(body))
    res.end(JSON.stringify({id:'test',model:'writer',choices:[
      {index:0,message:{role:'assistant',content:'OK'},finish_reason:finish},
    ]}))
  })
  const settings = settingsAt(folder())
  const p = provider('test', base)
  const draft = edit(p)
  draft.slots.fast = select(p.id,'fast')
  p.capacities = [{modelId:'fast',contextWindow:5000,maxOutputTokens:3000}]
  settings.save(draft)
  const connection = settings.source({providerId:p.id})
  const {models} = settings.capture()
  const send = (role:'gm'|'writer'|'repair',profile:string,prompt='test') =>
    generateText({...models(role,profile,new AbortController().signal,()=>{},{left:1}),prompt})
  await send('gm','task','字'.repeat(250001))
  await send('writer','normal')
  await send('writer','fast')
  await send('repair','normal')
  await settings.test(connection,'writer')
  await settings.test(connection,'fast',{role:'fast'})
  await settings.test(connection,'fast',{role:'fast',maxOutputTokens:null})
  expect(requests.map(r=>r.max_tokens)).toEqual([undefined,undefined,3000,3000,undefined,3000,undefined])
  await expect(send('writer','fast','字'.repeat(2000))).rejects.toThrow('上下文窗口')
  expect(requests).toHaveLength(7)
  finish = 'length'
  await expect(settings.test(connection,'writer')).rejects.toThrow('截断')
  await expect(send('gm','task')).rejects.toThrow('截断')
  await expect(send('writer','normal')).rejects.toThrow('截断')
  await expect(send('repair','normal')).rejects.toThrow('截断')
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
  const settings = settingsAt(folder())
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
    expect(body.max_tokens).toBeUndefined()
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
  const settings=settingsAt(folder())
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
  const s = settingsAt(folder())
  const { info, extension } = await loadApp(await buildHearing(folder()))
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

it('freezes explicit Fast and ordinary whisper bindings at acceptance',()=>{
  const settings=settingsAt(folder())
  const draft=edit(provider('court','http://127.0.0.1:1/v1'))
  settings.save({...draft,slots:{...draft.slots,fast:select('court','fast')}})
  const accepted=settings.capture()
  settings.save({...draft,expectedRevision:1,slots:{...draft.slots,writer:select('court','fast')}})
  const model=(binding:typeof accepted,profile:string)=>
    binding.models('writer',profile,new AbortController().signal,()=>{},{left:1}).model.modelId
  expect(model(accepted,'whisper')).toBe('writer')
  expect(model(accepted,'fast')).toBe('fast')
  expect(model(settings.capture(),'whisper')).toBe('fast')
})
