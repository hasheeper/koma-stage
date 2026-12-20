import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { APICallError, wrapLanguageModel } from 'ai'
import { createOpenAI } from '@ai-sdk/openai'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { z, type EventKind, type Json } from '@koma/protocol'
import { streamedWriter } from './writer-stream'
import { checkProviderText, ModelFailure, providerFailure } from './model-failure'
import { estimateTokens, type QueryMode } from '@koma/protocol/state-vfs'
import { gmBudget } from './gm-budget'
import { callTuning, toolTransport } from './settings-contract'

const binding = z.object({
  ...callTuning.shape,
  toolTransport: toolTransport.optional(),
  provider: z.enum(['openai', 'openai-compatible', 'google', 'anthropic']),
  model: z.string().min(1),
  baseURL: z.url().optional(),
  providerId: z.string().optional(),
  apiKey: z.string().optional(),
  apiKeyEnv: z.string().min(1).optional(),
  apiKeyFile: z.string().min(1).optional(),
  baseURLFile: z.string().min(1).optional(),
  thinkingOff: z.boolean().optional(),
  temperature: z.number().optional(),
  maxOutputTokens: z.int().positive().optional(),
  contextWindow: z.int().positive().optional(),
  timeoutMs: z.int().positive().optional(),
})
export const bindings = z.object({
  gm: binding,
  writer: binding,
  profiles: z.record(z.string(), binding).optional(),
  repair: binding.optional(),
})
export type Bindings = z.infer<typeof bindings>
export type Binding = z.infer<typeof binding>
const defaults = {
  openai: 'OPENAI_API_KEY',
  'openai-compatible': 'OPENAI_API_KEY',
  google: 'GOOGLE_GENERATIVE_AI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
}
export function readBindings(path: string): Bindings {
  const config = bindings.parse(JSON.parse(readFileSync(path, 'utf8')))
  for (const b of [config.gm, config.writer, config.repair, ...Object.values(config.profiles ?? {})]) {
    if (!b) continue
    if (b.apiKeyFile) b.apiKeyFile = resolve(dirname(path), b.apiKeyFile)
    if (b.baseURLFile) {
      const url = new URL(readFileSync(resolve(dirname(path), b.baseURLFile), 'utf8').trim())
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search)
        throw Error('模型地址无效')
      if (b.provider === 'openai-compatible' && url.pathname === '/') url.pathname = '/v1'
      b.baseURL = url.href.replace(/\/$/, '')
    }
  }
  return config
}
export function credentialFor(b: Binding) {
  return b.apiKey ?? (b.apiKeyFile
    ? readFileSync(b.apiKeyFile, 'utf8').trim()
    : process.env[b.apiKeyEnv ?? defaults[b.provider]])
}
// Some Chat Completions gateways ignore stream:true and send a full JSON
// envelope. Adapt that same response for the SDK without replaying the POST.
async function compatibleFetch(input:RequestInfo | URL,init?:RequestInit) {
  const result=await fetch(input,{...init,redirect:'error'})
  if (!result.ok || typeof init?.body!=='string' || !JSON.parse(init.body).stream ||
      result.headers.get('content-type')?.includes('text/event-stream')) return result
  const raw=await result.text()
  if (!raw.trimStart().startsWith('{')) return new Response(raw,{headers:result.headers})
  const envelope=JSON.parse(raw)
  if (!Array.isArray(envelope.choices)) return new Response(raw,{headers:result.headers})
  const choices=envelope.choices.map((choice:{message:unknown;finish_reason:string},index:number)=>({
    index,delta:choice.message,finish_reason:choice.finish_reason,
  }))
  const body='data: '+JSON.stringify({...envelope,choices})+'\n\ndata: [DONE]\n\n'
  return new Response(body,{headers:{'content-type':'text/event-stream','x-koma-delivery':'complete'}})
}
export function modelFor(b: Binding) {
  const options = { apiKey: credentialFor(b), baseURL: b.baseURL,
    fetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, { ...init, redirect: 'error' }) }
  switch (b.provider) {
    case 'openai':
      return b.endpoint==='responses' ? createOpenAI(options).responses(b.model) : createOpenAI(options).chat(b.model)
    case 'anthropic':
      return createAnthropic(options)(b.model)
    case 'google':
      return createGoogleGenerativeAI(options)(b.model)
    case 'openai-compatible':
      if (!b.baseURL) throw Error('兼容供应商需要 baseURL')
      if (b.endpoint==='responses') return createOpenAI(options).responses(b.model)
      return createOpenAICompatible({ ...options, fetch:compatibleFetch, baseURL: b.baseURL, name: 'compatible' })(b.model)
  }
}
export type Emit = (kind: EventKind, data: Json) => number | void
export const wire = (value: unknown): Json => JSON.parse(JSON.stringify(value))
export function errorDetail(error: unknown) {
  const detail = error && typeof error === 'object'
    ? error as { name?: string; message?: unknown; issues?: {message?: string}[] } : undefined
  const readable = (value:unknown) => typeof value === 'string' && !/^(?:\[\s*\]|\{\s*\})$/.test(value.trim()) ? value.trim() : ''
  if (detail?.name === 'ZodError' && Array.isArray(detail.issues)) {
    const issues = detail.issues.map(issue=>readable(issue?.message)).filter(Boolean)
    return { name:detail.name, message:issues.slice(0,3).join('；') || '本轮交付未通过校验。' }
  }
  const message = readable(detail?.message ?? error) || '本轮执行失败，未收到可读的错误说明。'
  const stack = error instanceof Error ? readable(error.stack) : ''
  return { name:detail?.name || 'Error', message, ...(stack && stack !== message && {stack}) }
}
export type Model = Parameters<typeof wrapLanguageModel>[0]['model']
type Capacity = Pick<Binding,'contextWindow'|'maxOutputTokens'|'toolTransport'>
export type ModelAccess = ReturnType<typeof createRunner> & {gmCapacity?:Capacity; mock?:boolean}
type Role = 'gm' | 'writer' | 'repair'
export function reasoningOptions(b:Binding):Parameters<Model['doGenerate']>[0]['providerOptions'] {
  const effort=b.reasoningEffort ?? (b.thinkingOff ? 'none' : 'default')
  if (effort==='default') return
  if (b.provider==='google') return effort==='none' ? {google:{thinkingConfig:{thinkingBudget:0}}} : {google:{thinkingConfig:{thinkingLevel:effort}}}
  if (b.provider==='anthropic') return effort==='none' ? {anthropic:{thinking:{type:'disabled'}}} : {anthropic:{thinking:{type:'adaptive'},effort}}
  if (b.provider==='openai' || b.endpoint==='responses') return {openai:{reasoningEffort:effort,...(b.reasoningEffort && {forceReasoning:true})}}
  return {compatible:{reasoningEffort:effort}}
}
type ResolveModel = (b: Binding, role: Role, presetId: string) => Model
export function modelRunner(config: Bindings, resolveModel:ResolveModel = modelFor):ModelAccess {
  const {contextWindow,maxOutputTokens,toolTransport} = config.gm
  return Object.assign(createRunner(config,resolveModel),{gmCapacity:{contextWindow,maxOutputTokens,toolTransport}})
}

function createRunner(config: Bindings, resolveModel:ResolveModel) {
  const unsupported = new Set<string>()
  const toolsWithoutReasoning = new Set<string>()
  const nonStreaming = new Set<string>()
  return (
    role: Role,
    presetId: string,
    signal: AbortSignal,
    emit: Emit,
    budget: { left: number },
    toolCallId?: string,
    query?: {mode:QueryMode;prefill:string},
  ) => {
    const primary = role === 'gm' ? config.gm : (config.profiles?.[presetId] ?? config.writer)
    const b = role === 'repair' ? (config.repair ?? primary) : primary
    const key = JSON.stringify([b.provider, b.baseURL, b.model,b.endpoint ?? 'chat'])
    const model = resolveModel(b, role, presetId)
    const options = reasoningOptions(b)
    const transport = role === 'gm' ? b.toolTransport ?? 'native' : undefined
    const mark = { role, presetId, toolCallId, toolTransport: transport, provider: model.provider === 'stage-mock' ? 'mock' : b.provider, providerId: b.providerId, model: b.model, modelId: b.model, endpoint:b.endpoint }
    return {
      protocol: b.provider,
      ...(transport && { toolTransport: transport }),
      model: wrapLanguageModel({
        model,
        middleware: {
          specificationVersion: 'v3',
          async wrapGenerate({ params }) {
            const promptTokens = estimateTokens(JSON.stringify(params.prompt))
            const toolTokens = params.tools?.length ? estimateTokens(JSON.stringify(params.tools)) : 0
            const maxOutputTokens = params.maxOutputTokens
            const window = b.contextWindow
            const estimate = role === 'gm' ? gmBudget(b) : undefined
            const input = promptTokens + toolTokens
            const remaining = window !== undefined
              ? window - input - (maxOutputTokens ?? 0)
              : estimate && estimate.window - input - (maxOutputTokens ?? estimate.output)
            const contextEstimate = {promptTokens, toolTokens, remaining, maxOutputTokens}
            if (window !== undefined && input + (maxOutputTokens ?? 1) > window)
              throw new ModelFailure('capacity','本轮输入与输出超过已配置的上下文窗口 '+(input+(maxOutputTokens ?? 1)-window)+
                ' tokens（消息 '+promptTokens+'，工具 '+toolTokens+'）。请缩短本轮输入或调整模型容量后重试。')
            // Retry one transport step only. Executed tools are never replayed.
            let reply: Awaited<ReturnType<Model['doGenerate']>>
            let stepAttempts = 0
            const hasCompatibleTools = b.provider === 'openai-compatible' && b.endpoint!=='responses' && !options && params.tools?.some(tool=>tool.type==='function')
            let disableToolReasoning = hasCompatibleTools && toolsWithoutReasoning.has(key)
            for (;;) {
              signal.throwIfAborted()
              if (budget.left <= 0) throw Error('模型尝试预算已用完')
              budget.left--
              stepAttempts++
              const providerOptions = disableToolReasoning ? {compatible:{reasoningEffort:'none'}}
                : !b.reasoningEffort && unsupported.has(key) ? undefined : options
              const streaming=role==='writer' && query && !nonStreaming.has(key) && !model.provider.startsWith('mock') && model.provider!=='stage-mock'
              emit(
                'model_start',
                wire({ ...mark, streaming:!!streaming, contextEstimate, attempt: stepAttempts, messages: params.prompt, providerOptions,
                  toolChoice: params.toolChoice, stopSequences: params.stopSequences }),
              )
              try {
                const input={...params,providerOptions:providerOptions as typeof params.providerOptions}
                reply=streaming ? await streamedWriter(model,input,query.mode,query.prefill) : await model.doGenerate(input)
                signal.throwIfAborted()
                params.abortSignal?.throwIfAborted()
                // An upstream may echo its Authorization value in a successful text or tool call.
                // Reject the response before it can become game state, evidence or a repair prompt.
                if (b.apiKey) {
                  const fields = JSON.stringify([reply.content, reply.response?.id])
                  const marker = b.apiKey.length < 8 ? JSON.stringify(b.apiKey) : JSON.stringify(b.apiKey).slice(1, -1)
                  if (fields.includes(marker)) throw new ModelFailure('provider','供应商回包包含连接凭据，已停止本次调用')
                }
                const text=reply.content.flatMap(part=>part.type==='text' ? [part.text] : []).join('')
                checkProviderText(text)
                if (role==='gm' && !params.tools?.length && reply.finishReason.unified==='stop' && !text.trim() &&
                    !reply.content.some(part=>part.type==='tool-call')) throw new ModelFailure('generation')
                if (reply.finishReason.unified==='error' || reply.finishReason.unified==='content-filter')
                  throw new ModelFailure('generation')
                if (disableToolReasoning) toolsWithoutReasoning.add(key)
                emit(
                  'model_response',
                  wire({
                    ...mark,
                    content: reply.content,
                    usage: reply.usage,
                    finishReason: reply.finishReason,
                    responseId: reply.response?.id,
                  }),
                )
                break
              } catch (err) {
                const api = APICallError.isInstance(err) ? err : undefined
                const badOptions = !!api && [400,422].includes(api.statusCode ?? 0)
                const response = api ? [api.message, api.responseBody].join(' ') : ''
                const fullOnly=streaming && badOptions && /stream(?:ing)?.{0,60}(?:unsupported|not supported|false|disabled)|does not support streaming/i.test(response)
                if (fullOnly) nonStreaming.add(key)
                const needsToolCorrection = hasCompatibleTools && !providerOptions && badOptions &&
                  /function tools with reasoning_effort are not supported/i.test(response) &&
                  /set reasoning_effort to ['"]none['"]/i.test(response)
                const downgrade =
                  !!providerOptions &&
                  b.reasoningEffort===undefined && !disableToolReasoning && badOptions && /think|reasoning/i.test(response)
                const status=err instanceof ModelFailure ? err.status : api?.statusCode
                const kind=err instanceof ModelFailure ? err.kind
                  : status ? providerFailure(response,status).kind : 'network'
                // Never serialize provider headers, URLs with credentials, or request objects.
                let error = err
                const detail = errorDetail(err)
                const secret = credentialFor(b)
                if (secret && (detail.stack?.includes(secret) || detail.message.includes(secret))) {
                  const safe = new Error(detail.message.replaceAll(secret, '[redacted]'))
                  safe.stack = detail.stack?.replaceAll(secret, '[redacted]')
                  error = safe
                }
                emit(
                  'model_error',
                  wire({ ...mark, kind, error: errorDetail(error), downgrade, ...(needsToolCorrection && {retryReason:'tools_without_reasoning'}), status }),
                )
                if (downgrade) unsupported.add(key)
                if (
                  signal.aborted ||
                  kind==='rate_limit' ||
                  !budget.left ||
                  stepAttempts >= 3 ||
                  (!fullOnly && !needsToolCorrection && !downgrade && !api?.isRetryable)
                ) {
                  if (signal.aborted || error instanceof ModelFailure) throw error
                  const failure=new ModelFailure(kind,errorDetail(error).message,status)
                  if (error instanceof Error) failure.stack=error.stack
                  throw failure
                }
                if (needsToolCorrection) disableToolReasoning = true
              }
            }
            // The memo parser validates its own finish reason.
            // Reject other partial replies before the SDK executes tools or the Writer decodes them.
            const checksFinish = role === 'gm' && presetId === 'compaction'
            if (reply.finishReason.unified === 'length' && !checksFinish) {
              const source = role === 'gm' ? 'GM' : role === 'repair' ? '格式修复' : 'Writer'
              throw new ModelFailure('truncated',source + ' 响应达到输出上限，已截断。请检查模型最大输出或推理设置。')
            }
            return reply
          },
        },
      }),
      temperature: b.temperature,
      maxOutputTokens: b.maxOutputTokens,
      maxRetries: 0,
      abortSignal: AbortSignal.any([
        signal,
        AbortSignal.timeout(b.timeoutMs ?? (role === 'gm' ? 600000 : 300000)),
      ]),
    }
  }
}
