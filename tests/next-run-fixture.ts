import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {join, resolve} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import type {Json} from '../packages/protocol/src'
import {loadApp} from '../packages/server/src/app-package'
import {database} from '../packages/server/src/database'
import {Ledger} from '../packages/server/src/ledger'
import {currentTask,mockModels,response} from '../packages/server/src/model-fixture.test-support'

type Archive = {runIndex:number, coreIds:string[], stage:{title:string,stageId:string}, gmNote?:string}
type Game = {
  profile:{
    researchFacts:string[], cabinet:{id:string,name:string,isMind:boolean,parentAnchors:string[]}[],
    wildArchive:Archive[], canonArchive:Record<string,Archive[]>,
  }
  run:{
    runIndex:number, slice:number, cycle:number, phase:string, air:string, inspiration:number,
    history:{slice:number,changes:string[],room:string}[], snapshots:unknown[],
    items:{id:string}[], firstSolo:string, recognitions?:{itemId:string}[],
    lastDecay?:{slice:number}, ending:Archive|null,
    research:{eligible:string[],claimed:string[]},
    cradle:{coreId:string,status:string,usedAnchors:string[],awakenedNodeId?:string}[],
    turn?:{
      finale?:{endingGenre?:string,allowLutieSpeech?:boolean},
      script:{id:string,beats:{text:string}[],close:{text:string}[]},
    },
  }
}

export async function nextRunFixture() {
  const surfaceRoot=resolve(process.env.LUTIE_ROOT ?? '../project-lutie')
  const root=join(surfaceRoot,'dist-koma/lutie.koma-app')
  const {extension,info,inspector,samples}=await loadApp(root)
  const db=database(':memory:')
  let calls=0
  let gift: string | undefined
  // Keep both short mock runs crossing the archive threshold independently of the host default.
  const archiveTestWindow = 80_000
  const models=mockModels(async args=>{
    calls++
    const {event,context}=currentTask(args)
    const ask=(toolName:string,input:unknown)=>response([{type:'tool-call',toolName,toolCallId:randomUUID(),input:JSON.stringify(input)}])
    if(event.action==='finishSceneSeason') {
      // Mature the first run's mind while promotion is open, then protect it through the tides.
      if(context.本季.增量.切面!==32 || context.本季.摇篮.length) return ask('advance_season',{})
      return ask('advance_season',{
        satellites:[{host:'water',name:'回声',p:0,k:0,m:15}],
        promote:[{satellite:{name:'回声',host:'water'},p:0,k:0,m:40}],
        links:[{from:'回声',to:'light',bridgeZh:'回光',points:{p:0,k:0,m:20}}],
      })
    }
    if(event.action==='commit_scene_settlement') {
      const {gmNote}=samples.gm.commit_scene_settlement.input as {gmNote:string}
      if(context.场景.意向) return ask(event.action,{gmNote})
      return ask(event.action,{title:'观察窗',gmNote,focusStar:'water',
        episodes:[{id:'one',title:'窗边',startTurn:1,endTurn:context.本场.总轮数,summary:'窗边',deltas:[],
          ...(gift && {recognizedItemId:gift})}]})
    }
    return ask('run_writer',samples.gm.openScene.input)
  },async args=>{
    calls++
    const prompt=JSON.stringify(args.prompt)
    const close=prompt.includes('本轮指定 close') || prompt.includes('closing')
    const silent=prompt.includes('严禁出现') || run().turn?.finale?.allowLutieSpeech===false
    const line=gift ? '焦糖布丁。' : '窗边。'
    const text=silent
      ? (close ? '<beat speaker="inner">水面渐渐平息。</beat><snapshot>水面渐渐平息。</snapshot><journal>水面渐渐平息。</journal>'
        : '<beat speaker="inner">水面微微晃动。</beat><choices>[{"label":"静静看着","hint":"停下"}]</choices>')
      : (close ? samples.writer.close : '<beat speaker="lutie">'+line+'</beat><choices>[{"label":"伸手","hint":"触碰"}]</choices>')
    return response([{type:'text',text}])
  }, 'native', archiveTestWindow)
  const ledger=new Ledger(db,extension,info.release,models)
  const view=()=>ledger.view('local')
  const game=()=> (ledger.readCheckpoint(view().checkpointId) as {game:Game}).game
  const run=()=>game().run
  function issue(action:string,payload:Json={}) {
    const head=view()
    return ledger.execute({...head,action,payload,expectedCheckpointId:head.checkpointId,clientRequestId:randomUUID()})
  }
  async function closeScene(finale=false) {
    const ritual=finale && !!run().turn?.finale && run().turn!.finale!.endingGenre!=='dialogue'
    const close=await issue('respondScene',{pick:ritual?0:{kind:'close'}})
    await issue('completeScene',{decisionId:close.receipt.clientRequestId})
    const expected=finale?'summary':'settle'
    for(let i=0;i<100 && run().phase!==expected;i++) {
      if(ledger.pendingError('local')) throw Error('settlement failed at slice '+run().slice)
      await delay(10)
    }
    assert.equal(run().phase,expected)
  }
  async function season(slice:number) {
    const before=run()
    assert.equal(before.phase,'brief')
    assert.equal(before.slice,slice)
    const first=before.runIndex===1
    let anchorNodeId: string | undefined
    if(first && slice>=33) {
      const {hud}=view().view as {hud:{nodes:{id:string,name:string}[],decay:{hitNodeIds:string[]},
        waning?:{targets:{id:string,anchored:boolean,guarded:boolean,willFade:boolean,frozen:boolean}[]}}}
      const echo=hud.nodes.find(node=>node.name==='回声')
      assert.ok(echo)
      const target=hud.waning?.targets.find(t=>t.id===echo.id)
      if(slice===33 && !target?.anchored) {
        anchorNodeId=echo.id
      } else if(target?.anchored && !target.guarded && (target.willFade || target.frozen || hud.decay.hitNodeIds.includes(echo.id))) {
        await issue('lingerReview',{nodeId:echo.id})
      }
    }
    if(first && slice===9) await issue('selectAir',{air:'tide'})
    if(first && slice===11) await issue('selectAir',{air:'still'})
    if(first && slice===5) {
      await issue('departOuting',{dest:'street',mode:'solo'})
      gift=run().items[0].id
      await issue('enterScene',{room:'dining',itemId:gift})
      await issue('openScene')
      await closeScene()
      assert.equal(run().firstSolo,'completed')
      assert.equal(run().recognitions?.[0].itemId,gift)
      gift=undefined
    } else if(first && slice===10) {
      await issue('departOuting',{dest:'shoal',mode:'solo'})
      gift=run().items.at(-1)!.id
      await issue('enterScene',{room:'pool',itemId:gift})
      await issue('openScene')
      await closeScene()
      assert.equal(run().recognitions?.at(-1)?.itemId,gift)
      gift=undefined
    } else {
      const reunion=before.cradle.find(slot=>slot.status==='ready_to_awaken')
      // Visit the office after the dining room to exercise depletion before the second solo trip.
      const visits: Record<number,string> = {6:'dining',7:'dining',8:'office',9:'office'}
      const room=first ? visits[slice] ?? 'pool' : 'pool'
      await issue('enterScene',reunion ? {coreId:reunion.coreId}:{room,...(anchorNodeId && {anchorNodeId})})
      await issue('openScene')
      await closeScene()
    }
    const settled=run()
    assert.equal(settled.history.length,slice-4)
    assert.equal(settled.snapshots.length,slice-4)
    if(slice>=33) assert.equal(settled.lastDecay?.slice,slice)
    await issue('openSceneWeb')
    await issue('finishSceneSeason')
    assert.deepEqual(run().lastDecay,settled.lastDecay)
    return settled
  }
  return {db,ledger,info,inspector,root,surfaceRoot,issue,view,game,run,season,closeScene,calls:()=>calls}
}
