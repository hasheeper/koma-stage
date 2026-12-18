import {randomUUID} from 'node:crypto'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {expect,it} from 'vitest'
import type {Json,LensEntry,ZoneState} from '../packages/protocol/src'
import {loadApp} from '../packages/server/src/app-package'
import {database} from '../packages/server/src/database'
import {Ledger} from '../packages/server/src/ledger'
import {mockModels,response} from '../packages/server/src/model-fixture.test-support'

const root=resolve(process.env.LUTIE_ROOT ?? '../project-lutie','dist-koma/lutie.koma-app')
const runtime=(name:string)=>import(pathToFileURL(resolve(root,'prototype/js/runtime/game/'+name+'.js')).href)

it.each(['native','text_compat'] as const)('keeps the four Lens modes local to the committed zone via %s',async transport=>{
  const {extension,info,samples}=await loadApp(root)
  const engine=await runtime('engine-v3')
  const graph=await runtime('concept-graph')
  const game=engine.startNewRun()
  const marker='远景印章'
  game.run.web=graph.addSatellite(game.run.web,'name',{name:marker,points:{p:10,k:0,m:0}},'event')
  const id='/graph/nodes/name'
  let mode:LensEntry['mode']='select'
  let writer='', gmCalls=0, fail=false
  const models=mockModels(async args=>{
    const first=++gmCalls%2===1
    const toolName=first?'curate_scene_context':'run_writer'
    const input=first ? {entries:[{target:'path',id,mode,...(mode==='emphasize' && {hint:'前景记号'})}]} :
      samples.gm[gmCalls===2?'openScene':'respondScene'].input
    if (first) expect(JSON.stringify(args.prompt)).toContain(id)
    if (transport==='text_compat') {
      expect(args.tools).toBeUndefined()
      return response([{type:'text',text:'<tool_call name="'+toolName+'">'+JSON.stringify(input)+'</tool_call>'}])
    }
    return response([{type:'tool-call',toolName,toolCallId:randomUUID(),input:JSON.stringify(input)}])
  },async args=>{
    expect(args.tools).toBeUndefined()
    writer=JSON.stringify(args.prompt)
    if (fail) throw Error('injected writer failure')
    return response([{type:'text',text:samples.writer.continue}])
  },transport)
  const db=database(':memory:')
  const ledger=new Ledger(db,extension,info.release,models)
  const view=()=>ledger.view('local')
  const lens=()=> (ledger.readCheckpoint(view().checkpointId) as {zone:ZoneState}).zone.lens
  const send=(action:string,payload:Json={})=>{
    const mount=view()
    return ledger.execute({...mount,action,payload,clientRequestId:randomUUID(),expectedCheckpointId:mount.checkpointId})
  }
  const free=()=>send('respondScene',{pick:{kind:'custom',text:'再看一看'}})
  try {
    ledger.mount('local','start',{game,prologueSeen:true})
    await send('enterScene',{room:'dining'})
    await send('openScene')
    expect(writer).toContain(marker)
    expect(writer).not.toContain(id)
    expect(lens()).toEqual([{target:'path',id,mode:'select'}])
    const branch=view().branchId
    const opened=view().checkpointId
    mode='emphasize'
    await free()
    expect(writer).toContain('前景记号')
    ledger.mount('local','remount')
    await send('respondScene',{pick:0})
    expect(gmCalls).toBe(4)
    expect(writer).toContain('前景记号')
    mode='de_emphasize'
    await free()
    expect(writer).not.toContain('前景记号')
    expect(writer).not.toContain(marker)
    expect(writer).toContain('名字')
    const previous=view().checkpointId
    mode='suppress'
    fail=true
    await expect(free()).rejects.toBeDefined()
    expect(view().checkpointId).toBe(previous)
    expect(lens()?.[0].mode).toBe('de_emphasize')
    fail=false
    await free()
    expect(lens()?.[0].mode).toBe('suppress')
    expect(writer).not.toContain(marker)
    await send('fork',{sourceCheckpointId:opened})
    expect(lens()?.[0].mode).toBe('select')
    await send('respondScene',{pick:0})
    expect(writer).toContain(marker)
    await send('switch',{branchId:branch})
    expect(lens()?.[0].mode).toBe('suppress')
    expect(ledger.blame('local',id)).toEqual([])
  } finally {db.close()}
},20000)

it('refuses suppress on the carried instance and keeps the two viewpoints in the actual Writer request',async()=>{
  const {extension,info,samples}=await loadApp(root)
  const engine=await runtime('engine-v3')
  const game=engine.soloOuting(engine.startNewRun(),'street')
  const pudding=game.run.items[0]
  const other={id:'dining-spoon',templateId:'silver-spoon',name:'甜食铺的小银勺',kind:'touch',room:'dining',tags:['spoon'],at:[0,0,0]}
  const path='/items/'+encodeURIComponent(pudding.id)
  const suppress=(id:string)=>({target:'path',id,mode:'suppress'})
  const initial=extension.apply({game,prologueSeen:true},'enterScene',{room:'dining',itemId:pudding.id},'arrival').state as {game:typeof game,zone:ZoneState}
  initial.game.run.items=[pudding,other]
  initial.zone.lens=[suppress(path) as LensEntry] // A save from before presented items became mandatory.
  const db=database(':memory:')
  let step=0,writer=''
  const models=mockModels(async()=>{
    const id=[path,'/items/'+other.id][step++]
    const toolName=id ? 'curate_scene_context' : 'run_writer'
    const input=id ? {entries:[suppress(id)]} : samples.gm.openScene.input
    return response([{type:'tool-call',toolName,toolCallId:randomUUID(),input:JSON.stringify(input)}])
  },async args=>{
    writer=JSON.stringify(args.prompt)
    return response([{type:'text',text:samples.writer.opening}])
  })
  try {
    const ledger=new Ledger(db,extension,info.release,models)
    const start=ledger.mount('local','carried',initial)
    const {receipt}=await ledger.execute({...start,action:'openScene',payload:{},expectedCheckpointId:start.checkpointId,clientRequestId:'question'})
    const results=ledger.journal.events(receipt.executionId).filter(e=>e.kind==='tool_result')
    expect(results[0].data).toMatchObject({value:{accepted:false,unavailable:path}})
    expect(results[1].data).toMatchObject({value:{accepted:true}})
    expect(writer).toMatch(/亲手带进房递到露缇面前的是「法叶街的焦糖布丁」[\s\S]*露缇此刻尚未认识/)
    expect(writer).toContain('浅杯里琥珀色的一层')
    expect(writer).not.toMatch(/caramel-cup|silver-spoon|小银勺/)
  } finally {db.close()}
})
