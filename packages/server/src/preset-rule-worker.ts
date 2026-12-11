import {parentPort} from 'node:worker_threads'
import type {PresetRule} from '@koma/protocol'
const port=parentPort!
port.once('message',({texts,rules}:{texts:string[];rules:PresetRule[]})=>{
  try {
    const compiled=rules.map(rule=>({regex:new RegExp(rule.pattern,rule.flags),replacement:rule.replacement}))
    port.postMessage({texts:texts.map(text=>compiled.reduce((value,r)=>value.replace(r.regex,r.replacement),text))})
  } catch(error) { port.postMessage({error:error instanceof Error ? error.message : String(error)}) }
})
port.postMessage('ready')
