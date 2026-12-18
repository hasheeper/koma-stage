import { randomUUID } from 'node:crypto'
import { z } from '@koma/protocol'
import { modelRunner, type Model } from './models'

// The offline runner is extractive. Exercise the same archive and citation contract
// without inventing character decisions or pretending to evaluate narrative quality.
export function mockHandoff(prompt:Parameters<Model['doGenerate']>[0]['prompt']) {
  const last=prompt.at(-1)
  const part=last?.role==='user' ? last.content[0] : undefined
  if (part?.type!=='text') throw Error('Mock 压缩缺少交接材料')
  const data=JSON.parse(part.text.slice(part.text.lastIndexOf('\n')+1))
  const records=z.array(z.tuple([z.string(),z.object({
    summary:z.string().optional(),action:z.string().optional(),
  })])).parse(data.本段新增记录索引 ?? data.本段新增记录)
  const episodes=records.filter(([,entry])=>entry.summary)
  const lines=(episodes.length ? episodes : records.filter(([,entry])=>entry.action)).slice(-6)
    .map(([ref,entry])=>'- '+ref+' '+(entry.summary ?? entry.action))
  return ['<memo>','【阶段全局与态势】','Mock · 归档记录摘录',
    '【关键脉络与演变】',lines.join('\n') || '无',
    '【已确立的认知与已收束事项】','无','【待承接事项】','无',
    '【归档落点】','无','</memo>'].join('\n')
}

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
  const runner = modelRunner(
    { gm: binding('Mock GM'), writer: binding('Mock Writer') },
    (b, role, preset): Model => ({
      specificationVersion: 'v3',
      provider: 'stage-mock',
      modelId: b.model,
      supportedUrls: {},
      async doGenerate({prompt}) {
        const compact = role === 'gm' && preset === 'compaction'
        const call = role === 'gm' && !compact ? samples.gm[preset] : undefined
        const text = compact ? mockHandoff(prompt) : role === 'gm' ? undefined : samples.writer[preset]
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
  runner.mock = true
  return runner
}
