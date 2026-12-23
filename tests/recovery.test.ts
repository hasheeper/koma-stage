import {randomUUID} from 'node:crypto'
import {expect,it,vi} from 'vitest'
import type {ExecutionEvent} from '../packages/protocol/src/index'
import {api} from '../packages/server/src/http'
import {packageRevisions} from '../packages/server/src/recovery'
import {Ledger} from '../packages/server/src/ledger'
import {mockModels,response} from '../packages/server/src/model-fixture.test-support'
import {hearingFixture} from './hearing-fixture'
import {modelSamples} from './hearing/server'

const text=(text:string)=>response([{type:'text',text}])
const call=(toolName:string,input:unknown)=>({
  type:'tool-call' as const,toolName,toolCallId:randomUUID(),input:JSON.stringify(input),
})
const delegate=()=>call('run_writer',modelSamples.gm.question.input)
const note=()=>call('note',{text:'证人就座'})
const post=(body:unknown)=>({method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})

it('resumes a stopped native group without calling an earlier tool or the GM again',async()=>{
  const gm=vi.fn(async()=>response([note(),delegate()]))
  const writer=vi.fn(async()=>text('证人在哪里？'))
  const {ledger,issue,dispose,view}=await hearingFixture({models:mockModels(gm,writer)})
  try {
    ledger.mount('local','stop')
    await issue('convene')
    const stop=(event:ExecutionEvent)=>{
      if (event.kind==='tool_result') ledger.cancel(view(),event.executionId)
    }
    ledger.journal.observers.add(stop)
    const failed=await issue('question').catch(error=>error)
    ledger.journal.observers.delete(stop)
    expect(failed.code).toBe('CANCELLED')
    const point=ledger.journal.recovery(failed.executionId)!
    expect(point.phase).toBe('gm')
    const scope={...view(),expectedCheckpointId:view().checkpointId,clientRequestId:randomUUID()}
    const resumed=await ledger.replayExecution(scope,failed.executionId,'resume')
    expect(resumed.receipt?.executionId).toBe(failed.executionId)
    expect(ledger.readCheckpoint(view().checkpointId)).toMatchObject({zone:{injections:[{turn:1,text:'证人就座'}]}})
    expect(gm).toHaveBeenCalledOnce()
    expect(writer).toHaveBeenCalledOnce()
  } finally {await dispose()}
})

it.each([false,true])('recovers pending settlement after confirmation, package changed: %s',async changed=>{
  let calls=0
  let started!:()=>void,fail!:()=>void
  const ready=new Promise<void>(resolve=>{started=resolve})
  const gate=new Promise<void>(resolve=>{fail=resolve})
  const models=mockModels(async()=>{
    switch (++calls) {
      case 1:return response([delegate()])
      case 2:return response([call('inspect_state',{paths:['/case/admitted']})])
      case 3:started();await gate;throw Error('归档中断')
      default:return response([call('file_record',{admit:true})])
    }
  },async()=>text('证人在哪里？'))
  const {ledger,issue,dispose,view}=await hearingFixture({models})
  try {
    const agent=ledger.extension.agent!
    const dispatch=agent.dispatch
    agent.dispatch=(s,event)=>event.action==='file'
      ? {lane:'agent',task:'归档',tools:['inspect_state','file_record'],stopAfter:'file_record',maxSteps:2}
      : dispatch(s,event)
    ledger.mount('local','court')
    await issue('convene')
    await issue('question')
    const close=await issue('answer')
    await ready
    await issue('sign',{docket:close.receipt.facts!.closes!})
    fail()
    await expect.poll(()=>ledger.pendingError('local')).toBe(close.receipt.facts!.closes)
    const failed=ledger.pendingFailure(view())!.executionId!
    if (changed) {
      packageRevisions.set(ledger.extension,'next-build')
      ledger.mount('local','updated')
      await expect.poll(()=>ledger.pendingError('local')).toBe(close.receipt.facts!.closes)
      expect(ledger.journal.events(failed).at(-1)?.data).toMatchObject({recoveryMismatch:true})
      ledger.mount('local','remounted')
      expect(ledger.pendingError('local')).toBe(close.receipt.facts!.closes)
      expect(calls).toBe(3)
    }
    const scope={...view(),expectedCheckpointId:view().checkpointId,clientRequestId:randomUUID()}
    await ledger.replayExecution(scope,failed,changed?'retry':'resume')
    await expect.poll(()=>view().view).toMatchObject({admitted:true})
    expect(calls).toBe(4)
    expect(ledger.history('local').filter(row=>row.action==='file')).toHaveLength(1)
    expect(ledger.recentEpisodes('local')).toHaveLength(1)
  } finally {fail();await dispose()}
})

it.each(['native','text_compat'] as const)('resumes GM then Writer across attempts and remount with %s',async transport=>{
  let gm=0,writes=0
  let interrupted:unknown
  const models=mockModels(async args=>{
    gm++
    if (gm===2) {
      interrupted=args.prompt
      return text('Error 429: {"error":{"code":429,"message":"Request rate limit exceeded"}}')
    }
    if (gm>2) {
      expect(JSON.stringify(args.prompt)).toContain('证人就座')
      expect(args.prompt).toEqual(interrupted)
    }
    const tool=gm===1 ? note() : delegate()
    return transport==='native' ? response([tool]) : text('<tool_call name="'+tool.toolName+'">'+tool.input)
  },async()=>{
    if (++writes===1) throw Error('中断委派')
    return text('证人在哪里？')
  },transport)
  const {ledger,issue,info,dispose,db}=await hearingFixture({models})
  try {
    const calls=vi.spyOn(ledger.extension.agent!.tools.note,'execute')
    ledger.mount('local','start')
    const {snapshot}=await issue('convene')
    const command={...snapshot,expectedCheckpointId:snapshot.checkpointId,action:'question',payload:{},clientRequestId:randomUUID()}
    const game=api(ledger,info,'/surface','local',false)
    const failed=await (await game.request('/api/command',post(command))).json()
    expect(failed.kind).toBe('rate_limit')
    expect(failed.recovery).toMatchObject({phase:'gm',attempt:1})
    expect([gm,writes]).toEqual([2,0])
    const resume={...command,recovery:{...failed.recovery,mode:'resume'}}
    const second=await (await game.request('/api/command',post(resume))).json()
    expect(second.recovery).toMatchObject({phase:'writer',executionId:failed.executionId})
    expect([gm,writes]).toEqual([3,1])
    expect((await game.request('/api/command',post(resume))).status).toBe(409)
    expect(ledger.history('local')).toHaveLength(1)
    const restarted=new Ledger(db,ledger.extension,info.release,models)
    const current=restarted.mount('local','second')
    const retry={...current,expectedCheckpointId:current.checkpointId,clientRequestId:randomUUID(),attempt:second.recovery.attempt}
    const run=()=>restarted.replayExecution(retry,failed.executionId,'resume')
    const [a,b]=await Promise.all([run(),run()])
    expect(a.receipt).toMatchObject({executionId:failed.executionId,clientRequestId:command.clientRequestId})
    expect(b.receipt).toEqual({...a.receipt,replayed:true})
    expect((await run()).receipt).toEqual(b.receipt)
    expect(calls).toHaveBeenCalledOnce()
    expect([gm,writes]).toEqual([3,2])
    expect(restarted.readCheckpoint(a.snapshot.checkpointId)).toMatchObject({zone:{injections:[{turn:1,text:'证人就座'}]}})
    expect(restarted.journal.recovery(failed.executionId)).toBeUndefined()
    expect(restarted.history('local')).toHaveLength(2)
    const events=restarted.journal.events(failed.executionId)
    expect(events.filter(e=>e.kind==='model_start')).toHaveLength(5)
    expect(events.filter(e=>e.kind==='tool_result')).toHaveLength(2)
  } finally {await dispose()}
})

it.each(['resume','retry'] as const)('discards a failed repair and resends the complete Writer prompt via %s',async mode=>{
  let gm=0,writes=0,repairs=0
  const prompts:unknown[]=[]
  const models=mockModels(async()=>{
    gm++
    return response([note(),delegate()])
  },async args=>{
    if (JSON.stringify(args.prompt).includes('仅修复')) {
      repairs++
      throw Error('修复中断')
    }
    writes++
    prompts.push(args.prompt)
    return text(writes===1 ? '坏稿' : '证词：已重写')
  })
  const {ledger,issue,info,dispose,view}=await hearingFixture({models})
  try {
    const agent=ledger.extension.agent!
    const project=agent.projectWriter
    agent.projectWriter=(...args)=>{
      const preset=project(...args)
      return {...preset,decode(raw){
        if (raw.includes('坏稿')) throw Error('格式错误')
        return preset.decode(raw)
      }}
    }
    const calls=vi.spyOn(agent.tools.note,'execute')
    ledger.mount('local','start')
    await issue('convene')
    const host=api(ledger,info,'/surface','local')
    const scope={...view(),expectedCheckpointId:view().checkpointId}
    const command={...scope,action:'question',clientRequestId:randomUUID(),payload:{}}
    const failed=await (await host.request('/api/command',post(command))).json()
    expect(failed.recovery.phase).toBe('writer')
    const replay=await host.request('/api/executions/'+failed.executionId+'/replay',
      post({...scope,clientRequestId:randomUUID(),operation:mode,attempt:failed.recovery.attempt}))
    expect(replay.status).toBe(200)
    expect([gm,writes,repairs]).toEqual(mode==='resume' ? [1,2,1] : [2,2,1])
    expect(prompts[1]).toEqual(prompts[0])
    expect(calls).toHaveBeenCalledTimes(gm)
    expect(ledger.journal.recovery(failed.executionId)).toBeUndefined()
    const floor=ledger.history('local')[0]
    expect(floor.presentation.pages[0]).toMatchObject({fullRaw:'证词：已重写',repairSeqs:[]})
    expect(floor.presentation.pages[0].draft).toBeUndefined()
    expect(floor.receipt.clientRequestId===command.clientRequestId).toBe(mode==='resume')
  } finally {await dispose()}
})
