import { MockLanguageModelV3 } from 'ai/test'
import { mockHandoff } from './mock-models'
import { modelRunner, type Binding } from './models'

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

export function mockModels(gm: Generate, writer: Generate, toolTransport: Binding['toolTransport'] = 'native',
  contextWindow?: number) {
  const binding = (model: string) => ({ model, provider: 'openai-compatible' as const })
  return modelRunner(
    { gm: { ...binding('gm'), toolTransport, contextWindow }, writer: binding('writer') },
    (b,role,preset) => new MockLanguageModelV3({
      modelId:b.model,
      doGenerate:role==='gm' && preset==='compaction'
        ? async args=>response([{type:'text',text:mockHandoff(args.prompt)}])
        : role==='gm' ? gm : writer,
    }),
  )
}

// A task is the last user message, with unchanged context inherited from the anchor and earlier turns.
export function currentTask(args:Parameters<Generate>[0]) {
  const messages=args.prompt.filter(m=>m.role==='user').map(m=>{
    const part=m.content[0]
    if (part.type!=='text') throw Error('Missing task text')
    return JSON.parse(part.text)
  })
  const context=Object.assign({},...messages.map(m=>m.context))
  return {...messages.at(-1),context}
}
