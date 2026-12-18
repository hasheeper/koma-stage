import {randomUUID} from 'node:crypto'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {expect,it} from 'vitest'
import type {Json} from '../packages/protocol/src'
import {loadApp} from '../packages/server/src/app-package'
import {database} from '../packages/server/src/database'
import {workingMemory} from '../packages/server/src/working-memory'
import {Ledger} from '../packages/server/src/ledger'
import {relatedMemories,stateTree,variableLinks} from '../packages/workbench/src/state-tree'
import {currentTask,mockModels,response} from '../packages/server/src/model-fixture.test-support'

const root=resolve(process.env.LUTIE_ROOT ?? '../project-lutie','dist-koma/lutie.koma-app')
const scene='commit_scene_settlement'
const bridge={from:'touch',to:'name',bridgeZh:'指尖称呼'}
const companions=['勺沿','甜味','浅纹'].map(name=>({host:'light',name,p:10,k:0,m:0}))
const intro={id:'ep-1',startTurn:1,endTurn:5,title:'初见',summary:'她认出了浅杯。',deltas:[],
  recognizedItemId:'cup',reinforce:['光'],touch:['/graph/nodes/water','/graph/nodes/missing']}
const middle={id:'ep-2',startTurn:6,endTurn:12,title:'回声',summary:'第二幕只在原分支发生。'.repeat(4),
  digest:'第二幕暗号',highlight:'并未说过的句子',deltas:[],satellites:companions,links:[bridge]}
const last={id:'ep-3',startTurn:13,endTurn:17,title:'道别',summary:'第三幕只在原分支发生。',
  deltas:[{label:'展示',value:'并未发生的变化'}],recognizedItemId:'cup',reinforce:['light'],
  satellites:[companions[0]],links:[{...bridge,from:'name',to:'touch'}]}

it('binds 17 turns to three guarded steps, rolls back the join, and isolates the fork at turn 5',async()=>{
  const {extension,info,samples}=await loadApp(root)
  const E=await import(pathToFileURL(join(root,'prototype/js/runtime/game/engine-v3.js')).href)
  const game=E.startNewRun()
  game.run.items=[{id:'cup',templateId:'caramel-cup',room:'dining',name:'焦糖布丁',kind:'taste',tags:[],at:[0,0,0]}]
  game.run.inspiration=game.run.inspirationBonus=1
  let writerTurn=0, writerPrompt='', chosen='', reads=0
  // Match the 5,091-character regression sample without loading a development save.
  const dialogue=Array.from({length:17},(_,i)=>{
    const line='本轮原句'+(i+1)+'。'
    return {line,lead:'声'.repeat((i<8 ? 300 : 299)-line.length)}
  })
  let submitted:unknown[]=[]
  const models=mockModels(async args=>{
    const {event,context,memory}=currentTask(args)
    const ask=(toolName:string,input:unknown)=>response([{type:'tool-call',toolName,toolCallId:randomUUID(),input:JSON.stringify(input)}])
    if(event.action===scene) {
      const turns=context.本场.总轮数
      if (turns===17) {
        submitted=args.prompt
        const request=JSON.stringify(submitted)
        for (const {line} of dialogue) expect(request.split(line).length).toBe(2)
        expect((request.match(/声{200,}|本轮原句\d+。/g) ?? []).join('').length).toBe(5091)
        return ask(scene,{title:'原支',episodes:[last,intro,middle],inspirationDelta:7})
      }
      if (turns===6) expect(JSON.stringify(args.prompt)).not.toMatch(/本轮原句6。|第二幕暗号|仅导演可见/)
      return ask(scene,{title:'另一次相处',episodes:[
        {id:'ep-1',startTurn:1,endTurn:turns,title:'余音',summary:'另一场的记忆。',deltas:[]},
      ]})
    }
    if(event.action==='finishSceneSeason') {
      expect(args.prompt.slice(0,submitted.length)).toEqual(submitted)
      const suffix=JSON.parse((args.prompt.at(-1)!.content[0] as {text:string}).text)
      expect(suffix.context).not.toHaveProperty('本场')
      expect(suffix.context).not.toHaveProperty('世界书')
      expect(suffix.records.every((r:{performance?:unknown})=>!r.performance)).toBe(true)
      expect(JSON.stringify(suffix)).not.toContain('声'.repeat(200))
      expect(suffix.records.some((r:{stateDelta?:unknown})=>r.stateDelta)).toBe(true)
      return ask('advance_season',{nextSeasonMemo:'仅导演可见'})
    }
    if (event.action==='openScene' && chosen) {
      const step=reads++
      if (step===0) {
        expect(memory.episodes.some((e:{episodeId:string})=>e.episodeId===chosen)).toBe(true)
        return ask('inspect_state',{paths:['/graph/nodes/water'],includeHistory:true})
      }
      const result=JSON.stringify(args.prompt.at(-1))
      if (step===1) {
        expect(result).toContain(chosen)
        expect(result).toContain('reinforcement')
        return ask('read_episode',{episodeId:chosen,includeRawTurns:true})
      }
      if (step===2) {
        expect(result).toContain('本轮原句5。')
        expect(result).not.toContain('本轮原句6。')
        return ask('curate_scene_context',{entries:[
          {target:'episode',id:chosen,mode:'emphasize',hint:'本场取景记号'},
        ]})
      }
      expect(result).toContain('accepted')
    }
    return ask('run_writer',samples.gm.openScene.input)
  },async args=>{
    writerPrompt=JSON.stringify(args.prompt)
    const closing=writerPrompt.includes('本轮指定 close')
    const text='本轮原句'+(++writerTurn)+'。'
    const lead=dialogue[writerTurn-1]?.lead
    const preceding=lead ? '<beat speaker="lutie"><text>'+lead+'</text></beat>' : ''
    const tail=closing ? '<snapshot>'+text+'</snapshot><journal>本场结束</journal>' :
      '<choices>[{"label":"接着听","hint":"继续"}]</choices>'
    return response([{type:'text',text:preceding+'<beat speaker="lutie"><text>'+text+'</text></beat>'+tail}])
  })
  const db=database(':memory:')
  const ledger=new Ledger(db,extension,info.release,models)
  const view=()=>ledger.view('local')
  const run=()=> (ledger.readCheckpoint(view().checkpointId) as {game:typeof game}).game.run
  const command=(action:string,payload:Json={})=>{
    const head=view()
    return {...head,action,payload,expectedCheckpointId:head.checkpointId,clientRequestId:randomUUID()}
  }
  const issue=(action:string,payload?:Json)=>ledger.execute(command(action,payload))
  const gmFloor=()=>ledger.history('local').filter(f=>f.action===scene).at(-1)
  const count=(table:string)=>db.prepare('SELECT count(*) AS n FROM '+table).get()!.n
  const ids=()=>db.prepare('SELECT episodeId FROM episodes WHERE checkpointId=? ORDER BY startTurn')
    .all(view().checkpointId).map(row=>String(row.episodeId))
  try {
    ledger.mount('local','start',{game,prologueSeen:true})
    const link=await issue('addLink',{from:'touch',to:'name'})
    expect(link.receipt.floorId).toBeNull()
    const pendingPath=String(db.prepare("SELECT path FROM episode_mutations WHERE op='add' AND path LIKE '/graph/edges/%'").get()!.path)
    expect(ledger.blame('local',pendingPath)).toMatchObject([{source:'action',op:'add',payload:{after:{status:'pending'}}}])
    const entry=await issue('enterScene',{room:'dining',itemId:'cup'})
    const opening=await issue('openScene')
    const turns=[opening.receipt]
    for(let n=2;n<=16;n++) turns.push((await issue('respondScene',{pick:0})).receipt)
    const close=await issue('respondScene',{pick:{kind:'close'}})
    turns.push(close.receipt)
    await expect.poll(gmFloor,{interval:10}).toBeDefined()
    const delivery=gmFloor()!
    expect(count('episodes')).toBe(0)
    expect(run().recognitions).toBeUndefined()
    expect(run().web.nodes.light.repeatCount).toBe(0)
    const before=ledger.mount('local','awaiting-confirmation')
    const confirm=command('completeScene',{decisionId:close.receipt.clientRequestId})
    const baseline=[count('checkpoints'),count('episode_mutations'),count('floors')]
    db.exec(`CREATE TEMP TRIGGER reject_second AFTER INSERT ON episodes
      WHEN NEW.sourceEpisodeId='ep-2' BEGIN SELECT RAISE(ABORT,'injected join failure'); END`)
    await expect(ledger.execute(confirm)).rejects.toMatchObject({code:'UNAVAILABLE'})
    expect(view().checkpointId).toBe(before.checkpointId)
    expect(count('episodes')).toBe(0)
    expect([count('checkpoints'),count('episode_mutations'),count('floors')]).toEqual(baseline)
    expect(run().snapshots).toEqual([])
    expect(count('gm_joins')).toBe(0)
    expect(gmFloor()!.presentation.recap).toBeUndefined()
    db.exec('DROP TRIGGER reject_second')
    const joined=await ledger.execute(confirm)
    expect(joined.receipt.floorId).toBeNull()
    expect((await ledger.execute(confirm)).receipt.replayed).toBe(true)
    expect(count('gm_joins')).toBe(1)
    const originalIds=ids()
    expect(new Set(originalIds).size).toBe(3)
    const [first,second,third]=originalIds.map(id=>ledger.readEpisode('local',id)!)
    for (const [episode,expected] of [[first,intro],[second,middle],[third,last]] as const) {
      expect(episode).toMatchObject({
        sourceEpisodeId:expected.id,zoneId:entry.receipt.floorId,gmFloorId:delivery.id,
        checkpointId:joined.receipt.checkpointId,startFloorId:turns[expected.startTurn-1].floorId,
        endFloorId:turns[expected.endTurn-1].floorId,summary:expected.summary,
      })
      expect(episode.turns.map(t=>t.floorId)).toEqual(turns.slice(expected.startTurn-1,expected.endTurn).map(t=>t.floorId))
      expect(JSON.stringify(episode.turns)).toContain(episode.quote)
      expect(JSON.stringify(episode.turns)).not.toContain('"page":')
      expect(JSON.stringify(episode.turns)).not.toContain('"loreBooks":')
      expect([...episode.digest].length).toBeLessThanOrEqual(25)
      expect(episode.mutations.every(change=>change.sourceId===episode.episodeId)).toBe(true)
    }
    expect(second.turns[0]).toMatchObject({input:{pick:0},playerText:'接着听'})
    const inspectEvent={action:'openScene',payload:{},clientRequestId:'inspect'}
    const inspectAtHead=()=>{
      const head=view().checkpointId
      const state=ledger.readCheckpoint(head)
      const query=workingMemory(db,head,extension.agent!,inspectEvent)
      return query.tools.read_episode.execute(state,{episodeId:first.episodeId},inspectEvent).value
    }
    expect(inspectAtHead()).toMatchObject({summary:first.summary})
    expect(inspectAtHead()).not.toHaveProperty('turns')
    const firstPaths=first.mutations.map(m=>m.path).sort()
    expect(firstPaths.filter(p=>!p.startsWith('/graph/edges/'))).toEqual(['/graph/nodes/light','/graph/nodes/pudding','/graph/nodes/water','/items/cup'])
    expect(firstPaths.filter(p=>p.startsWith('/graph/edges/'))).toHaveLength(1)
    expect(run().web.nodes.pudding?.alive).toBe(true)
    expect(first.mutations.find(m=>m.op==='touch')?.path).toBe('/graph/nodes/water')
    const inspection=ledger.inspectRun(view(),first.checkpointId)
    const point=ledger.inspectState(view(),first.checkpointId)
    const links=variableLinks(inspection,point,stateTree(point.state,point.previous!.state))
    expect(inspection.episodes.map(e=>e.episodeId)).toEqual([...originalIds].reverse())
    expect(ledger.inspectTurns(view(),first.checkpointId,second.episodeId)).toEqual(second.turns)
    expect(links.filter(l=>l.mutation.path==='/items/cup').map(l=>l.path)).toEqual(['game.run.recognitions[0]'])
    expect(links).toContainEqual(expect.objectContaining({path:'game.run.web.nodes.light.repeatCount',delta:'0 → 1'}))
    expect(links.find(l=>l.path==='game.run.web.nodes.water')?.mutation.op).toBe('touch')
    expect(relatedMemories(links,'game.run.recognitions[0].memoryId').links.map(l=>l.episode.episodeId)).toEqual([first.episodeId])
    expect(relatedMemories(links,'game.run.air').links).toEqual([])
    expect(links.some(l=>l.episode.episodeId===third.episodeId)).toBe(false)
    const earlier=ledger.inspectState(view(),turns[4].checkpointId)
    expect(variableLinks(inspection,earlier,stateTree(earlier.state,earlier.previous!.state))).toEqual([])
    expect(run().recognitions).toMatchObject([{itemId:'cup',floorId:delivery.id}])
    expect(ledger.blame('local',pendingPath).at(-1)).toMatchObject({sourceId:second.episodeId,op:'update',
      payload:{before:{status:'pending'},after:{status:'live'}}})
    expect(second.quote).toBe('本轮原句12。')
    expect(second.mutations.filter(m=>m.path.startsWith('/graph/satellites/'))).toHaveLength(4)
    expect(third.mutations).toEqual([])
    const report=gmFloor()!.presentation
    expect(report.recap?.episodes.find(e=>e.id===last.id)?.deltas).toEqual(last.deltas)
    expect(report.appliedChanges).toEqual([first,second,third].map(episode=>({
      sourceEpisodeId:episode.sourceEpisodeId,
      changes:episode.mutations.filter(m=>m.op!=='touch').map(({path,op})=>({path,op})),
    })))
    expect(run().inspirationBonus).toBe(8)
    expect(run().web.nodes.light.repeatCount).toBe(1)
    expect(run().snapshots).toHaveLength(1)
    expect(run().turn.settlement.episodes).toBeUndefined()
    expect(ledger.blame('local','/memories/'+run().snapshots[0].id)).toMatchObject([{source:'scene'}])
    expect(db.prepare("SELECT 1 FROM episode_mutations WHERE path LIKE '/vitals/%'").get()).toBeUndefined()
    await issue('openSceneWeb')
    await issue('finishSceneSeason')
    expect(ledger.blame('local','/hooks/nextSeasonMemo')).toMatchObject([{source:'season'}])
    await issue('enterScene',{room:'pool'})
    chosen=first.episodeId
    await issue('openScene')
    expect(reads).toBe(4)
    expect(writerPrompt).toContain('本场取景记号')
    expect(writerPrompt).toContain(intro.summary)
    expect(writerPrompt).not.toContain('reinforcement')
    expect(writerPrompt).not.toContain(first.episodeId)
    expect(writerPrompt).not.toContain('本轮原句4。')
    expect(writerPrompt).toContain('第二幕暗号')
    expect(writerPrompt).toContain('本轮原句12。')
    expect(writerPrompt).toContain(last.summary)
    expect(writerPrompt).not.toContain('仅导演可见')
    expect(writerPrompt).not.toContain('并未说过的句子')
    expect(writerPrompt.split(third.quote)).toHaveLength(2)
    const secondClose=await issue('respondScene',{pick:{kind:'close'}})
    expect(writerPrompt).toContain('本场取景记号')
    await issue('completeScene',{decisionId:secondClose.receipt.clientRequestId})
    await expect.poll(()=>run().phase,{interval:10}).toBe('settle')
    const secondId=ids()[0]
    expect(secondId).not.toBe(first.episodeId)
    expect(ledger.readEpisode('local',secondId)?.sourceEpisodeId).toBe('ep-1')
    const original=view().branchId
    await issue('fork',{sourceCheckpointId:turns[4].checkpointId})
    expect(()=>ledger.inspectState(view(),first.checkpointId)).toThrow('INVALID_ACTION')
    expect(()=>ledger.inspectRun(joined.snapshot,turns[4].checkpointId)).toThrow('MOUNT_STALE')
    expect(ledger.inspectRun(view(),view().checkpointId).episodes).toEqual([])
    expect(ledger.recentEpisodes('local')).toEqual([])
    expect(ledger.readEpisode('local',first.episodeId)).toBeUndefined()
    expect(inspectAtHead()).toEqual({found:false})
    expect(ledger.blame('local',pendingPath)).toHaveLength(1)
    const forkClose=await issue('respondScene',{pick:{kind:'close'}})
    expect(writerPrompt).not.toContain('第二幕暗号')
    expect(writerPrompt).not.toContain('本场取景记号')
    await issue('completeScene',{decisionId:forkClose.receipt.clientRequestId})
    await expect.poll(()=>run().phase,{interval:10}).toBe('settle')
    const forkId=ids()[0]
    const fork=ledger.readEpisode('local',forkId)!
    expect(fork.turns.map(t=>t.floorId)).toEqual([...turns.slice(0,5).map(t=>t.floorId),forkClose.receipt.floorId])
    await issue('switch',{branchId:original})
    expect(ledger.readEpisode('local',forkId)).toBeUndefined()
    expect(ledger.readEpisode('local',second.episodeId)).toEqual(second)
  } finally { db.close() }
},20000)
