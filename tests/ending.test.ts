import {randomUUID} from 'node:crypto'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {expect,it} from 'vitest'
import {executionEvent,type Json} from '../packages/protocol/src'
import {loadApp} from '../packages/server/src/app-package'
import {database} from '../packages/server/src/database'
import {Ledger} from '../packages/server/src/ledger'
import {currentTask,mockModels,response} from '../packages/server/src/model-fixture.test-support'
import {makeTurns} from '../packages/workbench/src/stream'
import {groupZones} from '../packages/workbench/src/zones'

const source=resolve(process.env.LUTIE_ROOT ?? '../project-lutie')
const submit='commit_scene_settlement'
const note={gmNote:'尾声归档批注'}

it.each([false,true])('isolates the finale tool schema from a concurrent room and joins one archive, confirm first: %s',async first=>{
  const {extension,info,inspector,samples}=await loadApp(join(source,'dist-koma/lutie.koma-app'))
  const {playSample}=await import(pathToFileURL(join(source,'prototype/js/v3-play-samples.js')).href)
  const game=playSample('finale').initial
  let release!:()=>void
  const gate=new Promise<void>(resolve=>{release=resolve})
  const schemas=new Map<string,unknown>()
  const models=mockModels(async args=>{
    const {event,context,taskSchemas}=currentTask(args)
    const sample=samples.gm[event.action]
    const ending=!!context.场景.意向
    if(event.action===submit) {
      const tool=args.tools?.find(t=>t.type==='function' && t.name===submit)
      if(tool?.type!=='function') throw Error('GM settlement tool missing')
      schemas.set(ending?'ending':'room',taskSchemas[submit])
      schemas.set(ending?'endingStatic':'roomStatic',tool.inputSchema)
      if(ending) await gate
    }
    const input=ending && event.action===submit ? note : sample.input
    return response([{type:'tool-call',toolName:sample.tool,toolCallId:randomUUID(),input:JSON.stringify(input)}])
  },async args=>{
    const mode=JSON.stringify(args.prompt).includes('本轮指定 close')?'close':'opening'
    return response([{type:'text',text:samples.writer[mode]}])
  })
  const db=database(':memory:')
  const ledger=new Ledger(db,extension,info.release,models)
  const view=()=>ledger.view('finale')
  const command=(session:string,action:string,payload:Json={})=>{
    const s=ledger.view(session)
    return {...s,action,payload,clientRequestId:randomUUID(),expectedCheckpointId:s.checkpointId}
  }
  const read=()=> (ledger.readCheckpoint(view().checkpointId) as {game:typeof game}).game
  const settlement=()=>ledger.history('finale').find(f=>f.action===submit)
  try {
    ledger.mount('finale','start',{game,prologueSeen:true})
    ledger.mount('room','second')
    const reservation=command('finale','reserveEnding',{intent:'keep',nodeIds:['home']})
    const {receipt}=await ledger.execute(reservation)
    expect((await ledger.execute(reservation)).receipt.replayed).toBe(true)
    const pending=read().run.pendingEnding
    ledger.mount('finale','restore')
    expect(view().activeZone).toMatchObject({zoneId:receipt.floorId,zoneTurn:0})
    await ledger.execute(command('finale','openEnding'))
    const close=await ledger.execute(command('finale','respondScene',{pick:{kind:'close'}}))
    const confirm=()=>command('finale','completeScene',{decisionId:close.receipt.clientRequestId})
    await expect.poll(()=>schemas.get('ending')).toMatchObject({required:['gmNote'],additionalProperties:false})
    expect(Object.keys((schemas.get('ending') as {properties:object}).properties)).toEqual(['gmNote','runChronicle'])
    await ledger.execute(command('room','enterScene',{room:'dining'}))
    await ledger.execute(command('room','openScene'))
    const other=await ledger.execute(command('room','respondScene',{pick:{kind:'close'}}))
    await ledger.execute(command('room','completeScene',{decisionId:other.receipt.clientRequestId}))
    await expect.poll(()=>ledger.history('room').find(row=>row.action===submit)?.presentation.recap?.episodes).toHaveLength(1)
    expect(schemas.get('roomStatic')).toEqual(schemas.get('endingStatic'))
    expect(schemas.get('room')).toMatchObject({required:expect.arrayContaining(['title','episodes'])})
    if(first) {
      expect((await ledger.execute(confirm())).receipt.floorId).toBeNull()
      expect(read().run.turn.journalRequested).toBe(true)
      expect(settlement()).toBeUndefined()
      ledger.mount('finale','waiting')
    }
    release()
    await expect.poll(settlement).toBeDefined()
    if(!first) {
      expect(settlement()!.presentation.recap).toBeUndefined()
      ledger.mount('finale','reviewed')
      expect(read().run.turn.settlement).toEqual(note)
      const done=await ledger.execute(confirm())
      expect(done.receipt.floorId).toBeNull()
      expect(done.receipt.result).toEqual({settlementFloorId:settlement()!.id})
    }
    expect(ledger.pendingError('finale')).toBeUndefined()
    const {run,profile}=read()
    expect(run.ending).toMatchObject({completedAt:pending.createdAt,...note})
    expect({...run,ending:null}).toEqual(game.run)
    expect(profile.canonArchive.PRIVATE_GARDEN).toEqual([run.ending])
    expect(profile.cabinet).toHaveLength(1)
    expect(settlement()!.presentation).toMatchObject({
      recap:{title:run.ending.stage.title,overview:note.gmNote,episodes:[]},
      recapSource:{tool:submit,arguments:note},
    })
    const events=new Map(ledger.executions('finale',view().branchId).map(r=>[r.id,executionEvent.array().parse(r.events)]))
    const {main,zones}=groupZones(makeTurns(ledger.history('finale'),events,view(),inspector),view().activeZone)
    expect(main).toHaveLength(1)
    expect([...zones.keys()]).toEqual([receipt.floorId])
    const zone=zones.get(receipt.floorId!)!
    expect(zone.episodes).toHaveLength(0)
    expect(db.prepare('SELECT count(*) AS n FROM gm_joins WHERE checkpointId=?').get(view().checkpointId)?.n).toBe(1)
    expect(zone.settlement?.floor?.id).toBe(settlement()!.id)
    expect(view().activeZone).toBeNull()
    expect(ledger.history('finale').filter(row=>row.action===submit)).toHaveLength(1)
  } finally {release();db.close()}
})
