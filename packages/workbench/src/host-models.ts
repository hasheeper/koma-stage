import { shallowRef } from 'vue'
import type { client } from './surface'
import type { PublicSettings, SettingsInput, Connection, Slots, ProbeOptions } from '@koma/server/settings'
export type { PublicSettings, SettingsInput, Connection, Slots } from '@koma/server/settings'
export const roles = ['gm', 'writer', 'fast'] as const
export type Role = (typeof roles)[number]
export const roleLabel = { gm: 'GM', writer: 'Writer', fast: 'Fast' }
// Display only. Bindings, menus and audit payloads retain the exact model ID.
export function modelShortName(id: string) {
  const name = id.trim().replace(/\s+\[[^\]]+\]$/, '')
  return name.slice(name.lastIndexOf('/') + 1) || id
}

export const protocolLabel = {
  'openai-compatible': 'OpenAI 兼容格式',
  openai: 'OpenAI API',
  anthropic: 'Anthropic Messages',
  google: 'Gemini GenerateContent',
}
export function usesOpenAI(protocol: Connection['protocol'] | undefined) {
  return protocol==='openai' || protocol==='openai-compatible'
}
export function changeBinding(previous:Slots[Role], selected:Slots[Role], protocol:Connection['protocol']|undefined):Slots[Role] {
  if (!selected) return null
  return {...selected,...(previous?.reasoningEffort && {reasoningEffort:previous.reasoningEffort}),
    ...(usesOpenAI(protocol) && previous?.endpoint && {endpoint:previous.endpoint})}
}
export function draftFrom(s: PublicSettings): SettingsInput {
  return {
    expectedRevision: s.revision,
    mode: s.mode,
    slots: Object.fromEntries(roles.map(role=>[role,s.slots[role] && {...s.slots[role]}])) as Slots,
    providers: s.providers.map(({ id, name, protocol, toolTransport, baseUrl, models, capacities }) => ({
      id,
      name,
      protocol,
      toolTransport: toolTransport ?? 'native',
      baseUrl,
      models: [...models],
      capacities: capacities?.map(limit=>({...limit})),
      apiKey: '',
    })),
  }
}
async function checked(r: Response) {
  if (!r.ok) {
    const body = await r.json().catch(() => ({}))
    throw Error(body.message || '宿主请求未成功')
  }
}
export function hostModels(rpc: typeof client) {
  const current = shallowRef<PublicSettings>()
  const endpoint = rpc.api.settings.models
  function accept(value: PublicSettings) {
    if (!current.value || value.revision >= current.value.revision) current.value = value
  }
  async function refresh() {
    const r = await endpoint.$get()
    await checked(r)
    accept(await r.json())
  }
  async function save(value: SettingsInput) {
    const r = await endpoint.$put({ json: value })
    if (Number(r.status) === 409) await refresh()
    await checked(r)
    accept(await r.json())
  }
  async function test(connection: Connection, modelId: string, options:ProbeOptions={}) {
    const r = await endpoint.test.$post({ json: { connection, modelId,...options } })
    await checked(r)
    return (await r.json()).elapsedMs
  }
  async function discover(connection: Connection) {
    const r = await endpoint.discover.$post({ json: { connection } })
    await checked(r)
    return (await r.json()).models
  }
  return { current, accept, save, refresh, test, discover }
}
export type ModelCenter = ReturnType<typeof hostModels>
