import { MockLanguageModelV3 } from 'ai/test'
import { modelRunner } from './models'

type Generate = MockLanguageModelV3['doGenerate']
type Reply = Awaited<ReturnType<Generate>>
export function response(content: Reply['content']): Reply {
  const finish = content.some((c) => c.type === 'tool-call') ? 'tool-calls' : 'stop'
  return {
    content,
    finishReason: { unified: finish, raw: finish },
    warnings: [],
    usage: {
      inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 1, reasoning: 0, text: 1 },
    },
  }
}
export function mockModels(gm: Generate, writer: Generate) {
  const binding = (model: string) => ({ model, provider: 'openai-compatible' as const })
  return modelRunner(
    { gm: binding('gm'), writer: binding('writer') },
    (b) => new MockLanguageModelV3({ modelId: b.model, doGenerate: b.model === 'gm' ? gm : writer }),
  )
}
