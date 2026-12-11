import {expect,it} from 'vitest'
import {executionEvent, z} from '../packages/protocol/src/index'
import {groupZones} from '../packages/workbench/src/zones'
import {makeTurns} from '../packages/workbench/src/stream'
import {sceneProposal,zoneFixture} from './zone-fixture'

it.each([false,true])('publishes one branch-local recap when confirmation comes first: %s',async confirmFirst=>{
  let release!:()=>void
  const gate=new Promise<void>(resolve=>{release=resolve})
  const {ledger,db,issue,inspector}=await zoneFixture({},()=>gate)
  try {
    const close=await issue('respondDining',{pick:{kind:'close'}})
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
      expect(groups().main.map(t=>t.action)).toEqual(['whisper','openDining'])
    }
    release()
    await expect.poll(submit).toBeDefined()
    if(!confirmFirst) {
      pendingHead=submit()!.checkpointId
      expect(submit()!.presentation.recap).toBeUndefined()
      expect((await confirm()).receipt.floorId).toBeNull()
    }
    const published = submit()!.presentation
    expect(published.recap).toEqual({
      title:sceneProposal.title, overview:sceneProposal.overview,
      episodes:[sceneProposal.episodes[0],{...sceneProposal.episodes[1],endTurn:3}],
    })
    expect(published.recapSource).toMatchObject({tool:'commit_scene_settlement',arguments:sceneProposal,
      guard:{auditLog:['focusStar · 焦点未点亮'],settlement:{reinforce:['light']},episodes:[
        {id:'cup',startTurn:1,endTurn:1},{id:'rain',startTurn:2,endTurn:3},
      ]},
    })
    const before=ledger.view('local')
    const browse=await issue('openDiningWeb')
    expect(browse.receipt.floorId).toBeNull()
    expect(browse.receipt.checkpointId).not.toBe(before.checkpointId)
    const {main,zones}=groups()
    expect(main.map(t=>t.action)).toEqual(['whisper','openDining'])
    expect(Array.from(zones.values())[0].episodes.map(t=>[t.start,t.end])).toEqual([[1,1],[2,3]])
    expect(ledger.history('local').filter(f=>f.action==='commit_scene_settlement')).toHaveLength(1)
    expect(ledger.history('local').map(f=>f.action)).not.toEqual(expect.arrayContaining(['completeScene']))
    expect(db.prepare("SELECT count(*) AS n FROM floors WHERE action IN ('prologueSeen','openDiningWeb','completeScene')").get()?.n).toBe(0)
    if(!confirmFirst) {
      await issue('fork',{sourceCheckpointId:pendingHead})
      expect(submit()?.presentation.recap).toBeUndefined()
      expect((await confirm()).receipt.floorId).toBeNull()
      expect(submit()?.presentation.recap).toEqual(published.recap)
      expect(submit()?.presentation.recapSource).toEqual(published.recapSource)
      await issue('openDiningWeb')
    }
    const season=await issue('finishDiningSeason')
    expect(season.receipt.floorId).toBeTruthy()
    expect(groups().main.at(-1)?.action).toBe('finishDiningSeason')
    expect(groups().main.at(-1)?.floor?.presentation.recap).toMatchObject({
      title:'季末总结',overview:expect.stringContaining('再听听杯沿和窗上的雨声。'),
    })
    expect(z.object({chamber:z.object({snapshots:z.array(z.unknown())})}).parse(ledger.view('local').view).chamber.snapshots).toHaveLength(1)

    const old = JSON.stringify({quote:'旧版留影',note:'旧版小结',changes:['信物 · 白瓷杯']})
    const settlementFloor = submit()!
    db.prepare(`UPDATE floors SET presentation=json_set(json_remove(presentation,'$.result.recap'),
      '$.result.tracks',json_extract(presentation,'$.result.recap.episodes')) WHERE id=?`).run(settlementFloor.id)
    if (confirmFirst) {
      db.prepare("UPDATE floors SET presentation=json_set(presentation,'$.result.sceneRecap',json(?)) WHERE id=?").run(old,settlementFloor.id)
    } else {
      db.prepare(`UPDATE executions SET receipt=json_set(json_remove(receipt,'$.result.recap'),'$.result.sceneRecap',json(?))
        WHERE json_extract(receipt,'$.result.settlementFloorId')=?`).run(old,settlementFloor.id)
    }
    expect(submit()?.presentation.recap?.overview).toContain('旧版留影')
    expect(submit()?.presentation.recap?.episodes.every(episode=>!episode.summary)).toBe(true)
    expect(submit()?.presentation.recapSource).toEqual(published.recapSource)
  } finally {release();db.close()}
})

it('keeps the published local recap when a pending GM settlement subsequently fails',async()=>{
  let release!:()=>void
  const gate=new Promise<void>(resolve=>{release=resolve})
  const {ledger,db,issue}=await zoneFixture({},async()=>{await gate;throw Error('本地模拟结算失败')})
  try {
    const close=await issue('respondDining',{pick:{kind:'close'}})
    const payload={decisionId:close.receipt.clientRequestId}
    await issue('completeScene',payload)
    await issue('finishDiningNotesLocally',payload)
    release()
    await expect.poll(()=>ledger.executions('local',ledger.view('local').branchId)
      .find(row=>row.clientRequestId==='background/'+payload.decisionId)?.status).toBe('failed')
    expect(ledger.pendingError('local')).toBeUndefined()
    expect(ledger.history('local').filter(floor=>floor.presentation.recap)).toHaveLength(1)
    expect(z.object({chamber:z.object({phase:z.string(),snapshots:z.array(z.unknown())})}).parse(ledger.view('local').view).chamber)
      .toMatchObject({phase:'settle',snapshots:[expect.any(Object)]})
  } finally {release();db.close()}
})
