import { randomUUID } from 'node:crypto'
import { z } from '@koma/protocol'
import { modelRunner, type Model } from './models'

// A work supplies sample outputs. Mock and Live both use the SDK tool loop, codec and journal.
export const sampleOutputs = z.object({
  gm: z
    .record(z.string(), z.object({ tool: z.string(), input: z.record(z.string(), z.json()) }))
    .default({}),
  writer: z.record(z.string(), z.string()).default({}),
})
export type Samples = z.output<typeof sampleOutputs>
export function sampleModels(samples: Samples) {
  const binding = (model: string) => ({
    model,
    provider: 'openai-compatible' as const,
    providerId: 'stage-mock',
    apiKey: '',
  })
  return modelRunner(
    { gm: binding('Mock GM'), writer: binding('Mock Writer') },
    (b, role, preset): Model => ({
      specificationVersion: 'v3',
      provider: 'stage-mock',
      modelId: b.model,
      supportedUrls: {},
      async doGenerate() {
        const call = role === 'gm' ? samples.gm[preset] : undefined
        const text = role === 'gm' ? undefined : samples.writer[preset]
        if (!call && !text) throw Error('作品没有为本次调用提供 Mock 样例')
        const reason = call ? 'tool-calls' : 'stop'
        return {
          content: call
            ? [
                {
                  type: 'tool-call',
                  toolCallId: randomUUID(),
                  toolName: call.tool,
                  input: JSON.stringify(call.input),
                },
              ]
            : [{ type: 'text', text: text! }],
          finishReason: { unified: reason, raw: reason },
          warnings: [],
          usage: {
            inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 0, text: 0, reasoning: 0 },
          },
        }
      },
      async doStream() {
        throw Error('此 Mock 仅提供整轮生成')
      },
    }),
  )
}
