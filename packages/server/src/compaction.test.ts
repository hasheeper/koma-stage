import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterEach, expect, it } from 'vitest'
import { MockLanguageModelV3 } from 'ai/test'
import { defineKomaApp, z, type Json } from '@koma/protocol'
import { compactionPrompt, extractMemo } from './compaction'
import { database } from './database'
import { Ledger } from './ledger'
import { modelRunner, type Binding } from './models'
import { response } from './model-fixture.test-support'
import { loadLine, readRecord } from './timeline'

const memo=(n:number)=>`<memo>
【阶段全局与态势】
交接第${n}次。
【关键脉络与演变】
- [1] 已发出申请。
【已确立的认知与已收束事项】
无
【待承接事项】
- [1] 等待答复。
【归档落点】
申请刚交出。
</memo>`
const opened:ReturnType<typeof database>[]=[]
afterEach(()=>{for (const db of opened.splice(0)) db.close()})

it('keeps RFC and runtime identical and rejects partial, fabricated or malformed handoffs',()=>{
  const rfc=readFileSync('docs/memory-microkernel-rfc.md','utf8')
  expect(rfc).toContain(compactionPrompt)
  expect(extractMemo(memo(1),'stop',1)).toContain('等待答复')
  for (const invalid of [memo(1).slice(0,-2),'前言'+memo(1),memo(1)+memo(1),
    memo(1).replace('[1]','[2]'),memo(1).replace('[1]',''),memo(1).replace('归档落点','进展')])
    expect(()=>extractMemo(invalid,'stop',1)).toThrow()
  expect(()=>extractMemo(memo(1),'length',1)).toThrow()
  const cited = memo(1).replace('[1] 已发出申请。','已发出申请。[1]')
  expect(extractMemo(cited,'stop',1)).toContain('已发出申请。[1]')
  const missing = cited.replace('等待答复。','等待答复。\n- 另有一项。')
  expect(()=>extractMemo(missing,'stop',1)).toThrow('【待承接事项】第 2 条缺少来源编号')
})

type Request=Parameters<MockLanguageModelV3['doGenerate']>[0]
function fixture(transport:'native'|'text_compat', failFirst:boolean|'length'=false, hold?:Promise<void>,
  capacity: Pick<Binding,'contextWindow'|'maxOutputTokens'> = {contextWindow:24000,maxOutputTokens:5000}) {
  const db=database(':memory:')
  opened.push(db)
  const calls:Request[]=[], compact:Request[]=[]
  const app=defineKomaApp({
    appId:'handoff',state:z.object({count:z.number()}),initial:()=>({count:0}),
    projectView:s=>s,
    describePlayer:(_s,e)=>typeof e.payload==='string' ? {text:e.payload,playerOrigin:{method:'free_text'}} : undefined,
    agent:{
      skill:'static',
      stateVfs:({count})=>[{path:'/count',tier:'persistent',visibility:'public',persist:()=>count,read:{0:()=>count}}],
      tools:{lookup:{
        schema:z.strictObject({}),description:'lookup',
        execute:()=>({value:'结果'.repeat(2300)}),
      },deliver:{
        schema:z.strictObject({}),description:'deliver',
        execute:(_s,_input,event)=>({value:'delivered',mutation:{action:event.action,payload:event.payload}}),
      }},
      projectContext:({count})=>({count}),
      projectWriter:()=>{throw Error('unexpected Writer')},
      dispatch:(_s,event)=>event.action==='turn' ?
        {lane:'agent',tools:event.payload==='查阅' ? ['lookup','deliver'] : ['deliver'],stopAfter:'deliver',task:'task',maxSteps:2} : {lane:'reducer'},
    },
    apply:({count},action)=>({state:{count:count+1},result:null,sceneJoined:action==='joined',runStart:action==='newRun'}),
  })
  const binding={model:'test',provider:'openai-compatible' as const,toolTransport:transport,...capacity}
  const runner=modelRunner({gm:binding,writer:binding},(_b,_role,preset)=>new MockLanguageModelV3({doGenerate:async args=>{
    if (preset==='compaction') {
      compact.push(args)
      if (hold) await hold
      if (failFirst==='length' && compact.length===1) {
        const truncated=response([{type:'text',text:'<memo>截断'}])
        truncated.usage.outputTokens={total:8192,reasoning:7670,text:522}
        truncated.finishReason={unified:'length',raw:'length'}
        return truncated
      }
      const text=failFirst && compact.length===1 ? '<memo>截断' : memo(compact.length)
      return response([{type:'text',text}])
    }
    calls.push(args)
    const toolName=calls.length===2 && JSON.stringify(args.prompt.at(-1)).includes('查阅') ? 'lookup' : 'deliver'
    if (transport==='native') return response([{type:'tool-call',toolName,input:'{}',toolCallId:randomUUID()}])
    return response([{type:'text',text:'<tool_call name="'+toolName+'">{}'}])
  }}))
  const ledger=new Ledger(db,app,'1',runner)
  const root=ledger.mount('s','m').checkpointId
  const issue=(action:string,payload:Json={})=>{
    const s=ledger.view('s')
    return ledger.execute({...s,action,payload,expectedCheckpointId:s.checkpointId,clientRequestId:randomUUID()})
  }
  const summaries=()=>db.prepare('SELECT * FROM summaries ORDER BY rowid').all()
  return {calls,compact,ledger,db,app,issue,summaries,root}
}

it.each(['native','text_compat'] as const)('replays a frozen prefix, compacts at the join and isolates sources with %s',async transport=>{
  const {calls,compact,ledger,db,app,issue,summaries,root}=fixture(transport,false,undefined,{contextWindow:55000,maxOutputTokens:5000})
  const large='原话'.repeat(22000)
  await issue('turn',large)
  const {receipt}=await issue('half')
  expect(compact).toHaveLength(0)
  const joined=await issue('joined')
  await expect.poll(()=>summaries().length).toBe(1)
  expect(compact).toHaveLength(1)
  const request=compact[0]
  expect(JSON.stringify(request.prompt)).toContain(large)
  if (transport==='native') {
    expect(request.tools).toEqual(calls[0].tools)
    expect(request.toolChoice).toEqual({type:'none'})
    expect(request.prompt.slice(0,calls[0].prompt.length)).toEqual(calls[0].prompt)
    expect(JSON.stringify(request.prompt.at(-1))).toContain('新增记录索引')
  } else {
    expect(request.tools).toBeUndefined()
    expect(request.prompt[0].content).toBe(compactionPrompt)
    expect(JSON.stringify(request.prompt)).not.toContain('<tool_call')
  }
  const cut=joined.receipt.checkpointId
  expect(summaries()[0]).toMatchObject({coveredThroughCheckpointId:cut,perspectiveScope:'gm'})
  expect(readRecord(db,cut,app.agent!,1)).toMatchObject({player:{text:large}})
  expect(readRecord(db,receipt.checkpointId,app.agent!,1)).toEqual({found:false})
  await issue('turn','新的输入')
  expect(JSON.stringify(calls[1].prompt)).not.toContain(large)
  expect(JSON.stringify(calls[1].prompt[1]).slice(0,300)).toContain('交接第1次')
  const checkpoint=ledger.mount('s','again').checkpointId
  await issue('turn','另一个输入')
  expect(calls[2].prompt.slice(0,calls[1].prompt.length)).toEqual(calls[1].prompt)
  expect(calls[2].tools).toEqual(calls[1].tools)
  await issue('fork',{sourceCheckpointId:checkpoint})
  await issue('turn','分叉')
  expect(calls[3].prompt.slice(0,-1)).toEqual(calls[2].prompt.slice(0,-1))
  await issue('fork',{sourceCheckpointId:root})
  await issue('turn','回到开头')
  expect(JSON.stringify(calls[4].prompt)).not.toContain('交接第1次')
  await issue('newRun')
  await issue('turn','新周目')
  expect(JSON.stringify(calls[5].prompt)).not.toContain('回到开头')
})

it('keeps the old anchor on failure, retries only the handoff and carries refs through three cuts',async()=>{
  const {issue,compact,summaries,db,root}=fixture('text_compat',true)
  const large='旧'.repeat(16200)
  await issue('turn',large)
  const {receipt}=await issue('joined')
  await expect.poll(()=>db.prepare("SELECT count(*) AS n FROM execution_events WHERE kind='compaction'").get()?.n).toBe(1)
  expect(summaries()).toHaveLength(0)
  expect(loadLine(db,receipt.checkpointId).anchor).toBe(root)
  for (let i=0;i<2;i++) {
    await issue('turn',large)
    await issue('joined')
    await expect.poll(()=>summaries().length).toBe(i+2)
  }
  expect(compact).toHaveLength(4)
  expect(JSON.stringify(compact[3].prompt)).toContain('交接第3次')
  expect(db.prepare('SELECT count(*) AS n FROM gm_joins').get()?.n).toBe(3)
})

it.each(['native','text_compat'] as const)('counts the new GM input and tool results before each %s send',async transport=>{
  for (const input of ['新'.repeat(4700),'查阅']) {
    const {issue,ledger,calls,compact}=fixture(transport)
    await issue('turn','旧'.repeat(14000))
    const point=ledger.view('s')
    const {meter}=ledger.inspectContext(point,point.checkpointId)!
    expect(meter.limit).toBe(19000)
    expect(meter.total).toBeLessThan(0.9*meter.limit)
    expect(Object.values(meter.parts).reduce((sum,n)=>sum+n,0)).toBe(meter.total)
    await issue('turn',input)
    expect(compact).toHaveLength(1)
    expect(calls).toHaveLength(input==='查阅'?3:2)
    const sent=JSON.stringify(calls.at(-1)!.prompt)
    expect(sent).toContain('交接第1次')
    expect(sent).toContain(input)
    expect(sent).not.toContain('旧'.repeat(100))
    if (input==='查阅') expect(sent.split('结果'.repeat(2300))).toHaveLength(2)
  }
})

it('archives below threshold after an extra GM turn, retries independently and scopes the original record',async()=>{
  const {issue,ledger,db,calls,summaries,root}=fixture('native',true)
  await issue('joined')
  await issue('turn','季末新记录')
  const s=ledger.view('s'), head=s.checkpointId
  const inspect=()=>ledger.inspectContext(s,head)!
  const count=()=>db.prepare('SELECT count(*) AS n FROM checkpoints').get()!.n
  const n=count(), floors=ledger.history('s')
  expect(loadLine(db,head).join).toBeUndefined()
  expect(inspect().disabled).toBe('')
  ledger.manageContext(s,head,'start')
  ledger.manageContext(s,head,'start')
  await expect.poll(()=>inspect().failure).toBeTruthy()
  expect(inspect().anchor).toBe(root)
  ledger.manageContext(s,head,'start')
  await expect.poll(()=>inspect().archives).toHaveLength(1)
  expect(inspect().disabled).toBe('暂无新增记录')
  expect(inspect().failure).toBeUndefined()
  expect(calls).toHaveLength(1)
  expect(summaries()).toHaveLength(1)
  expect(count()).toBe(n)
  expect(ledger.history('s')).toEqual(floors)
  expect(ledger.inspectArchive(s,head,head).memo).toContain('交接第2次')
  const index=inspect().archives[0].count
  expect(ledger.inspectArchive(s,head,head,index).record).toMatchObject({player:{text:'季末新记录'}})
  await issue('newRun')
  const next=ledger.view('s')
  expect(ledger.inspectContext(next,next.checkpointId)?.archives).toEqual([])
  expect(()=>ledger.inspectArchive(next,next.checkpointId,head)).toThrow()
  expect(()=>ledger.manageContext(s,head,'start')).toThrow()
})

it.each(['native','text_compat'] as const)('keeps all records in one %s request on retry and honors the configured output',async transport=>{
  const {issue,ledger,compact,db,root}=fixture(transport,'length')
  await issue('turn','第一份材料')
  await issue('turn','第二份材料')
  const s=ledger.view('s'), head=s.checkpointId
  const inspect=()=>ledger.inspectContext(s,head)!
  ledger.manageContext(s,head,'start')
  await expect.poll(()=>inspect().failure).toContain('length')
  expect(compact).toHaveLength(1)
  expect(loadLine(db,head).anchor).toBe(root)
  ledger.manageContext(s,head,'start')
  await expect.poll(()=>inspect().archives).toHaveLength(1)
  expect(compact).toHaveLength(2)
  expect(compact.map(request=>request.maxOutputTokens)).toEqual([5000,5000])
  expect(compact[1].prompt).toEqual(compact[0].prompt)
  expect(JSON.stringify(compact[1].prompt)).toContain('第一份材料')
  expect(JSON.stringify(compact[1].prompt)).toContain('第二份材料')
  expect(loadLine(db,head).refs).toHaveLength(2)
  expect(ledger.view('s').checkpointId).toBe(head)
})

it('uses 250k for scheduling and only raises the output request on a length retry', async()=>{
  const {issue,ledger,compact,calls}=fixture('native','length',undefined,{})
  await issue('turn','旧'.repeat(186533))
  await issue('joined')
  const s=ledger.view('s'), head=s.checkpointId
  const inspect=()=>ledger.inspectContext(s,head)!
  expect(inspect().meter).toMatchObject({window:250000,limit:241808,output:8192,configured:false,sceneThreshold:217628,emergencyThreshold:229718})
  expect(compact).toHaveLength(0)
  expect(calls[0].maxOutputTokens).toBeUndefined()
  ledger.manageContext(s,head,'start')
  await expect.poll(()=>inspect().failure).toContain('length')
  expect(compact[0].maxOutputTokens).toBeUndefined()
  ledger.manageContext(s,head,'start')
  await expect.poll(()=>inspect().archives).toHaveLength(1)
  expect(compact).toHaveLength(2)
  expect(compact[1].maxOutputTokens).toBe(16384)
  expect(compact[1].prompt).toEqual(compact[0].prompt)
})

it('keeps the old anchor when all records together exceed a declared window',async()=>{
  const {issue,ledger,compact,root}=fixture('text_compat')
  await issue('later','甲'.repeat(11000))
  await issue('later','乙'.repeat(11000))
  const s=ledger.view('s'), head=s.checkpointId
  const inspect=()=>ledger.inspectContext(s,head)!
  ledger.manageContext(s,head,'start')
  await expect.poll(()=>inspect().failure).toContain('上下文窗口')
  expect(compact).toHaveLength(0)
  expect(inspect().anchor).toBe(root)
  expect(inspect().archives).toHaveLength(0)
})

it('keeps a declared output above a quarter window for single-record compaction',async()=>{
  const {issue,ledger,compact}=fixture('native',false,undefined,{contextWindow:24000,maxOutputTokens:9000})
  await issue('turn','一条材料')
  const s=ledger.view('s'), head=s.checkpointId
  ledger.manageContext(s,head,'start')
  await expect.poll(()=>ledger.inspectContext(s,head)!.archives).toHaveLength(1)
  expect(compact[0].maxOutputTokens).toBe(9000)
})

it('discards a late manual response after stopping its job',async()=>{
  let release!:()=>void
  const hold=new Promise<void>(resolve=>{release=resolve})
  const {issue,ledger,compact,summaries,root}=fixture('native',false,hold)
  await issue('turn','原记录')
  const s=ledger.view('s'), head=s.checkpointId
  const inspect=()=>ledger.inspectContext(s,head)!
  ledger.manageContext(s,head,'start')
  await expect.poll(()=>compact.length).toBe(1)
  const id=inspect().job!.id
  expect(()=>ledger.manageContext(s,head,'stop','other')).toThrow()
  ledger.manageContext(s,head,'stop',id)
  await expect.poll(()=>inspect().job).toBeUndefined()
  release()
  await new Promise(resolve=>setImmediate(resolve))
  expect(summaries()).toHaveLength(0)
  expect(inspect()).toMatchObject({anchor:root,disabled:''})
})

it('protects the active task at hard water without publishing a settlement',async()=>{
  const {issue,calls,db}=fixture('text_compat')
  await issue('turn','史'.repeat(17100))
  await issue('turn','待办')
  expect(JSON.stringify(calls[1].prompt)).toContain('待办')
  expect(JSON.stringify(calls[1].prompt[1]).slice(0,300)).toContain('交接第1次')
  expect(db.prepare('SELECT reason FROM gm_anchors ORDER BY rowid DESC LIMIT 1').get()?.reason).toBe('emergency')
  expect(db.prepare('SELECT count(*) AS n FROM episodes').get()?.n).toBe(0)
})

it('keeps a commit made during compression in the suffix, outside the frozen cut',async()=>{
  let release!:()=>void
  const hold=new Promise<void>(resolve=>{release=resolve})
  const {issue,compact,summaries,db,calls}=fixture('text_compat',false,hold)
  await issue('turn','旧'.repeat(16200))
  const joined=await issue('joined')
  await expect.poll(()=>compact.length).toBe(1)
  const later=await issue('later','压缩途中追加')
  expect(summaries()).toHaveLength(0)
  release()
  await issue('turn','下一步')
  const cut=joined.receipt.checkpointId
  const head=later.receipt.checkpointId
  expect(summaries()).toHaveLength(1)
  expect(summaries()[0].coveredThroughCheckpointId).toBe(cut)
  expect(compact).toHaveLength(1)
  expect(loadLine(db,head).refs.some(ref=>ref.checkpointId===head)).toBe(false)
  const suffix=JSON.stringify(calls.at(-1)!.prompt.at(-1))
  expect(suffix.split(head)).toHaveLength(2)
  expect(suffix).toContain('压缩途中追加')
  expect(suffix).not.toContain(cut)
})
