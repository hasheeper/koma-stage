import {estimateTokens} from '@koma/protocol/state-vfs'
import {zodSchema} from 'ai'
import {z} from '@koma/protocol'
import type {ToolSpec} from './text-tools'
import type {ModelAccess} from './models'

export const defaultGmWindow = 250_000
const defaultOutputReserve = 8192

export function gmBudget(capacity?: ModelAccess['gmCapacity']) {
  const window = capacity?.contextWindow ?? defaultGmWindow
  const configured = capacity?.contextWindow !== undefined
  // The fallback is a scheduling estimate. A larger output setting may belong to a larger, unknown window.
  const maximum = capacity?.maxOutputTokens
  const output = maximum && maximum < window
    ? maximum
    : Math.min(defaultOutputReserve, Math.max(1, Math.floor(window / 4)))
  const limit = window - output
  return {
    window, output, limit, configured,
    sceneThreshold: Math.ceil(limit * 0.90),
    emergencyThreshold: Math.ceil(limit * 0.95),
  }
}

export function textProtocol(tools: ReadonlyMap<string,ToolSpec>) {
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

export function toolTokens(catalog:ReadonlyMap<string,ToolSpec>, text:boolean) {
  if (text) return estimateTokens(textProtocol(catalog))
  const tools=Array.from(catalog,([name,spec])=>({
    type:'function',name,description:spec.description,inputSchema:zodSchema(spec.schema).jsonSchema,
  }))
  return estimateTokens(JSON.stringify(tools))
}
