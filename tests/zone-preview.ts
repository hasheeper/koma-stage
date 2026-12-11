import {resolve} from 'node:path'
import { zoneFixture } from './zone-fixture'
import { serveStage } from '../packages/server/src/site'
const {ledger,info,inspector,root,surfaceRoot,issue}=await zoneFixture({loreRoot:resolve(process.env.LUTIE_ROOT ?? '../project-lutie','lorebooks'),dataDir:resolve(process.env.STAGE_DATA ?? '.stage')})
if(process.argv.includes('--settled')) {
  await issue('respondDining',{pick:0})
  const close=await issue('respondDining',{pick:{kind:'close'}})
  await issue('completeScene',{decisionId:close.receipt.clientRequestId})
  const deadline=Date.now()+10000
  while(!ledger.history('local').some(f=>f.presentation.recap)) {
    if(Date.now()>deadline || ledger.pendingError('local')) throw Error('餐厨结算未完成')
    await new Promise(r=>setTimeout(r,30))
  }
  await issue('openDiningWeb')
}
const port=Number(process.env.STAGE_PREVIEW_PORT ?? 4337)
await serveStage(ledger,info,{root,surfaceRoot,port,surfacePort:port+1,inspector:true,vocabulary:inspector,presentationRoot:surfaceRoot,
  modelLabels:['Mock GM','Mock Writer'],resumeSurface:true})
console.log('餐厨工作台 http://127.0.0.1:'+port+'/?view=runtime')
