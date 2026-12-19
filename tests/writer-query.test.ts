import {randomUUID} from 'node:crypto'
import {it,expect} from 'vitest'
import {writerQuestion} from '../packages/protocol/src/state-vfs'
import {hearingFixture} from './hearing-fixture'
import {modelSamples} from './hearing/server'
import {mockModels,response} from '../packages/server/src/model-fixture.test-support'
import {streamedWriter} from '../packages/server/src/writer-stream'
import {directoryDelta,projectChange,type Line} from '../packages/server/src/timeline'
import type {Model} from '../packages/server/src/models'

const ask='<ask_gm>谁见过证人？</ask_gm>'
const text=(text:string)=>response([{type:'text',text}])
it('accepts only a single top-level request before delivery',()=>{
  expect(writerQuestion(ask,'direct')).toBe('谁见过证人？')
  expect(writerQuestion('<planning>'+ask+'</planning>'+ask,'planning')).toBe('谁见过证人？')
  expect(writerQuestion('<think>'+ask+'</think><beat>…</beat>','direct')).toBeUndefined()
  expect(writerQuestion('「'+ask+'」','planning')).toBeUndefined()
  for (const bad of [ask+ask,ask+'<beat/>','<scene>'+ask,'<ask_gm> ','<ask_gm> </ask_gm>','<planning/> '+ask])
    expect(()=>writerQuestion(bad,'planning')).toThrow()
  expect(()=>writerQuestion('<planning>…</planning>'+ask,'direct')).toThrow()
  expect(()=>writerQuestion(ask)).toThrow()
})

it('stops on a split closing tag and only aborts the provider child',async()=>{
  const parent=new AbortController()
  let child:AbortSignal|undefined
  const model={doStream({abortSignal}:{abortSignal:AbortSignal}){
    child=abortSignal
    return {stream:new ReadableStream({start(controller){
      for (const delta of ['<planning>'+ask,'</planning><ask_','gm>谁见过证人？</a','sk_gm>'])
        controller.enqueue({type:'text-delta',id:'1',delta})
    }})}
  }} as unknown as Model
  const result=await streamedWriter(model,{prompt:[],abortSignal:parent.signal},'planning','')
  expect(result.finishReason.raw).toBe('ask_gm')
  expect(child?.aborted).toBe(true)
  expect(parent.signal.aborted).toBe(false)
})

it.each(['native','text_compat'] as const)('resumes a paper and a verified rewrite without replaying either via %s',async transport=>{
  let calls=0,checks=0,delegations=0
  const models=mockModels(async args=>{
    if (!args.tools && JSON.stringify(args.prompt).includes('只读查证')) {
      checks++
      expect(JSON.stringify(args.prompt)).toContain('质询')
      if (checks===1) throw Error('查证中断')
      return text('{"status":"verified","sources":[1]}')
    }
    delegations++
    const input=JSON.stringify(modelSamples.gm.question.input)
    return transport==='native'
      ? response([{type:'tool-call',toolName:'run_writer',toolCallId:randomUUID(),input}])
      : text('<tool_call name="run_writer">'+input+'</tool_call>')
  },async args=>{
    calls++
    if (calls===1) {
      expect(JSON.stringify(args.prompt)).toContain('有人见过证人')
      return text('<planning>缺证词</planning>'+ask)
    }
    expect(JSON.stringify(args.prompt)).toContain('甲见过证人')
    expect(JSON.stringify(args.prompt)).not.toContain('有人见过证人')
    expect(JSON.stringify(args.prompt)).not.toContain(ask)
    if (calls===2) throw Error('重写中断')
    return text('甲在哪里？')
  },transport)
  const {ledger,issue,dispose,view}=await hearingFixture({models})
  try {
    const agent=ledger.extension.agent!
    const project=agent.projectWriter
    agent.searchMemory=(_s,_e,_a,_c,q)=>[{
      id:'file',startTurn:q ? 2 : 1,text:q ? '甲见过证人' : '有人见过证人',reasons:['test'],
    }]
    agent.projectWriter=(...args)=>{
      const draft=project(...args)
      return {...draft,askGM:'planning',preset:{...draft.preset,assistantPrefill:undefined},
        decode:raw=>draft.decode('证词：'+raw)}
    }
    ledger.mount('local','ask')
    await issue('convene')
    const original=view().checkpointId
    const failed=await issue('question').catch(e=>e)
    const resume=()=>ledger.replayExecution({...view(),expectedCheckpointId:original,clientRequestId:randomUUID(),
      attempt:ledger.journal.recovery(failed.executionId)!.attempt},failed.executionId,'resume')
    expect(checks).toBe(1)
    await expect(resume()).rejects.toBeDefined()
    expect(checks).toBe(2)
    expect(view().checkpointId).toBe(original)
    await resume()
    expect([delegations,checks,calls]).toEqual([1,2,3])
    expect(ledger.history('local')[0].presentation.pages).toHaveLength(1)
    expect(view().activeZone?.zoneTurn).toBe(1)
  } finally {await dispose()}
})

it('keeps a direct call on its own lane until a legal question, rejects repeated questions, and resumes the rewrite',async()=>{
  let checks=0
  const drafts=['法官发问',ask+'<beat/>',ask,ask,'需要进一步核实。']
  const models=mockModels(async args=>{
    if (args.tools?.length) return response([{type:'tool-call',toolName:'run_writer',toolCallId:randomUUID(),
      input:JSON.stringify(modelSamples.gm.question.input)}])
    checks++
    return text('{"status":"unknown","sources":[]}')
  },async args=>{
    if (drafts.length===1) expect(JSON.stringify(args.prompt)).toContain('未找到依据')
    return text(drafts.shift()!)
  })
  const {ledger,issue,dispose,view}=await hearingFixture({models})
  try {
    const agent=ledger.extension.agent!
    const original=agent.projectWriter
    agent.projectWriter=(...args)=>{
      const draft=original(...args)
      return {...draft,askGM:'direct',preset:{...draft.preset,assistantPrefill:undefined},
        decode:raw=>draft.decode('证词：'+raw)}
    }
    ledger.mount('local','direct')
    await issue('convene')
    await issue('question')
    const head=view().checkpointId
    await expect(issue('answer')).rejects.toBeDefined()
    expect(checks).toBe(0)
    const failed=await issue('answer').catch(error=>error)
    expect(checks).toBe(1)
    expect(view().checkpointId).toBe(head)
    const point=ledger.journal.recovery(failed.executionId)!
    await ledger.replayExecution({...view(),expectedCheckpointId:head,clientRequestId:randomUUID(),
      attempt:point.attempt},failed.executionId,'resume')
    expect(checks).toBe(1)
    expect(drafts).toHaveLength(0)
    expect(ledger.journal.events(failed.executionId).filter(e=>e.kind==='writer_result')).toHaveLength(1)
  } finally {await dispose()}
})

it('keeps atomic arrays, nulls and deletions and reconstructs directory changes only on the current branch',()=>{
  const ref={op:'update',path:'/case'}
  expect(projectChange({...ref,payload:{before:{a:2,b:3,c:[]},after:{a:null,c:[1]}}}))
    .toEqual({...ref,set:{a:null,c:[1]},unset:['b']})
  const line:Line={anchor:'a',baseline:'{}',turns:[],refs:[]}
  const first=directoryDelta(line)
  expect(first.send('paths',['a','b'])).toEqual(['a','b'])
  line.turns.push({id:'x',turn:{prompt:'{}',calls:[],contextHashes:{},directories:first.baseline}})
  const sibling=directoryDelta(line)
  expect(sibling.send('paths',['a','c'])).toEqual(['c'])
  expect(sibling.removed.paths).toEqual(['b'])
  expect(directoryDelta(line).send('paths',['a','b'])).toBeUndefined()
  expect(directoryDelta({...line,turns:[]}).send('paths',['b'])).toEqual(['b'])
})
