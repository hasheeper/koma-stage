import { z } from '@koma/protocol'

export const protocols = z.enum(['openai', 'anthropic', 'google', 'openai-compatible'])
export const toolTransport = z.enum(['text_compat', 'native'])
export const mode = z.enum(['live', 'mock'])
const name = z.string().trim().min(1)
const endpoint = z
  .string()
  .trim()
  .refine((value) => {
    if (!value) return true
    try {
      const u = new URL(value)
      return (
        ['http:', 'https:'].includes(u.protocol) &&
        !u.username &&
        !u.password &&
        !u.search &&
        !u.hash
      )
    } catch {
      return false
    }
  }, '地址须为不含凭据、查询参数或片段的 HTTP(S) 基础路径')
export const connection = z.strictObject({
  id: name,
  protocol: protocols,
  toolTransport: toolTransport.optional(),
  baseUrl: endpoint,
  apiKey: z.string().trim().optional(),
})
export const capacity = z.object({
  contextWindow: z.int().min(2).optional(),
  maxOutputTokens: z.int().positive().optional(),
})
export const providerInput = connection.extend({
  name, models: z.array(name),
  capacities: z.array(capacity.extend({modelId:name})).optional(),
})
export const reasoningEffort = z.enum(['default','none','low','medium','high'])
export const openAIEndpoint = z.enum(['chat','responses'])
export const callTuning = z.object({ reasoningEffort: reasoningEffort.optional(), endpoint: openAIEndpoint.optional() })
const binding = z.strictObject({ providerId: name, modelId: name, ...callTuning.shape, ...capacity.shape })
export const slots = z.strictObject({
  gm: binding.nullable(),
  writer: binding.nullable(),
  fast: binding.nullable(),
})
export const settingsInput = z.strictObject({
  expectedRevision: z.int().nonnegative(),
  mode,
  providers: z.array(providerInput),
  slots,
})
const savedSource = z.strictObject({ providerId: name })
const draftSource = z.strictObject({ connection })
const probeOptions = z.object({
  role: z.enum(['gm','writer','fast']).optional(),
  ...callTuning.shape,
  maxOutputTokens: capacity.shape.maxOutputTokens.nullable(),
})
export type ProbeOptions = z.infer<typeof probeOptions>
export const probe = z.union([
  savedSource.extend({ modelId: name, ...probeOptions.shape }),
  draftSource.extend({ modelId: name, ...probeOptions.shape }),
])
export const discovery = z.union([savedSource, draftSource])
export type ProviderInput = z.infer<typeof providerInput>
export type Connection = z.infer<typeof connection>
export type Slots = z.infer<typeof slots>
export type CallTuning = z.infer<typeof callTuning>
export type SettingsInput = z.infer<typeof settingsInput>
const publicProvider = providerInput
  .omit({ apiKey: true })
  .extend({ hasApiKey: z.boolean(), needsApiKey: z.boolean(), keySuffix: z.string().max(4) })
export const publicSettings = z.strictObject({
  defaultGmWindow: z.int().positive(),
  revision: z.int().nonnegative(),
  mode,
  slots,
  providers: z.array(publicProvider),
})
export type PublicSettings = z.infer<typeof publicSettings>
export const defaultEndpoints = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  google: 'https://generativelanguage.googleapis.com/v1beta',
  'openai-compatible': '',
}
export class SettingsError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 409 | 502 | 404 = 400,
  ) {
    super(message)
  }
}
export function baseFor(p: Pick<Connection, 'protocol' | 'baseUrl'>) {
  const value = p.baseUrl || defaultEndpoints[p.protocol]
  if (!value) throw new SettingsError('请填写兼容供应商的基础地址')
  const url = new URL(value)
  return url.href.replace(/\/+$/, '')
}
