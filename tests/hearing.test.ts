import {surfaceActivity} from '../packages/protocol/src/index'
import {api} from '../packages/server/src/http'
import {randomUUID} from 'node:crypto'
import {expect,it} from 'vitest'
import {hearingFixture} from './hearing-fixture'
import {modelSamples} from './hearing/server'
import {currentTask,mockModels,response} from '../packages/server/src/model-fixture.test-support'
import {makeTurns} from '../packages/workbench/src/stream'
import {groupZones} from '../packages/workbench/src/zones'
import {workingMemory} from '../packages/server/src/working-memory'
import {partitionEpisodes} from '../packages/protocol/src/zone'
import type {ZoneState} from '../packages/protocol/src/index'

const native=(toolName:string,input:unknown)=>response([{type:'tool-call',toolName,toolCallId:randomUUID(),input:JSON.stringify(input)}])
const text=(text:string)=>response([{type:'text',text}])

async function delayedHearing() {
  let release!:()=>void
  const gate=new Promise<void>(resolve=>{release=resolve})
  const models=mockModels(async args=>{
    const task=currentTask(args).event.action as 'file'|'question'
    if (task==='file') await gate
    const {tool,input}=modelSamples.gm[task]
    return native(tool,input)
  },async()=>text('我在码头。'))
  return {...await hearingFixture({models}),release}
}

it.each([true,false])('binds a custom decision on the current lineage, player first: %s',async first=>{
  const {ledger,issue,view,inspector,dispose,release}=await delayedHearing()
  try {
    ledger.mount('local','court')
    const entry=await issue('convene')
    expect(entry.snapshot.activeZone?.zoneId).toBe(entry.receipt.floorId)
    const opening=await issue('question')
    const close=await issue('answer')
    const docket=close.receipt.facts!.closes!
    expect(docket).not.toEqual(close.receipt.clientRequestId)
    expect(view().activeZone).toBeNull()
    const history=()=>ledger.history('local')
    const file=()=>history().find(row=>row.action==='file')
    const confirm=()=>issue('sign',{docket})
    if (first) {
      expect((await confirm()).receipt.facts?.settlement).toMatchObject({pending:true,side:'confirm'})
      expect(file()).toBeUndefined()
      release()
    } else {
      release()
      await expect.poll(file).toBeDefined()
      expect(file()?.presentation.recap).toBeUndefined()
      expect(ledger.recentEpisodes('local')).toHaveLength(0)
      const sign=await confirm()
      expect(sign.receipt.facts?.settlement).toMatchObject({pending:false,side:'confirm',sourceFloorId:file()!.id})
      expect(sign.receipt.floorId).toBeNull()
    }
    await expect.poll(()=>view().view).toMatchObject({admitted:true})
    const head=view().checkpointId
    await expect(confirm()).rejects.toThrow()
    expect(view().checkpointId).toBe(head)
    expect(file()?.presentation.recap?.title).toBe('证言记录')
    expect(file()?.presentation.appliedChanges?.[0].changes).toEqual([{path:'/case/admitted',op:'update'}])
    const [episode]=ledger.recentEpisodes('local')
    expect(ledger.readEpisode('local',episode.episodeId)).toMatchObject({
      gmFloorId:file()!.id,zoneId:entry.receipt.floorId,startFloorId:opening.receipt.floorId,endFloorId:close.receipt.floorId,
    })
    const visible=inspector.stream!.actions
    for (const mask of [[],...visible.map(action=>visible.filter(a=>a!==action))]) {
      const hidden={...inspector,stream:{...inspector.stream!,actions:mask}}
      const rows=makeTurns(history(),new Map(),view(),hidden)
      expect(rows.every(row=>mask.includes(row.action))).toBe(true)
      expect(view().checkpointId).toBe(head)
      expect(ledger.readEpisode('local',episode.episodeId)?.gmFloorId).toBe(file()!.id)
    }
    const turns=makeTurns(history(),new Map(),view(),inspector)
    const zone=groupZones(turns).zones.get(entry.receipt.floorId!)!
    expect(zone.settlement?.floor?.id).toBe(file()!.id)
    expect(zone.turns.at(-1)).toMatchObject({question:'请证人回答',closes:docket})
    expect(history().map(f=>f.action)).toEqual(['file','answer','question','convene'])
    await issue('fork',{sourceCheckpointId:opening.receipt.checkpointId})
    expect(ledger.readEpisode('local',episode.episodeId)).toBeUndefined()
    expect(view().activeZone).toEqual(opening.snapshot.activeZone)
    expect(view().view).toMatchObject({admitted:false})
    await issue('switch',{branchId:close.snapshot.branchId})
    expect(view().checkpointId).toBe(head)
    expect(ledger.recentEpisodes('local')).toHaveLength(1)
  } finally {release();await dispose()}
})

it('keeps compaction private, isolates a reservation on fork and waits for the second receipt',async()=>{
  const {ledger,info,view,issue,dispose,release}=await delayedHearing()
  try {
    ledger.mount('local','court')
    await issue('convene')
    const {snapshot}=await issue('question')
    const read=()=>ledger.inspectContext(view(),view().checkpointId)!
    const play=api(ledger,info,'/surface','local',false)
    const denied=await play.request('/api/inspection/compact',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({...snapshot,action:'schedule'})})
    expect(denied.status).toBe(409)
    expect(read().queued).toBe(false)
    expect(()=>ledger.manageContext(snapshot,snapshot.checkpointId,'start')).toThrow()
    ledger.manageContext(snapshot,snapshot.checkpointId,'schedule')
    await issue('fork',{sourceCheckpointId:snapshot.checkpointId})
    expect(read().queued).toBe(false)
    const {receipt}=await issue('answer')
    await issue('sign',{docket:receipt.facts!.closes!})
    expect(read()).toMatchObject({open:true,archives:[]})
    ledger.manageContext(view(),view().checkpointId,'schedule')
    expect(read().queued).toBe(true)
    release()
    await expect.poll(()=>read().archives).toHaveLength(1)
    expect(read()).toMatchObject({queued:false,open:false,archives:[{reason:'manual',id:view().checkpointId}]})
  } finally {release();await dispose()}
})

it('rolls back a missing zone or settlement record even when the entire facts field is omitted',async()=>{
  const {ledger,issue,view,dispose}=await hearingFixture()
  try {
    const start=ledger.mount('local','trial')
    const apply=ledger.extension.apply
    let omit='convene'
    ledger.extension.apply=(...args)=>{
      const outcome=apply(...args)
      if (args[1]===omit) delete outcome.facts
      return outcome
    }
    await expect(issue('convene')).rejects.toThrow()
    expect(view().checkpointId).toBe(start.checkpointId)
    omit='sign'
    await issue('convene')
    await issue('question')
    const {receipt}=await issue('answer')
    await expect.poll(()=>ledger.history('local')[0].action).toBe('file')
    const pending=view().checkpointId
    await expect(issue('sign',{docket:receipt.facts!.closes!})).rejects.toThrow()
    expect(view().checkpointId).toBe(pending)
    expect(ledger.history('local')[0].presentation.recap).toBeUndefined()
    expect(ledger.recentEpisodes('local')).toHaveLength(0)
  } finally {await dispose()}
})

it.each([false,true])('checks the GM join against the actual confirmation receipt, player first: %s',async first=>{
  const {ledger,issue,view,dispose,release}=await delayedHearing()
  try {
    ledger.mount('local','trial')
    const apply=ledger.extension.apply
    ledger.extension.apply=(...args)=>{
      const outcome=apply(...args)
      if (outcome.facts?.settlement?.side==='submit') {
        outcome.facts.settlement.pending=first
        outcome.sceneJoined=!first
      }
      return outcome
    }
    await issue('convene')
    await issue('question')
    const {receipt}=await issue('answer')
    const docket=receipt.facts!.closes!
    if (first) await issue('sign',{docket})
    const pending=view().checkpointId
    release()
    await expect.poll(()=>ledger.pendingError('local')).toBe(docket)
    expect(view().checkpointId).toBe(pending)
    expect(ledger.history('local').some(f=>f.action==='file')).toBe(false)
    expect(ledger.recentEpisodes('local')).toHaveLength(0)
  } finally {release();await dispose()}
})

it.each(['native','text_compat'] as const)('keeps scoped Lens, custom writer arguments and notes atomic via %s',async transport=>{
  let calls=0, writes=0
  let mode='select'
  const models=mockModels(async args=>{
    const prompt=JSON.stringify(args.prompt)
    expect(prompt).toContain('审判长')
    expect(prompt).not.toMatch(/星线脉络|露缇/)
    const [name,input]=([
      ['note',{text:'证人就座'}],
      ['curate_scene_context',{entries:[{target:'path',id:'/case/admitted',mode}]}],
      ['run_writer',modelSamples.gm.question.input],
    ] as const)[calls++%3]
    return transport==='native' ? native(name,input) : text('<tool_call name="'+name+'">'+JSON.stringify(input)+'</tool_call>')
  },async()=>{ writes++;return text('当时你在哪里？') },transport)
  const {ledger,issue,view,db,dispose}=await hearingFixture({models})
  try {
    ledger.mount('local','court')
    const entry=await issue('convene')
    const read=()=>ledger.readCheckpoint(view().checkpointId) as {zone:ZoneState}
    for (mode of ['select','emphasize','de_emphasize','suppress']) {
      const start=view()
      const command={...start,action:'question',payload:{},clientRequestId:randomUUID(),expectedCheckpointId:start.checkpointId}
      const {receipt}=await ledger.execute(command)
      expect((await ledger.execute(command)).receipt).toEqual({...receipt,replayed:true})
      expect(read().zone).toMatchObject({injections:[{turn:1,text:'证人就座'}],lens:[{mode}]})
      const page=ledger.history('local')[0].presentation.pages[0]
      expect(page).toMatchObject({rawText:'当时你在哪里？',fullRaw:'证词：当时你在哪里？'})
      const event={...command,action:'question'}
      const memory=workingMemory(db,view().checkpointId,ledger.extension.agent!,event)
      expect(memory.tools.curate_scene_context.execute(read(),{entries:[{mode,target:'path',id:'/unavailable'}]},event).value)
        .toEqual({accepted:false,unavailable:'/unavailable'})
      await issue('fork',{sourceCheckpointId:entry.snapshot.checkpointId})
      expect(read().zone.lens).toBeUndefined()
      expect(read().zone.injections).toEqual([])
    }
    expect(writes).toBe(4)
    const {prepareLens,...readonly}=ledger.extension.agent!
    const readonlyTools=workingMemory(db,view().checkpointId,readonly,{action:'question',payload:{},clientRequestId:'r'}).tools
    expect(readonlyTools.curate_scene_context).toBeUndefined()
  } finally {await dispose()}
})

it('withdraws an unopened zone, rerolls without display permissions and rejects inconsistent turns',async()=>{
  const {ledger,issue,view,inspector,dispose}=await hearingFixture({vocabulary:false})
  try {
    const start=ledger.mount('local','trial')
    const scope=()=>({...view(),expectedCheckpointId:view().checkpointId,clientRequestId:randomUUID()})
    const apply=ledger.extension.apply
    ledger.extension.apply=(...args)=>{
      const outcome=apply(...args)
      if (outcome.facts?.zone) outcome.facts.zone.zoneTurn=5
      return outcome
    }
    await expect(issue('convene')).rejects.toThrow()
    expect(view().checkpointId).toBe(start.checkpointId)
    ledger.extension.apply=apply
    await issue('convene')
    await ledger.returnBeforeEntry({...scope(),action:'returnBeforeEntry',payload:{openingAction:'question'}})
    expect(view().checkpointId).toBe(start.checkpointId)
    expect(view().branchId).toBe(start.branchId)
    await issue('convene')
    await issue('question')
    const first=await issue('answer')
    await expect.poll(()=>view().view).toMatchObject({docket:first.receipt.facts?.closes})
    await expect.poll(()=>ledger.history('local')[0].action).toBe('file')
    const fork=await issue('fork',{sourceCheckpointId:first.snapshot.checkpointId})
    expect(inspector.actions).toEqual({})
    const reroll=await ledger.replayExecution(scope(),first.receipt.executionId,'reroll')
    expect(reroll.snapshot.branchId).toBe(fork.snapshot.branchId)
    expect(reroll.snapshot.branches).toEqual(fork.snapshot.branches)
    expect(reroll.receipt?.facts?.closes).not.toEqual(first.receipt.facts?.closes)
    await expect.poll(()=>ledger.history('local')[0].action).toBe('file')
  } finally {await dispose()}
})

it('repairs out-of-order ranges without editing the GM proposal',()=>{
  const parts=[{id:'b',startTurn:3,endTurn:8},{id:'a',startTurn:2,endTurn:7}]
  expect(partitionEpisodes(parts,3)).toEqual([{id:'a',startTurn:1,endTurn:2},{id:'b',startTurn:3,endTurn:3}])
  expect(parts[0].endTurn).toBe(8)
  expect(()=>partitionEpisodes([parts[0],parts[0]],3)).toThrow()
})

async function playStream(host: ReturnType<typeof api>) {
  const reader = (await host.request('/api/events')).body!.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  return {
    async next() {
      while (!buffer.includes('\n\n')) {
        const chunk = await reader.read()
        if (chunk.done) throw Error('SSE closed early')
        buffer += chunk.value
      }
      const end = buffer.indexOf('\n\n')
      const lines = buffer.slice(0, end).split('\n')
      buffer = buffer.slice(end + 2)
      const event = lines.find(line => line.startsWith('event: '))!.slice(7)
      const data = JSON.parse(lines.find(line => line.startsWith('data: '))!.slice(6))
      if (event === 'view') return 'view'
      expect(event).toBe('activity')
      const step = surfaceActivity.parse(data)
      expect(step.clientRequestId).toBe('player-response')
      return step.key + '/' + step.phase
    },
    close: () => reader.cancel(),
  }
}

it.each(['native', 'text_compat'] as const)('play SSE follows %s tools across reconnects without changing commits', async toolTransport => {
  for (const publicSteps of [false,true]) {
    let release!:()=>void
    const gate=new Promise<void>(resolve=>{release=resolve})
    let steps=0, writes=0
    const models=mockModels(async()=>{
      const {tool,input}=++steps===1 ? {tool:'note',input:{text:'证人就座'}} : modelSamples.gm.question
      return toolTransport==='native' ? native(tool,input) : text('<tool_call name="'+tool+'">'+JSON.stringify(input)+'</tool_call>')
    },async()=>{writes++; await gate; return text('当时你在哪里？')},toolTransport)
    const {ledger,info,db,dispose,issue}=await hearingFixture({models})
    if (!publicSteps) ledger.extension.publicActivity=undefined
    ledger.mount('local','sse')
    const {snapshot}=await issue('convene')
    const host=api(ledger,info,'/surface','local',false)
    const submit=()=>host.request('/api/command',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({...snapshot,action:'question',clientRequestId:'player-response',payload:{},expectedCheckpointId:snapshot.checkpointId})})
    let stream = await playStream(host)
    try {
      expect(await stream.next()).toBe('view')
      const submitted = submit()
      if (publicSteps) {
        for (const step of ['review/start','review/complete','record/start','record/complete','speak/start'])
          expect(await stream.next()).toBe(step)
        await stream.close()
        stream = await playStream(host)
        expect(await stream.next()).toBe('view')
      }
      release()
      expect((await submitted).status).toBe(200)
      if (publicSteps) {
        expect(await stream.next()).toBe('speak/response')
        expect(await stream.next()).toBe('speak/complete')
      }
      expect(await stream.next()).toBe('view')
      expect((await (await submit()).json()).receipt.replayed).toBe(true)
      expect([steps,writes]).toEqual([2, 1])
      expect(db.prepare('SELECT count(*) n FROM checkpoints').get()?.n).toBe(3)
      expect(ledger.history('local')).toHaveLength(2)
    } finally {
      release()
      await stream.close()
      await dispose()
    }
  }
})

it('rolls back staged notes on cancellation',async()=>{
  let entered!:()=>void,release!:()=>void
  const ready=new Promise<void>(resolve=>{entered=resolve})
  const gate=new Promise<void>(resolve=>{release=resolve})
  let step=0
  const models=mockModels(async()=>{
    if (!step++) return native('note',{text:'不得落盘'})
    entered()
    await gate
    return native('run_writer',modelSamples.gm.question.input)
  },async()=>text('迟到的回答'))
  const {ledger,issue,dispose,view}=await hearingFixture({models})
  try {
    ledger.mount('local','cancel')
    const first=await issue('convene')
    const pending=issue('question')
    await ready
    const row=ledger.executions('local',view().branchId).find(e=>e.status==='running')!
    expect(ledger.cancel(view(),row.id)).toBe(true)
    release()
    await expect(pending).rejects.toThrow()
    expect(view().checkpointId).toBe(first.snapshot.checkpointId)
    expect(ledger.history('local')).toHaveLength(1)
    expect(ledger.readCheckpoint(view().checkpointId)).toMatchObject({zone:{injections:[]}})
  } finally {release();await dispose()}
})
