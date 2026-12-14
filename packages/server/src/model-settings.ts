import { mkdirSync, existsSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { generateText, APICallError, tool } from 'ai'
import { z } from '@koma/protocol'
import { credentialFor, modelFor, modelRunner, readBindings, reasoningOptions, type Binding } from './models'
import { sampleModels, type Samples } from './mock-models'
import { runTextTools, TextToolError } from './text-tools'
import {
  baseFor,
  callTuning,
  mode,
  slots,
  toolTransport,
  providerInput,
  publicSettings,
  settingsInput,
  SettingsError,
  type PublicSettings,
  type Connection,
  type CallTuning,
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
  providers: z.array(providerInput.extend({ toolTransport: toolTransport.default('native') })),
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
  const fast = previous.profiles?.whisper ?? previous.repair
  if (fast) value.slots.fast = importBinding('fast', fast)
  return value
}
function validate(s: Stored) {
  if (new Set(s.providers.map((p) => p.id)).size !== s.providers.length)
    throw new SettingsError('供应商 ID 重复')
  for (const p of s.providers) baseFor(p)
  for (const selected of Object.values(s.slots)) {
    if (
      selected &&
      !s.providers.some((p) => p.id === selected.providerId && p.models.includes(selected.modelId))
    )
      throw new SettingsError('请先解除或更换引用了该供应商或模型的槽位')
  }
  if (s.mode === 'live') {
    if (!s.slots.gm || !s.slots.writer) throw new SettingsError('Live 需要分别绑定 GM 和 Writer')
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
    return {
      ...options,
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
  profiles.whisper = profiles.fast = fast
  return { gm: resolve(s.slots.gm!, 'gm'), writer, repair: fast, profiles }
}
export class ModelSettings {
  readonly observers = new Set<(value: PublicSettings) => void>()
  private state: Stored
  private file: string
  private mocks: ReturnType<typeof modelRunner>
  private access: ReturnType<typeof modelRunner>
  constructor(dir: string, samples: Samples, importPath?: string) {
    const folder = join(dir, 'settings')
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    this.file = join(folder, 'models.json')
    this.state = existsSync(this.file)
      ? stored.parse(JSON.parse(readFileSync(this.file, 'utf8')))
      : importPath
        ? migrate(importPath)
        : empty()
    validate(this.state)
    if (!existsSync(this.file)) this.persist(this.state)
    this.mocks = sampleModels(samples)
    this.access = this.runner(this.state)
  }
  private runner(s: Stored) {
    return s.mode === 'live' ? modelRunner(bindingsFor(s)) : this.mocks
  }
  private persist(s: Stored) {
    const tmp = this.file + '.' + randomUUID()
    try {
      writeFileSync(tmp, JSON.stringify(s), { mode: 0o600, flag: 'wx', flush: true })
      renameSync(tmp, this.file)
    } finally {
      rmSync(tmp, { force: true })
    }
  }
  read(): PublicSettings {
    return publicSettings.parse({
      revision: this.state.revision,
      mode: this.state.mode,
      slots: structuredClone(this.state.slots),
      providers: this.state.providers.map(({ apiKey, ...p }) => ({
        ...p,
        models: [...p.models],
        hasApiKey: !!apiKey,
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
      return {
        ...p,
        toolTransport: p.toolTransport ?? old?.toolTransport ?? 'text_compat',
        models: [...new Set(p.models)],
        apiKey: p.apiKey || old?.apiKey || '',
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
    const same = old && old.protocol === c.protocol && baseFor(old) === baseURL
    if (!c.apiKey && old?.apiKey && !same)
      throw new SettingsError('测试新地址请填写 Key，或先保存连接变更')
    return {
      baseURL, apiKey: c.apiKey || (same ? old.apiKey : '') || '',
      transport: c.toolTransport ?? old?.toolTransport ?? 'text_compat',
    }
  }
  async test(c: Connection, modelId: string, config:CallTuning & {role?: 'gm'|'writer'|'fast'} = {}) {
    const { baseURL, apiKey, transport } = this.credentials(c)
    const slot=config.role && this.state.slots[config.role]
    const saved=slot && slot.providerId===c.id && slot.modelId===modelId ? callTuning.parse(slot) : {}
    const binding:Binding={ provider:c.protocol,model:modelId,baseURL,apiKey,...saved,...callTuning.parse(config) }
    const gm = config.role === 'gm'
    const description = 'Confirm tool use on this connection.'
    const schema = z.strictObject({ value: z.literal('ok') })
    const prompt = gm ? 'Call probe_connection with value "ok".' : 'Reply OK.'
    const start = Date.now()
    try {
      const providerOptions=reasoningOptions(binding)
      const settings = {
        model: modelFor(binding), providerOptions,
        maxOutputTokens: gm || providerOptions ? 1024 : 16,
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
        if (gm && !result.toolCalls.some(call => call.toolName === 'probe_connection' && !call.invalid))
          throw new SettingsError('模型已响应，但未完成 GM 工具调用', 502)
      }
      return { ok: true, elapsedMs: Date.now() - start }
    } catch (err) {
      if (err instanceof SettingsError) throw err
      if (err instanceof TextToolError) throw new SettingsError('模型已响应，但未完成 GM 文本工具调用', 502)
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
