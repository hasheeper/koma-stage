import {writerQuestion,type QueryMode} from '@koma/protocol/state-vfs'
import type {Model} from './models'
import {providerFailure} from './model-failure'

type Result=Awaited<ReturnType<Model['doGenerate']>>
export async function streamedWriter(model:Model,params:Parameters<Model['doGenerate']>[0],mode:QueryMode,prefill:string):Promise<Result> {
  const stop=new AbortController()
  const signal=params.abortSignal ? AbortSignal.any([params.abortSignal,stop.signal]) : stop.signal
  const {stream}=await model.doStream({...params,abortSignal:signal})
  const reader=stream.getReader()
  let text=''
  let finish:Pick<Result,'finishReason'|'usage'>|undefined
  let response:Result['response']
  try {
    for (;;) {
      const {value:part,done}=await reader.read()
      signal.throwIfAborted()
      if (done) break
      if (part.type==='error') {
        if (part.error instanceof Error) throw part.error
        const data=part.error as {error?:unknown}|null
        throw providerFailure(data?.error ?? data)
      }
      if (part.type==='response-metadata') response={id:part.id,modelId:part.modelId,timestamp:part.timestamp}
      if (part.type==='finish') finish={finishReason:part.finishReason,usage:part.usage}
      if (part.type!=='text-delta') continue
      text+=part.delta
      if (!text.trimEnd().endsWith('</ask_gm>')) continue
      const full=prefill && !text.trimStart().startsWith(prefill.trim()) ? prefill+text : text
      if (!writerQuestion(full,mode,true)) continue
      // No finish packet is expected. Unknown usage must not be reported as zero.
      finish={finishReason:{unified:'stop',raw:'ask_gm'},usage:{
        inputTokens:{total:undefined,noCache:undefined,cacheRead:undefined,cacheWrite:undefined},
        outputTokens:{total:undefined,text:undefined,reasoning:undefined},
      }}
      stop.abort()
      void reader.cancel().catch(()=>{})
      break
    }
  } finally {
    reader.releaseLock()
  }
  if (!finish) throw Error('Writer 输出流中断，请重试本轮')
  return {...finish,response,content:[{type:'text',text}],warnings:[]}
}
