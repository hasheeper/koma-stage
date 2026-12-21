import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {expect,it} from 'vitest'
import type {Json} from '../packages/protocol/src'
import {loadApp} from '../packages/server/src/app-package'
import {database} from '../packages/server/src/database'
import {Ledger} from '../packages/server/src/ledger'
import {sampleModels} from '../packages/server/src/mock-models'
import {modelRunner} from '../packages/server/src/models'

const source=resolve(process.env.LUTIE_ROOT ?? '../project-lutie')
const root=join(source,'dist-koma/lutie.koma-app')
const runtime=(file:string)=>import(pathToFileURL(join(root,'prototype/js/runtime/game/'+file+'.js')).href)
function command(ledger:Ledger<unknown>,action:string,payload:Json={}) {
  const s=ledger.view('local')
  return {...s,action,payload,expectedCheckpointId:s.checkpointId,clientRequestId:randomUUID()}
}

it('settles ten tides exactly once from slice 32 to summary, including both late office visits',async()=>{
  const {extension,info,samples}=await loadApp(root)
  const E=await runtime('engine-v3')
  const {decayBudget,startTides}=await runtime('decay-v3')
  const {ROOMS,ROOM_NAMES}=await runtime('state')
  let game=E.startNewRun()
  while(game.run.slice<32) {
    const scene=E.playScene(E.commitAction(game,{kind:'room',room:'pool'}))
    game=E.advanceSlice(E.enterWebStep(E.settleSlice(E.applyChoice(scene,0),[])))
  }
  const db=database(':memory:')
  const ledger=new Ledger(db,extension,info.release,sampleModels(samples))
  const current=()=>ledger.view('local')
  const read=()=> (ledger.readCheckpoint(current().checkpointId) as {game:typeof game}).game
  const issue=(action:string,payload?:Json)=>ledger.execute(command(ledger,action,payload))
  const budgets:number[]=[], broken:string[]=[], lost:string[]=[]
  try {
    ledger.mount('local','start',{game,prologueSeen:true})
    for(let slice=32;slice<=42;slice++) {
      const before=read()
      expect(before.run.slice).toBe(slice)
      const allowed=Object.keys(ROOMS).filter(room=>E.commitAction(before,{kind:'room',room})!==before)
      expect(allowed).toHaveLength([7,7,4,3,2,2,2,2,2,2,2][slice-32])
      expect(before.run.vitals.hydCap).toBe(Math.max(25,100-(slice-32)*15))
      const room=slice===34 || slice===35?'office':'pool'
      if(slice>=33) await expect(issue('departOuting',{dest:'shoal',mode:'carry'})).rejects.toMatchObject({code:'INVALID_ACTION'})
      await issue('enterScene',{room})
      // Still air multiplies the cost by 1.5, and slice 34 has a further 1.3 seasonal multiplier.
      if(room==='office') expect([before.run.vitals.hyd,read().run.vitals.hyd]).toEqual(slice===34?[70,47]:[47,29])
      await issue('openScene')
      if(slice>=33) {
        expect(read().run.turn.script.id).toBe(room+'-'+slice)
        const location=room==='pool'?{kind:'window'}:{kind:'room',room}
        expect(current().view).toMatchObject({hud:{scene:{target:room,where:ROOM_NAMES[room],location}}})
        if(slice===33) expect(before.run.tides).toEqual(startTides(before.run.web))
        budgets.push(decayBudget(slice,before.run.tides))
      }
      if(slice===42) await expect(issue('respondScene',{pick:{kind:'lookback'}})).rejects.toBeDefined()
      const close=await issue('respondScene',{pick:{kind:'close'}})
      const confirm=command(ledger,'completeScene',{decisionId:close.receipt.clientRequestId})
      await ledger.execute(confirm)
      await expect.poll(()=>read().run.phase,{interval:10}).toBe('settle')
      const settled=read().run
      expect(settled.snapshots.length).toBe(before.run.snapshots.length+1)
      if(slice>=33) {
        expect(settled.lastDecay).toEqual(E.previewNextDecay(before))
        expect(settled.lastDecay.extinguishedNodeIds.length).toBeLessThanOrEqual(3)
        expect(current().view).toMatchObject({chamber:{lastDecay:settled.lastDecay},hud:{lastDecay:settled.lastDecay}})
        broken.push(...settled.lastDecay.brokenEdgeIds)
        lost.push(...settled.lastDecay.extinguishedNodeIds)
      }
      expect((await ledger.execute(confirm)).receipt.replayed).toBe(true)
      expect(read().run).toEqual(settled)
      await issue('openSceneWeb')
      await issue('finishSceneSeason')
      expect(read().run.lastDecay).toEqual(settled.lastDecay)
      const hud=E.readGame(read())
      expect(current().view).toMatchObject({hud:{decay:hud.decay}})
    }
    expect(budgets).toEqual([5,4,6,7,8,8,8,7,6,4])
    expect(broken.length).toBeGreaterThan(0)
    expect(lost.length).toBeGreaterThan(0)
    for (const id of lost) expect(ledger.blame('local','/graph/nodes/'+id).at(-1))
      .toMatchObject({source:'scene',payload:{before:{alive:true},after:{alive:false}}})
    for (const id of broken) expect(ledger.blame('local','/graph/edges/'+id).at(-1))
      .toMatchObject({source:'scene',payload:{before:{status:'live'},after:{status:'broken'}}})
    expect(read().run).toMatchObject({phase:'summary',slice:42,caseRecalled:false})
    expect(read().run.snapshots).toHaveLength(38)
    expect(ledger.history('local').filter(f=>f.action==='commit_scene_settlement')).toHaveLength(11)
  } finally {db.close()}
},20000)

it('Fast errors and cancellation leave the turn intact, and empty or malformed responses commit one silent fallback',async()=>{
  const {playSample}=await import(pathToFileURL(join(source,'prototype/js/v3-play-samples.js')).href)
  const {extension,info}=await loadApp(root)
  const sent:string[]=[]
  let status=400, text=''
  const provider=createServer(async (req,res)=>{
    let body=''
    for await(const part of req) body+=part
    const {model}=JSON.parse(body)
    sent.push(model)
    if(status===0) return
    res.writeHead(status,{'content-type':'application/json'})
    res.end(JSON.stringify(status===200
      ? {id:'mock',model,created:1,choices:[{index:0,message:{role:'assistant',content:text},finish_reason:'stop'}]}
      : {error:{message:'mock',code:status}}))
  })
  provider.listen(0,'127.0.0.1')
  await once(provider,'listening')
  const address=provider.address()
  if(!address || typeof address==='string') throw Error('missing local test endpoint')
  const binding=(model:string)=>({model,provider:'openai-compatible' as const,baseURL:'http://127.0.0.1:'+address.port+'/v1'})
  const config={gm:binding('gm'),writer:binding('writer'),profiles:{fast:binding('fast')}}
  try {
    for(text of ['','<review_word>一</review_word>','<review_word>微光</review_word>']) {
      const db=database(':memory:')
      const ledger=new Ledger(db,extension,info.release,modelRunner(config))
      const begin=ledger.mount('local','initial',{game:playSample('decay-buds').initial,prologueSeen:true})
      const review=()=>command(ledger,'lingerReview',{nodeId:'reflection'})
      try {
        if(!text) {
          for(status of [400,429,0]) {
            const request=review()
            const pending=ledger.execute(request)
            if(!status) {
              await expect.poll(()=>sent.length).toBe(3)
              const row=db.prepare('SELECT id FROM executions WHERE clientRequestId=?').get(request.clientRequestId)
              expect(ledger.cancel(begin,String(row!.id))).toBe(true)
            }
            await expect(pending).rejects.toMatchObject({code:status?'UNAVAILABLE':'CANCELLED'})
            expect(ledger.view('local').checkpointId).toBe(begin.checkpointId)
          }
          config.profiles.fast=binding('fast-replacement')
        }
        status=200
        const request=review()
        const {receipt,snapshot}=await ledger.execute(request)
        expect(receipt.floorId).toBeNull()
        const {game}=ledger.readCheckpoint(snapshot.checkpointId) as {game:{run:{review:{satelliteIds:string[]}}}}
        const ids=game.run.review.satelliteIds
        expect(ids.length).toBeGreaterThan(0)
        const additions=db.prepare(`SELECT path FROM episode_mutations WHERE checkpointId=?
          AND source='action' AND op='add' AND path LIKE '/graph/satellites/%'`).all(snapshot.checkpointId)
        expect(additions.map(row=>row.path).sort()).toEqual(ids.map(id=>'/graph/satellites/'+id).sort())
        expect(snapshot.checkpointCount).toBe(begin.checkpointCount!+1)
        expect(snapshot.view).toMatchObject({hud:{satellites:expect.arrayContaining([
          expect.objectContaining({source:'review',name:text.includes('微光')?'微光':'倒影的重温'}),
        ])}})
        expect((await ledger.execute(request)).receipt.replayed).toBe(true)
        await expect(ledger.execute(review())).rejects.toMatchObject({code:'INVALID_ACTION'})
        expect(ledger.history('local')).toEqual([])
      } finally {db.close()}
    }
    expect(sent).toEqual(['fast','fast','fast','fast-replacement','fast-replacement','fast-replacement'])
  } finally {
    provider.closeAllConnections()
    provider.close()
  }
})
