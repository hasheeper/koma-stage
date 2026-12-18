import {expect,it} from 'vitest'
import {executionEvent, recapEpisode, z} from '../packages/protocol/src/index'
import {groupZones} from '../packages/workbench/src/zones'
import {makeTurns} from '../packages/workbench/src/stream'
import {randomUUID} from 'node:crypto'
import {asDiningHistory,sceneProposal,zoneFixture} from './zone-fixture'

it.each([false,true])('publishes one branch-local recap when confirmation comes first: %s',async confirmFirst=>{
  let release!:()=>void
  const gate=new Promise<void>(resolve=>{release=resolve})
  const {ledger,db,issue,inspector}=await zoneFixture({},()=>gate)
  try {
    const close=await issue('respondScene',{pick:{kind:'close'}})
    const input={decisionId:close.receipt.clientRequestId}
    const submit=()=>ledger.history('local').find(f=>f.action==='commit_scene_settlement')
    const confirm=()=>issue('completeScene',input)
    const groups=()=>{
      const view=ledger.view('local')
      const records=new Map(ledger.executions('local',view.branchId).map(r=>[r.id,executionEvent.array().parse(r.events)]))
      return groupZones(makeTurns(ledger.history('local'),records,view,inspector),view.activeZone)
    }
    const prologue=db.prepare("SELECT receipt FROM executions WHERE json_extract(receipt,'$.checkpointId')=(SELECT id FROM checkpoints WHERE label='序章完成')").get()
    expect(JSON.parse(String(prologue?.receipt)).floorId).toBeNull()
    let pendingHead=close.receipt.checkpointId
    if(confirmFirst) {
      expect((await confirm()).receipt.floorId).toBeNull()
      expect(submit()).toBeUndefined()
      expect(ledger.recentEpisodes('local')).toEqual([])
      expect(groups().main.map(t=>t.action)).toEqual(['whisper','openScene'])
    }
    release()
    await expect.poll(submit).toBeDefined()
    if(!confirmFirst) {
      pendingHead=submit()!.checkpointId
      expect(submit()!.presentation.recap).toBeUndefined()
      expect(ledger.recentEpisodes('local')).toEqual([])
      expect((await confirm()).receipt.floorId).toBeNull()
    }
    const published = submit()!.presentation
    expect(published.appliedChanges?.map(e=>e.sourceEpisodeId)).toEqual(['cup','rain'])
    const committed=ledger.recentEpisodes('local')
    expect(committed).toHaveLength(2)
    for (const {episodeId} of committed) {
      expect(ledger.readEpisode('local',episodeId)).toMatchObject({
        checkpointId:ledger.view('local').checkpointId,gmFloorId:submit()!.id,
        startFloorId:expect.any(String),endFloorId:expect.any(String),
      })
    }
    expect(published.recap).toEqual({
      title:sceneProposal.title, overview:sceneProposal.overview,
      episodes:[recapEpisode.parse(sceneProposal.episodes[0]),{...recapEpisode.parse(sceneProposal.episodes[1]),endTurn:3}],
    })
    expect(published.recapSource).toMatchObject({tool:'commit_scene_settlement',arguments:sceneProposal,
      guard:{auditLog:['focusStar · 焦点未点亮'],settlement:{episodes:[
        {sourceEpisodeId:'cup',startTurn:1,endTurn:1,reinforce:['light']},
        {sourceEpisodeId:'rain',startTurn:2,endTurn:3,satellites:[{nodeId:'light'}]},
      ]}},
    })
    const before=ledger.view('local')
    const browse=await issue('openSceneWeb')
    expect(browse.receipt.floorId).toBeNull()
    expect(browse.receipt.checkpointId).not.toBe(before.checkpointId)
    const {main,zones}=groups()
    expect(main.map(t=>t.action)).toEqual(['whisper','openScene'])
    expect(Array.from(zones.values())[0].episodes.map(t=>[t.start,t.end])).toEqual([[1,1],[2,3]])
    expect(ledger.history('local').filter(f=>f.action==='commit_scene_settlement')).toHaveLength(1)
    expect(ledger.history('local').map(f=>f.action)).not.toEqual(expect.arrayContaining(['completeScene']))
    expect(db.prepare("SELECT count(*) AS n FROM floors WHERE action IN ('prologueSeen','openSceneWeb','completeScene')").get()?.n).toBe(0)
    if(!confirmFirst) {
      await issue('fork',{sourceCheckpointId:pendingHead})
      expect(submit()?.presentation.recap).toBeUndefined()
      expect(submit()?.presentation.appliedChanges).toBeUndefined()
      expect(ledger.recentEpisodes('local')).toEqual([])
      expect((await confirm()).receipt.floorId).toBeNull()
      expect(ledger.recentEpisodes('local')).toHaveLength(2)
      expect(ledger.readEpisode('local',committed[0].episodeId)).toBeUndefined()
      expect(submit()?.presentation.recap).toEqual(published.recap)
      expect(submit()?.presentation.recapSource).toEqual(published.recapSource)
      await issue('openSceneWeb')
    }
    const season=await issue('finishSceneSeason')
    expect(season.receipt.floorId).toBeTruthy()
    expect(groups().main.at(-1)?.action).toBe('finishSceneSeason')
    expect(groups().main.at(-1)?.floor?.presentation.recap).toMatchObject({
      title:'季末总结',overview:expect.stringContaining('再听听杯沿和窗上的雨声。'),
    })
    expect(z.object({chamber:z.object({snapshots:z.array(z.unknown())})}).parse(ledger.view('local').view).chamber.snapshots).toHaveLength(1)

    const old = JSON.stringify({quote:'旧版留影',note:'旧版小结',changes:['信物 · 白瓷杯']})
    const settlementFloor = submit()!
    db.prepare(`UPDATE floors SET presentation=json_set(json_remove(presentation,'$.facts','$.result.recap'),
      '$.result.tracks',json_extract(presentation,'$.result.recap.episodes')) WHERE id=?`).run(settlementFloor.id)
    if (confirmFirst) {
      db.prepare("UPDATE floors SET presentation=json_set(presentation,'$.result.sceneRecap',json(?)) WHERE id=?").run(old,settlementFloor.id)
    } else {
      db.prepare(`UPDATE executions SET receipt=json_set(json_remove(receipt,'$.facts','$.result.recap'),'$.result.sceneRecap',json(?))
        WHERE json_extract(receipt,'$.result.settlementFloorId')=?`).run(old,settlementFloor.id)
    }
    expect(submit()?.presentation.recap?.overview).toContain('旧版留影')
    expect(submit()?.presentation.recap?.episodes.every(episode=>!episode.summary)).toBe(true)
    expect(submit()?.presentation.recapSource).toEqual(published.recapSource)
  } finally {release();db.close()}
})

it('resumes a pending settlement only on the latest mount after rapid reloads',async()=>{
  let release!:()=>void
  const gate=new Promise<void>(resolve=>{release=resolve})
  let attempts=0
  const {ledger,db,issue}=await zoneFixture({},async()=>{
    attempts++
    await gate
  })
  const failures:string[]=[]
  ledger.onPendingFailure((_,decisionId)=>failures.push(decisionId))
  try {
    const close=await issue('respondScene',{pick:{kind:'close'}})
    await expect.poll(()=>attempts).toBe(1)
    await issue('completeScene',{decisionId:close.receipt.clientRequestId})
    ledger.mount('local','reload-1')
    const latest=ledger.mount('local','reload-2')
    release()
    const submissions=()=>ledger.history('local').filter(f=>f.action==='commit_scene_settlement')
    await expect.poll(()=>submissions().length).toBe(1)
    expect(failures).toEqual([])
    expect(attempts).toBe(2)
    expect(ledger.pendingError('local')).toBeUndefined()
    const events=ledger.journal.events(submissions()[0].receipt.executionId)
    expect(events.filter(e=>e.kind==='running').map(e=>e.mountId)).toEqual([close.snapshot.mountId,latest.mountId])
    expect(events.filter(e=>e.kind==='done')).toHaveLength(1)
    const restored=ledger.mount('local','after-settlement')
    expect(restored.view).toMatchObject({chamber:{phase:'settle',snapshots:[expect.any(Object)]}})
    expect(submissions()).toHaveLength(1)
    expect(db.prepare('SELECT count(*) AS n FROM episodes').get()?.n).toBe(2)
  } finally {release();db.close()}
})

it('keeps the published local recap when a pending GM settlement subsequently fails',async()=>{
  let release!:()=>void
  const gate=new Promise<void>(resolve=>{release=resolve})
  const {ledger,db,issue}=await zoneFixture({},async()=>{await gate;throw Error('本地模拟结算失败')})
  try {
    const close=await issue('respondScene',{pick:{kind:'close'}})
    const payload={decisionId:close.receipt.clientRequestId}
    await issue('completeScene',payload)
    await issue('finishSceneNotesLocally',payload)
    release()
    await expect.poll(()=>ledger.executions('local',ledger.view('local').branchId)
      .find(row=>row.clientRequestId==='background/'+payload.decisionId)?.status).toBe('failed')
    expect(ledger.pendingError('local')).toBeUndefined()
    expect(ledger.history('local').filter(floor=>floor.presentation.recap)).toHaveLength(1)
    expect(ledger.recentEpisodes('local')).toEqual([])
    expect(z.object({chamber:z.object({phase:z.string(),snapshots:z.array(z.unknown())})}).parse(ledger.view('local').view).chamber)
      .toMatchObject({phase:'settle',snapshots:[expect.any(Object)]})
  } finally {release();db.close()}
})

it('resumes, retries and rerolls a published dining turn in its original zone before a Scene close',async()=>{
  let fail=false
  const {ledger,db,issue,second,inspector}=await zoneFixture({},undefined,()=>{
    if(fail) throw Error('mock offline')
  })
  try {
    asDiningHistory(db)
    const mount=ledger.mount('local','upgrade')
    const scope=()=>{
      const view=ledger.view('local')
      return {...view,expectedCheckpointId:view.checkpointId,clientRequestId:randomUUID()}
    }
    const zoneId=mount.activeZone!.zoneId
    fail=true
    const failed=await issue('respondDining',{pick:0}).then(()=>null,error=>error)
    expect(failed?.executionId).toBeTruthy()
    expect(scope().checkpointId).toBe(mount.checkpointId)
    fail=false
    const retry=await ledger.replayExecution(scope(),failed.executionId,'retry')
    expect(retry.snapshot.activeZone).toMatchObject({zoneId,zoneTurn:3})
    await issue('fork',{sourceCheckpointId:mount.checkpointId})
    const reroll=await ledger.replayExecution(scope(),second.receipt.executionId,'reroll')
    expect(reroll.snapshot.activeZone).toMatchObject({zoneId,zoneTurn:2})
    const close=await issue('respondScene',{pick:{kind:'close'}})
    const confirmation=await issue('completeScene',{decisionId:close.receipt.clientRequestId})
    expect(confirmation.receipt.floorId).toBeNull()
    await expect.poll(()=>ledger.history('local').filter(row=>row.presentation.recap)).toHaveLength(1)
    const view=ledger.view('local')
    const events=new Map(ledger.executions('local',view.branchId).map(r=>[r.id,executionEvent.array().parse(r.events)]))
    const {zones,main}=groupZones(makeTurns(ledger.history('local'),events,view,inspector),view.activeZone)
    expect([...zones.keys()]).toEqual([zoneId])
    expect(main.map(t=>t.action)).toEqual(['whisper','openDining'])
    expect(ledger.pendingError('local')).toBeUndefined()
  } finally {db.close()}
})

it('undoes an unopened Scene without charging the destination twice',async()=>{
  const {ledger,db,issue}=await zoneFixture()
  try {
    const before=ledger.history('local').find(row=>row.action==='whisper')!.checkpointId
    await issue('fork',{sourceCheckpointId:before})
    const entry=await issue('enterScene',{room:'bedroom'})
    const cancel=await ledger.returnBeforeEntry({...entry.snapshot,expectedCheckpointId:entry.snapshot.checkpointId,
      action:'returnBeforeEntry',payload:{openingAction:'openScene'},clientRequestId:randomUUID()})
    expect(cancel.snapshot.checkpointId).toBe(before)
    expect(cancel.snapshot.activeZone).toBeNull()
    const again=await issue('enterScene',{room:'bedroom'})
    expect(again.snapshot.view).toEqual(entry.snapshot.view)
  } finally {db.close()}
})
