import { mkdirSync, existsSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { generateText, APICallError, tool } from 'ai'
import { z } from '@koma/protocol'
import { credentialFor, modelFor, modelRunner, readBindings, reasoningOptions, type Binding } from './models'
import { ModelKeys } from './model-keys'
import { defaultGmWindow } from './gm-budget'
import { sampleModels, type Samples } from './mock-models'
import { runTextTools, TextToolError } from './text-tools'
import {
  baseFor,
  callTuning,
  capacity,
  mode,
  slots,
  toolTransport,
  providerInput,
  publicSettings,
  settingsInput,
  SettingsError,
  type PublicSettings,
  type Connection,
  type ProbeOptions,
  type SettingsInput,
  type Slots,
} from './settings-contract'

const tuning = z.object({
  temperature: z.number().optional(),
  maxOutputTokens: z.int().positive().optional(),
  contextWindow: z.int().positive().optional(),
  timeoutMs: z.int().positive().optional(),
  thinkingOff: z.boolean().optional(),
})
const stored = z.strictObject({
  revision: z.int().nonnegative(),
  mode,
  // Files written before transport selection used the native tool loop.
  providers: z.array(providerInput.extend({
    toolTransport: toolTransport.default('native'),
    sealedApiKey: z.string().optional(),
  })),
  slots,
  legacy: z
    .record(z.string(), tuning.extend({ providerId: z.string(), modelId: z.string() }))
    .optional(),
})
type Stored = z.infer<typeof stored>

function empty(): Stored {
  return { revision: 0, mode: 'mock', providers: [], slots: { gm: null, writer: null, fast: null } }
}
function migrate(path: string): Stored {
  const previous = readBindings(path)
  const value = empty()
  value.mode = 'live'
  value.legacy = {}
  function importBinding(role: string, b: Binding) {
    const apiKey = credentialFor(b) ?? ''
    const baseUrl = b.baseURL ?? ''
    let p = value.providers.find(
      (x) => x.protocol === b.provider && x.baseUrl === baseUrl && x.apiKey === apiKey,
    )
    if (!p) {
      p = { id: randomUUID(), name: '导入连接 '+(value.providers.length+1), protocol: b.provider,
        toolTransport: b.toolTransport ?? 'native', baseUrl, apiKey, models: [] }
      value.providers.push(p)
    }
    if (!p.models.includes(b.model)) p.models.push(b.model)
    const selection = { providerId: p.id, modelId: b.model }
    value.legacy![role] = { ...selection, ...tuning.parse(b) }
    return selection
  }
  value.slots.gm = importBinding('gm', previous.gm)
  value.slots.writer = importBinding('writer', previous.writer)
  for (const [preset, b] of Object.entries(previous.profiles ?? {}))
    importBinding('profile/' + preset, b)
  const fast = previous.profiles?.fast ?? previous.repair
  if (fast) value.slots.fast = importBinding('fast', fast)
  return value
}
function checkCapacity(value:z.infer<typeof capacity>) {
  if (value.contextWindow !== undefined && (value.maxOutputTokens ?? 0) >= value.contextWindow)
    throw new SettingsError('最大输出必须小于上下文窗口')
}

function sameEndpoint(a: Connection, b: Connection) {
  return a.protocol === b.protocol && baseFor(a) === baseFor(b)
}

function needsBoundKey(s: Stored) {
  const profiles = Object.entries(s.legacy ?? {}).filter(([role]) => role.startsWith('profile/'))
  return s.providers.some(p => p.sealedApiKey !== undefined && (
    Object.values(s.slots).some(slot => slot?.providerId === p.id) ||
    profiles.some(([, slot]) => slot.providerId === p.id && p.models.includes(slot.modelId))
  ))
}

function validate(s: Stored) {
  if (new Set(s.providers.map((p) => p.id)).size !== s.providers.length)
    throw new SettingsError('供应商 ID 重复')
  for (const p of s.providers) {
    baseFor(p)
    const seen=new Set<string>()
    for (const limit of p.capacities ?? []) {
      if (seen.has(limit.modelId)) throw new SettingsError('模型容量配置重复')
      seen.add(limit.modelId)
      if (!p.models.includes(limit.modelId)) throw new SettingsError('容量配置需要对应已添加的模型')
      checkCapacity(limit)
    }
  }
  for (const selected of Object.values(s.slots)) {
    if (selected) checkCapacity(selected)
    if (
      selected &&
      !s.providers.some((p) => p.id === selected.providerId && p.models.includes(selected.modelId))
    )
      throw new SettingsError('请先解除或更换引用了该供应商或模型的槽位')
  }
  if (s.mode === 'live') {
    if (!s.slots.gm || !s.slots.writer) throw new SettingsError('Live 需要分别绑定 GM 和 Writer')
    if (needsBoundKey(s)) throw new SettingsError('请为所选供应商重新输入 API Key')
    for (const slot of Object.values(s.slots)) {
      const p = s.providers.find((p) => p.id === slot?.providerId)
      if (p && !p.apiKey && p.protocol !== 'openai-compatible')
        throw new SettingsError('请先为所选供应商填写 API Key')
    }
  }
}
function bindingsFor(s: Stored) {
  function resolve(selection: NonNullable<Slots['gm']>, role: string): Binding {
    const p = s.providers.find((p) => p.id === selection.providerId)!
    const old = s.legacy?.[role]
    const options =
      old?.providerId === p.id && old.modelId === selection.modelId ? tuning.parse(old) : {}
    const limit=p.capacities?.find(item=>item.modelId===selection.modelId)
    const resolved = {...options,...(limit && {contextWindow:limit.contextWindow,maxOutputTokens:limit.maxOutputTokens}),
      ...capacity.parse(selection)}
    checkCapacity(resolved)
    return {
      ...resolved,
      ...callTuning.parse(selection),
      provider: p.protocol,
      providerId: p.id,
      toolTransport: p.toolTransport,
      model: selection.modelId,
      baseURL: baseFor(p),
      apiKey: p.apiKey ?? '',
    }
  }
  const writer = resolve(s.slots.writer!, 'writer')
  const fast = s.slots.fast ? resolve(s.slots.fast, 'fast') : writer
  const profiles: Record<string, Binding> = Object.create(null)
  for (const [key, sel] of Object.entries(s.legacy ?? {})) {
    if (
      key.startsWith('profile/') &&
      s.providers.some((p) => p.id === sel.providerId && p.models.includes(sel.modelId))
    )
      profiles[key.slice(8)] = resolve(sel, key)
  }
  profiles.fast = fast
  return { gm: resolve(s.slots.gm!, 'gm'), writer, repair: fast, profiles }
}
export class ModelSettings {
  readonly observers = new Set<(value: PublicSettings) => void>()
  private state: Stored
  private file: string
  private mocks: ReturnType<typeof modelRunner>
  private access: ReturnType<typeof modelRunner>
  constructor(dir: string, samples: Samples, importPath?: string, private readonly keys = new ModelKeys()) {
    const folder = join(dir, 'settings')
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    this.file = join(folder, 'models.json')
    const existing = existsSync(this.file)
    try {
      this.state = existing
        ? stored.parse(JSON.parse(readFileSync(this.file, 'utf8')))
        : importPath ? stored.parse(migrate(importPath)) : empty()
    } catch {
      throw new SettingsError('无法读取模型设置，请检查配置文件的路径和格式')
    }
    const rewrite = !existing || this.state.providers.some(p => p.apiKey !== undefined)
    for (const p of this.state.providers) {
      if (p.sealedApiKey === undefined) continue
      p.apiKey = this.keys.open(p, p.sealedApiKey)
      // Only inaccessible keys retain their sealed form in memory.
      if (p.apiKey) delete p.sealedApiKey
    }
    if (needsBoundKey(this.state)) this.state.mode = 'mock'
    validate(this.state)
    if (rewrite) this.persist(this.state)
    this.mocks = sampleModels(samples)
    this.access = this.runner(this.state)
  }
  private runner(s: Stored) {
    return s.mode === 'live' ? modelRunner(bindingsFor(s)) : this.mocks
  }
  private persist(s: Stored) {
    const providers = s.providers.map(({ apiKey, ...p }) => ({
      ...p,
      sealedApiKey: apiKey ? this.keys.seal(p, apiKey) : p.sealedApiKey,
    }))
    const tmp = this.file + '.' + randomUUID()
    try {
      writeFileSync(tmp, JSON.stringify({ ...s, providers }), { mode: 0o600, flag: 'wx', flush: true })
      renameSync(tmp, this.file)
    } finally {
      rmSync(tmp, { force: true })
    }
  }
  read(): PublicSettings {
    const selected=structuredClone(this.state.slots)
    for (const role of Object.keys(selected) as (keyof Slots)[]) {
      const slot=selected[role], old=this.state.legacy?.[role]
      if (!slot || !old || slot.providerId!==old.providerId || slot.modelId!==old.modelId) continue
      const provider=this.state.providers.find(p=>p.id===slot.providerId)
      if (!provider?.capacities?.some(entry=>entry.modelId===slot.modelId))
        selected[role]={...capacity.parse(old),...slot}
    }
    return publicSettings.parse({
      defaultGmWindow,
      revision: this.state.revision,
      mode: this.state.mode,
      slots: selected,
      providers: this.state.providers.map(({ apiKey, sealedApiKey, ...p }) => ({
        ...p,
        models: [...p.models],
        hasApiKey: !!apiKey,
        needsApiKey: sealedApiKey !== undefined,
        keySuffix: apiKey && apiKey.length > 4 ? apiKey.slice(-4) : '',
      })),
    })
  }
  capture() {
    return { models: this.access, revision: this.state.revision, mode: this.state.mode }
  }
  save(input: SettingsInput) {
    const edit = settingsInput.parse(input)
    if (edit.expectedRevision !== this.state.revision)
      throw new SettingsError('设置已在其他窗口更新，请重新载入', 409)
    const providers = edit.providers.map((p) => {
      const old = this.state.providers.find((item) => item.id === p.id)
      if (!p.apiKey && old && (old.apiKey || old.sealedApiKey !== undefined) && !sameEndpoint(old, p))
        throw new SettingsError('更换协议或地址后请重新输入 API Key')
      return {
        ...p,
        capacities:(p.capacities ?? old?.capacities)?.filter(item=>p.models.includes(item.modelId)),
        toolTransport: p.toolTransport ?? old?.toolTransport ?? 'text_compat',
        models: [...new Set(p.models)],
        apiKey: p.apiKey || old?.apiKey || '',
        sealedApiKey: p.apiKey ? undefined : old?.sealedApiKey,
      }
    })
    const s: Stored = {
      ...this.state,
      providers,
      slots: edit.slots,
      mode: edit.mode,
      revision: this.state.revision + 1,
    }
    validate(s)
    const runner = this.runner(s)
    this.persist(s)
    this.state = s
    this.access = runner
    const view = this.read()
    for (const notify of this.observers) notify(view)
    return view
  }
  source(input: { providerId: string } | { connection: Connection }): Connection {
    if ('connection' in input) return input.connection
    const saved = this.state.providers.find((p) => p.id === input.providerId)
    if (!saved) throw new SettingsError('找不到已保存的供应商', 404)
    return { id: saved.id, protocol: saved.protocol, baseUrl: saved.baseUrl, toolTransport: saved.toolTransport }
  }
  private credentials(c: Connection) {
    const baseURL = baseFor(c)
    const old = this.state.providers.find((p) => p.id === c.id)
    const same = old && sameEndpoint(old, c)
    if (!c.apiKey && old?.sealedApiKey !== undefined)
      throw new SettingsError('请重新输入 API Key')
    if (!c.apiKey && old?.apiKey && !same)
      throw new SettingsError('测试新地址请重新输入 API Key')
    return {
      baseURL, apiKey: c.apiKey || (same ? old.apiKey : '') || '',
      transport: c.toolTransport ?? old?.toolTransport ?? 'text_compat',
    }
  }
  async test(c: Connection, modelId: string, config: ProbeOptions = {}) {
    const { baseURL, apiKey, transport } = this.credentials(c)
    const slot = config.role && this.read().slots[config.role]
    const saved = slot && slot.providerId === c.id && slot.modelId === modelId ? slot : undefined
    const limit = this.state.providers.find(p => p.id === c.id)?.capacities?.find(item => item.modelId === modelId)
    const maxOutputTokens = config.maxOutputTokens === undefined
      ? saved?.maxOutputTokens ?? limit?.maxOutputTokens
      : config.maxOutputTokens ?? undefined
    const binding: Binding = { provider:c.protocol, model:modelId, baseURL, apiKey,
      ...callTuning.parse(saved ?? {}), ...callTuning.parse(config) }
    const gm = config.role === 'gm'
    const description = 'Confirm tool use on this connection.'
    const schema = z.strictObject({ value: z.literal('ok') })
    const prompt = gm ? 'Call probe_connection with value "ok".' : 'Reply OK.'
    const start = Date.now()
    try {
      const providerOptions=reasoningOptions(binding)
      const settings = {
        model: modelFor(binding), providerOptions,
        maxOutputTokens,
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(15000),
      }
      if (gm && transport === 'text_compat') {
        await runTextTools({
          settings, instructions: '', prompt,
          tools: new Map([['probe_connection', { description, schema }]]),
          maxSteps: 2, stopAfter: 'probe_connection', execute: async () => null,
        })
      } else {
        const tools = gm ? { probe_connection: tool({ description, inputSchema: schema }) } : undefined
        const result = await generateText({ ...settings, prompt, tools })
        if (result.finishReason === 'length') throw new SettingsError('连接测试响应达到输出上限，已截断', 502)
        if (!gm && !result.text.trim()) throw new SettingsError('模型已响应，但没有返回正文', 502)
        if (gm && !result.toolCalls.some(call => call.toolName === 'probe_connection' && !call.invalid))
          throw new SettingsError('模型已响应，但未完成 GM 工具调用', 502)
      }
      return { ok: true, elapsedMs: Date.now() - start }
    } catch (err) {
      if (err instanceof SettingsError) throw err
      if (err instanceof TextToolError) throw new SettingsError(
        err.message.includes('截断') ? 'GM 工具探测响应已截断' : '模型已响应，但未完成 GM 文本工具调用', 502)
      const status = APICallError.isInstance(err) ? err.statusCode : undefined
      if (status===400 && gm && transport === 'native' && APICallError.isInstance(err) && /reasoning_effort/i.test(err.message+' '+err.responseBody))
        throw new SettingsError('GM 工具探测失败（HTTP 400）：可将推理设为关闭，或使用支持工具的 Responses 接口',502)
      if (status && status >= 200 && status < 300)
        throw new SettingsError('供应商已响应，返回内容与所选协议不符', 502)
      throw new SettingsError(
        (gm ? 'GM 工具探测失败' : '连接测试失败') + (status ? '（HTTP ' + status + '）' : '，请核对地址、模型和网络'),
        502,
      )
    }
  }
  async discover(c: Connection) {
    const { baseURL, apiKey } = this.credentials(c)
    const headers: Record<string, string> = {}
    if (c.protocol === 'anthropic') {
      headers['anthropic-version'] = '2023-06-01'
      headers['x-api-key'] = apiKey
    } else if (c.protocol === 'google') {
      headers['x-goog-api-key'] = apiKey
    } else if (apiKey) headers.Authorization = 'Bearer ' + apiKey
    try {
      const r = await fetch(baseURL + '/models', {
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(12000),
      })
      if (!r.ok)
        throw new SettingsError('无法读取模型目录（HTTP ' + r.status + '），可手动添加', 502)
      const body = z
        .object({
          data: z.array(z.object({ id: z.string() })).optional(),
          models: z.array(z.object({ name: z.string() })).optional(),
        })
        .parse(await r.json())
      const candidates =
        body.data?.map((row) => row.id) ??
        body.models?.map((row) => row.name.replace(/^models\//, '')) ??
        []
      const ids = [
        ...new Set(candidates.filter((id) => id.trim() && (!apiKey || !id.includes(apiKey)))),
      ]
      if (!ids.length) throw new SettingsError('该连接没有返回候选模型，可手动添加', 502)
      return { models: ids }
    } catch (err) {
      if (err instanceof SettingsError) throw err
      throw new SettingsError('无法读取模型目录，可手动添加模型 ID', 502)
    }
  }
}
