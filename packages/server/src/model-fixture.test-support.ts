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
  const context:Record<string,any>={}
  const lore=new Map<string,unknown>()
  const id=(item:{bookId:string;entryId:string})=>JSON.stringify([item.bookId,item.entryId])
  function merge(target:Record<string,any>,changes:Record<string,any>) {
    for (const [key,value] of Object.entries(changes)) {
      if (value && typeof value==='object' && !Array.isArray(value)) merge(target[key] ??= {},value)
      else target[key]=value
    }
  }
  for (const task of messages) {
    merge(context,task.context ?? {})
    for (const path of task.contextRemoved ?? []) {
      const parent=path.slice(0,-1).reduce((node:any,key:string)=>node[key],context)
      delete parent[path.at(-1)]
    }
    for (const entry of task.loreCandidates ?? []) lore.set(id(entry),entry)
    for (const entry of task.directoryRemoved?.loreCandidates ?? []) lore.delete(id(entry))
  }
  return {...messages.at(-1),context,loreCandidates:[...lore.values()]}
}
