import {Worker} from 'node:worker_threads'
import type {PresetRule} from '@koma/protocol'

/** Run authored native regular expressions outside the ledger/event loop. */
export async function applyPresetRules(texts:string[], rules:PresetRule[]|undefined, stage:PresetRule['stage'], signal:AbortSignal) {
  signal.throwIfAborted()
  const selected=rules?.filter(r=>r.stage===stage)
  if(!selected?.length || !texts.length) return texts
  const extension=import.meta.url.endsWith('.ts') ? '.ts' : '.js'
  const worker=new Worker(new URL('./preset-rule-worker'+extension,import.meta.url))
  try {
    return await new Promise<string[]>((resolve,reject)=>{
      const abort=()=>reject(signal.reason)
      let timer=setTimeout(()=>reject(Error('预设正则线程启动超时')),5000)
      signal.addEventListener('abort',abort,{once:true})
      worker.on('message',(reply:'ready'|{texts:string[]}|{error:string})=>{
        if(reply==='ready'){
          clearTimeout(timer)
          timer=setTimeout(()=>reject(Error('预设正则执行超时 · '+stage)),250)
          worker.postMessage({texts,rules:selected})
        } else if('error' in reply) reject(Error(stage+' · '+reply.error))
        else resolve(reply.texts)
      })
      worker.once('error',reject)
      worker.once('exit',code=>{
        clearTimeout(timer)
        signal.removeEventListener('abort',abort)
        reject(Error('预设正则线程已退出 · '+code))
      })
    })
  } finally { await worker.terminate() }
}
