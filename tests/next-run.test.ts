import {randomUUID} from 'node:crypto'
import {expect,it} from 'vitest'
import {workingMemory} from '../packages/server/src/working-memory'
import {nextRunFixture} from './next-run-fixture'

it('keeps two runs on one branch through 76 slices, 20 tides, two archives, reunion and shared saves',async()=>{
  const {db,ledger,view,run,game,issue,season,closeScene,calls,info}=await nextRunFixture()
  const save=(slot:string,phase:string)=>{
    const head=view()
    const {folio}=ledger.folio({...head,type:'ui.folio',requestId:randomUUID(),operation:'save',
      expectedCheckpointId:head.checkpointId,slot,version:null})
    const saved=folio.slots.find(s=>s.id===slot)!
    expect(saved.checkpointId).toBe(head.checkpointId)
    expect(saved.summary.label).toContain('第 '+run().runIndex+' 周目')
    expect(saved.summary.label).toContain(phase)
    expect(saved.summary).toEqual(folio.auto)
    return saved
  }
  try {
    expect(info.release).toBe('0.5.0')
    const start=ledger.mount('local','initial')
    await issue('prologueSeen')
    const tides:number[]=[]
    let slices=0
    for(let index=1;index<=2;index++) {
      expect(view().branchId).toBe(start.branchId)
      expect(run()).toMatchObject({runIndex:index,cycle:2,slice:5,history:[]})
      for(let slice=5;slice<=42;slice++) {
        const settled=await season(slice)
        slices++
        if(slice>=33) tides.push(settled.lastDecay!.slice)
        if(index===2 && slice===5) {
          expect(settled.cradle[0]).toMatchObject({status:'submerged',usedAnchors:['水']})
          expect(settled.history.at(-1)?.changes).toContain('既视感')
        }
        if(index===2 && slice===15) expect(settled.cradle[0].status).toBe('ready_to_awaken')
        if(index===2 && slice===16) {
          expect(settled.history.at(-1)?.room).toBe('core_reunion')
          expect(settled.cradle[0].status).toBe('awakened')
          expect(settled.history.filter(h=>h.changes.includes('既视感'))).toHaveLength(1)
        }
      }
      expect(run()).toMatchObject({phase:'summary',slice:42})
      const {hud}=view().view as {hud:{finale:{candidates:{id:string,name:string}[]}}}
      const node=hud.finale.candidates.find(c=>c.name==='回声')
      if(index===1) {
        expect(node).toBeDefined()
        save('slot-1','待凝晶')
      }
      const recent=ledger.recentEpisodes('local')
      expect(recent).toHaveLength(2)
      await issue('reserveEnding',{intent:'none',nodeIds:index===1?[node!.id]:[]})
      if(index===1) save('slot-2','已预约')
      await issue('openEnding')
      if(index===1) save('slot-3','尾声进行中')
      await closeScene(true)
      expect(ledger.recentEpisodes('local')).toEqual(recent)
      expect(ledger.blame('local','/run/ending')).toMatchObject([{source:'run',op:'add'}])
      expect(run().ending?.gmNote).toBeTruthy()
      expect(run().history).toHaveLength(38)
      if(index===2) break
      save('slot-4','已归档')
      const first=game().profile
      expect(first.wildArchive).toHaveLength(1)
      expect(first.researchFacts).toEqual(['dried_out','outing_strain','cycle_7_decay'])
      expect(first.cabinet).toMatchObject([{name:'回声',isMind:true,parentAnchors:['水','光']}])
      const id=first.cabinet[0].id
      expect(ledger.blame('local','/cabinet/'+id)).toMatchObject([{source:'run',op:'add'}])
      expect(db.prepare("SELECT count(*) AS n FROM episode_mutations WHERE source='action' AND path LIKE '/items/%' AND op='add'").get()?.n).toBe(2)
      expect(db.prepare("SELECT 1 FROM episode_mutations WHERE source='season' AND path LIKE '/graph/nodes/%' AND op='add'").get()).toBeDefined()
      const original=view().checkpointId
      for(const coreIds of [[node!.id],[id,id]]) {
        await expect(issue('nextRun',{coreIds})).rejects.toMatchObject({code:'INVALID_ACTION'})
        expect(view().checkpointId).toBe(original)
      }
      const before=calls()
      await issue('nextRun',{coreIds:[id]})
      expect(ledger.recentEpisodes('local')).toEqual([])
      expect(ledger.readEpisode('local',recent[0].episodeId)).toBeUndefined()
      expect(ledger.blame('local','/run/ending')).toEqual([])
      const event={action:'openScene',payload:{},clientRequestId:'check'}
      const head=view().checkpointId
      const memory=workingMemory(db,head,ledger.extension.agent!,event)
      const hidden=memory.tools.read_episode.execute(ledger.readCheckpoint(head),
        {episodeId:recent[0].episodeId,includeRawTurns:true},event)
      expect(hidden.value).toEqual({found:false})
      expect(ledger.blame('local','/cradle/'+id)).toMatchObject([{source:'run',op:'add',checkpointId:view().checkpointId}])
      const opening=save('slot-5','观测起点')
      expect(game().profile).toEqual(first)
      const tools=run().research.eligible
      expect(tools).toEqual(['local_mist_seat','soundproof_carrier','ether_tuning_fork'])
      for(const id of tools) {
        const {receipt}=await issue('claimInstrument',{id})
        expect(receipt.floorId).toBeNull()
        const here=view().checkpointId
        await expect(issue('claimInstrument',{id})).rejects.toMatchObject({code:'INVALID_ACTION'})
        expect(view().checkpointId).toBe(here)
      }
      expect(calls()).toBe(before)
      const claimed=view()
      const reset=(await issue('resetRun')).snapshot
      expect(reset.checkpointId).toBe(opening.checkpointId)
      expect(ledger.readEpisode('local',recent[0].episodeId)).toBeUndefined()
      expect(ledger.blame('local','/cradle/'+id)).toHaveLength(1)
      expect(reset.branchId).not.toBe(claimed.branchId)
      expect(run().research.claimed).toEqual([])
      await issue('switch',{branchId:claimed.branchId})
      expect(view().checkpointId).toBe(claimed.checkpointId)
      expect(run().research.claimed).toEqual(tools)
      await issue('newObservation')
      expect(view().checkpoints).toHaveLength(1)
      expect(ledger.recentEpisodes('local')).toEqual([])
      expect(ledger.blame('local','/cradle/'+id)).toMatchObject([{source:'run',op:'add',checkpointId:view().checkpointId}])
      expect(run()).toMatchObject({runIndex:2,slice:5,cradle:[{coreId:id,status:'submerged'}],research:{eligible:tools,claimed:[]}})
      await issue('switch',{branchId:claimed.branchId})
    }
    expect(slices).toBe(76)
    const archivedRuns=db.prepare(`SELECT DISTINCT c.runStart FROM summaries s
      JOIN checkpoints c ON c.id=s.coveredThroughCheckpointId
      WHERE s.perspectiveScope='gm' AND s.content LIKE '%【归档落点】%'`).all()
    expect(archivedRuns).toHaveLength(2)
    expect(db.prepare(`SELECT count(*) AS n FROM execution_events WHERE kind='compaction'
      AND json_extract(data,'$.status')='failed'`).get()?.n).toBe(0)
    expect(tides).toEqual([...Array(20)].map((_,i)=>33+i%10))
    const {wildArchive,canonArchive}=game().profile
    expect([...wildArchive,...Object.values(canonArchive).flat()].map(a=>a.runIndex)).toEqual([1,2])
    expect(view().branchId).toBe(start.branchId)
    const archive=view()
    const second=save('slot-6','已归档')
    expect(ledger.readFolio('local').slots).toHaveLength(6)
    await issue('newObservation')
    expect(run()).toMatchObject({runIndex:3,slice:5,cradle:[],research:{claimed:[]}})
    expect(run().research.eligible).toHaveLength(3)
    await issue('claimInstrument',{id:'ether_tuning_fork'})
    const old=ledger.readFolio('local').slots.find(s=>s.id==='slot-3')!
    const target={branchId:old.branchId,expectedHead:archive.checkpointId,checkpointId:old.checkpointId,slot:old.id,version:old.version}
    const fork=ledger.mount('local','launcher',undefined,{...target,fork:true})
    expect(fork.branchId).not.toBe(archive.branchId)
    expect(fork.checkpointId).toBe(old.checkpointId)
    expect(game().profile.cabinet).toHaveLength(0)
    expect(run()).toMatchObject({runIndex:1,phase:'theatre'})
    const loaded=ledger.folio({...fork,type:'ui.folio',requestId:randomUUID(),operation:'load',
      expectedCheckpointId:fork.checkpointId,slot:second.id,version:second.version}).snapshot!
    expect(loaded.checkpointId).toBe(archive.checkpointId)
    expect(loaded.branchId).toBe(archive.branchId)
    expect(game().profile.cabinet).toHaveLength(1)
    const blank=ledger.mount('blank','new-session')
    expect(blank.view).toMatchObject({hud:{runIndex:1,instruments:[],cradle:[],cabinet:[],wildArchive:[]}})
    expect(ledger.readFolio('blank').slots).toHaveLength(0)
  } finally {db.close()}
},120000)
