import { generateText, type ModelMessage } from 'ai'
import { z, type Json } from '@koma/protocol'
import { wire, type Emit } from './models'

export type ToolSpec = { description: string; schema: z.ZodObject }
type ToolCatalog = ReadonlyMap<string, ToolSpec>
type Settings = Pick<Parameters<typeof generateText>[0],
  'model' | 'temperature' | 'maxOutputTokens' | 'maxRetries' | 'providerOptions' | 'abortSignal'>

const closingTag = '</tool_call>'
export class TextToolError extends Error {}

function protocol(tools: ToolCatalog) {
  const definitions = Array.from(tools, ([name, spec]) => {
    const { $schema, ...parameters } = z.toJSONSchema(spec.schema, { io: 'input' })
    return { name, description: spec.description, parameters }
  })
  return [
    '每次调用只输出一个 <tool_call name="工具名">{"参数名":"参数值"}</tool_call>，参数为 JSON 对象。',
    '宿主用 <tool_result> 返回结果。收到 error="true" 时仅修正该次调用。可调用工具如下。',
    JSON.stringify(definitions),
  ].join('\n')
}

// Stop scanning reasoning at the first real call. Tag-like text inside its JSON is data.
function firstCall(text: string) {
  let depth = 0
  let start = 0
  let visible = ''
  for (const tag of text.matchAll(/<(\/?think(?:ing)?|tool_call)\b[^>]*>/gi)) {
    const kind = tag[1].toLowerCase()
    if (kind === 'tool_call') {
      if (depth) continue
      visible += text.slice(start, tag.index)
      const body = text.slice(tag.index + tag[0].length)
      // A literal closing tag inside a JSON string belongs to that argument.
      for (const token of body.matchAll(/"(?:\\.|[^"\\])*"|<\/tool_call\s*>/gi)) {
        if (token[0].startsWith('<'))
          return { visible, tag: tag[0], body: body.slice(0, token.index), closed: true }
      }
      return { visible, tag: tag[0], body, closed: false }
    }
    if (!depth) visible += text.slice(start, tag.index)
    depth = kind.startsWith('/') ? Math.max(0, depth - 1) : depth + 1
    start = tag.index + tag[0].length
  }
  return { visible: visible + (depth ? '' : text.slice(start)), tag: '', body: '', closed: false }
}

function readArguments(raw: string): unknown {
  const fenced = raw.trim().match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  // Preserve commas inside strings and invalid leading commas in empty objects/arrays.
  const json = (fenced?.[1] ?? raw).replace(/"(?:\\.|[^"\\])*"|[{\[]\s*,|,(?=\s*[}\]])/g,
    token => token === ',' ? '' : token)
  try {
    return JSON.parse(json)
  } catch {
    throw Error('工具参数 JSON 不完整或格式错误，请重新提交完整对象。')
  }
}

type TextTask = {
  settings: Settings
  instructions: string
  prompt: string
  tools: ToolCatalog
  declarations?: ToolCatalog
  history?: ModelMessage[]
  maxSteps: number
  stopAfter?: string
  execute: (name: string, input: Record<string, unknown>, assistantText: string) => Promise<Json>
  emit?: Emit
}

export async function runTextTools(task: TextTask) {
  const { settings, tools, stopAfter, maxSteps } = task
  const system = [task.instructions, protocol(task.declarations ?? tools)].filter(Boolean).join('\n\n')
  const messages: ModelMessage[] = [...(task.history ?? [])]
  let next = task.prompt
  let repaired = false
  for (let step = 0; step < maxSteps; step++) {
    const required = step === maxSteps - 1 ? stopAfter : undefined
    if (required) next += '\n这是最后一步，请立即调用 ' + required + ' 提交结果。'
    messages.push({ role: 'user', content: next })
    const reply = await generateText({ ...settings, system, messages, stopSequences: [closingTag] })
    settings.abortSignal?.throwIfAborted()
    const { visible, tag, body, closed } = firstCall(reply.text)
    if (!tag && !stopAfter) return { text: visible, finishReason: reply.finishReason }

    const name = tag.match(/^<tool_call\s+name\s*=\s*(["'])([^"'<>\s]+)\1\s*>$/i)?.[2]
    const spec = name && tools.get(name)
    const prefix = visible + tag + body
    let input: Record<string, unknown>
    try {
      if (!name || !spec) throw Error('请使用本次任务声明的工具名和完整的 tool_call 标签。')
      if (required && name !== required) throw Error('最后一步必须调用 ' + required + '。')
      if (!closed && reply.finishReason !== 'stop') throw Error('工具调用被截断，请重新提交完整参数。')
      const parsed = spec.schema.safeParse(readArguments(body))
      if (!parsed.success) {
        throw Error(parsed.error.issues.slice(0, 3)
          .map(issue => [issue.path.join('.'), issue.message].filter(Boolean).join(' ')).join('；'))
      }
      input = parsed.data
    } catch (error) {
      const message = error instanceof Error ? error.message : '工具参数无效'
      task.emit?.('format_error', wire({ role: 'gm', toolTransport: 'text_compat', name, error: { message } }))
      if (repaired || step + 1 === maxSteps) throw new TextToolError('GM 工具调用失败。' + message)
      repaired = true
      const target = name || stopAfter || ''
      const feedback = '<tool_result name="' + target + '" error="true">' + message + '</tool_result>'
      if (prefix.trim()) {
        messages.push({ role: 'assistant', content: prefix + (closed ? closingTag : '') })
        next = feedback
      } else {
        // An empty response has no assistant turn. Keep consecutive user content together.
        messages.pop()
        next += '\n' + feedback
      }
      continue
    }

    // Execution failures belong to the normal recovery gate. Never retry a side effect here.
    const assistant = prefix + closingTag
    const value = await task.execute(name, input, assistant)
    if (name === stopAfter) return { text: '', finishReason: 'tool-calls' as const }
    messages.push({ role: 'assistant', content: assistant })
    next = '<tool_result name="' + name + '">' + JSON.stringify(value) + '</tool_result>'
  }
  return { text: '', finishReason: 'tool-calls' as const }
}
