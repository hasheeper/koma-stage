import {afterAll,beforeAll,expect,it} from 'vitest'
import {executionEvent} from '../packages/protocol/src/index'
import {zoneFixture} from './zone-fixture'
import {compactGroups,makeTurns,object, type Turn} from '../packages/workbench/src/stream'
import {groupZones} from '../packages/workbench/src/zones'
import {deckRows,rowSize} from '../packages/workbench/src/stage-deck'
import {presetSections,presetHeader} from '../packages/workbench/src/preset-tree'
import {compileWriterPreset,type SequenceNode} from '../packages/protocol/src/preset'
import {writerMessages} from '../packages/workbench/src/writer-evidence'
import {turnProcess} from '../packages/workbench/src/turn-process'

let fixture:Awaited<ReturnType<typeof zoneFixture>>, turns:Turn[]
beforeAll(async () => {
  fixture = await zoneFixture()
  turns = makeTurns(fixture.ledger.history('local'),new Map(),fixture.ledger.view('local'),fixture.inspector)
})
afterAll(() => fixture?.db.close())

it('keeps a stale retry that arrived after the adopted turn in its audit only',()=>{
  const adopted=turns.find(t=>t.action==='respondDining')!
  const input=adopted.events.find(event=>event.kind==='running')!
  const running=executionEvent.parse({...input,executionId:'late-retry',clientRequestId:'late-request',at:adopted.time+1000})
  const failed=executionEvent.parse({...running,seq:2,kind:'failed',data:{code:'HEAD_STALE'}})
  const records=new Map([[running.executionId,[running,failed]]])
  const displayed=makeTurns(fixture.ledger.history('local'),records,fixture.ledger.view('local'),fixture.inspector)
  expect(displayed.filter(turn=>turn.action==='respondDining').map(turn=>turn.id)).toEqual([adopted.id])
  expect(displayed.find(turn=>turn.id===adopted.id)?.priorFailures?.[0].events.at(-1)).toEqual(failed)
})

it('reads native placement directly even without an event stream; requests and repairs stay separate',()=>{
  const turn=turns.find(t=>t.zone?.zoneTurn===2)!,page=turn.pages[0]
  const rows=deckRows({...turn,events:[]},page)
  const world=rows.order.filter(r=>r.kind==='world')
  expect(world.flatMap(r=>r.children)).toEqual(rows.lore)
  expect(world.reduce((n,r)=>n+rowSize(r),0)).toBe(rows.lore.reduce((n,r)=>n+Array.from(r.text).length,0))
  expect(rows.order.find(r=>r.kind==='note')?.tag).toBe('@D1 · GM场记')
  expect(rows.order.find(r=>r.kind==='history')?.excerpt).toBe('第 1 轮')
  expect(rows.order.at(-3)?.mounts?.[0]).toMatchObject({title:'本轮尾锚',tag:'@D0 · USER'})
  expect(rows.order.at(-2)).toMatchObject({title:'两步思维链（法语思考 + 角色演绎规划）',tag:'SYS'})
  expect(rows.order.at(-1)).toMatchObject({title:'本轮收束',tag:'SYS'})
  const request=turn.events.find(e=>e.seq===page.contextSeq)!
  expect(writerMessages(turn,page,'writer')).toEqual(object(request.data).messages)
  expect(writerMessages(turn,page,'repair')).toHaveLength(2)
  expect(turnProcess(turn,true).map(i=>i.type)).toEqual(['note','repair'])
  const retry=turn.events.find(e=>e.kind==='model_start' && object(e.data).role==='repair')!
  expect(turnProcess({...turn,events:[...turn.events,{...retry,seq:99}]},true)).toHaveLength(2)
  const opening=turns.find(t=>t.zone?.zoneTurn===1)!, first=opening.pages[0]
  expect(writerMessages(opening,first,'writer').map(m=>m.role)).toEqual(['user','assistant'])
  const entry=first.entries!.find(e=>e.kind==='text')!
  const copied={...entry,id:'another',title:'同文新条目'}
  expect(deckRows(opening,{...first,entries:[entry,copied]}).order.map(r=>r.title)).toEqual([entry.title,copied.title])
})

it('reads an older floor without native entries, selecting one Writer request among transport retries',()=>{
  const turn=turns.find(t=>t.zone?.zoneTurn===2)!, page={...turn.pages[0],entries:undefined,contextSeq:undefined}
  const layer=(id:string,role:'system'|'user',placement:string)=>({id,label:id,template:id,role,placement,enabled:true})
  const deck={layers:[layer('base','system','system-prefix'),layer('insert','user','{"fromTail":2}'),
    layer('tail a','user','current-user-suffix'),layer('tail b','user','current-user-suffix')],
    lore:[],injections:[{turn:1,text:'note'},{turn:2,text:'note'}]}
  const messages=[['system','base'],['assistant','first'],['user','insert'],['user','second'],['system','note'],
    ['system','note'],['assistant','third'],['user','now\n\ntail a\n\ntail b']].map(([role,content])=>({role,content}))
  const start=turn.events.find(e=>e.kind==='model_start' && object(e.data).role==='writer')!
  const trace=executionEvent.parse({...start,data:{...object(start.data),messages}})
  const old={...turn,events:[start,trace,{...trace,seq:100,data:{...object(trace.data),role:'repair'}}]}
  expect(writerMessages(old,page,'writer')).toEqual(messages)
  expect(presetHeader(old,page,fixture.inspector.presets).hasRequest).toBe(true)
  const result=deckRows(old,{...page,deck}).order
  expect(result.map(r=>r.kind)).toEqual(['prompt','history','prompt','history','note','note','history','current'])
  expect(result.map(r=>r.tag).filter(t=>t?.startsWith('@'))).toEqual(['@D2 · USER','@D1 · GM场记','@D1 · GM场记'])
  expect(result.at(-1)?.text).toBe('now')
  expect(result.at(-1)?.mounts?.map(r=>r.text)).toEqual(['tail a','tail b'])
  expect(deckRows({...old,events:[]},page).order).toEqual([])
})

it('joins only consecutive compact replies on the same branch',() => {
  const whisper = turns.find(t=>t.compact)!
  const scene = turns.find(t=>t.zone?.zoneTurn===1)!
  const other = {...whisper,id:'other',branch:'fork'}
  expect(compactGroups([whisper,{...whisper,id:'next'},scene,whisper,other]).map(g=>g.items.length)).toEqual([2,1,1,1])
})

it('anchors a published settlement track to a committed turn in the same scene lineage',() => {
  const last = turns.find(t=>t.zone?.zoneTurn===2)!
  const opening = turns.find(t=>t.zone?.zoneTurn===1)!
  const track = {zoneId:last.zone!.zoneId,subEpisodeId:'rain',startTurn:1,endTurn:2,title:'听雨'}
  const receipt:Turn = {...last,id:'settled',zone:undefined,summary:[],pages:[],
    outputs:[{scope:'agent',json:{subEpisodes:[track,{...track,subEpisodeId:'other',zoneId:'elsewhere'}]}}]}
  expect(groupZones([...turns,receipt]).zones.get(track.zoneId)?.episodes).toEqual([
    {id:'rain',start:1,end:2,turnId:opening.id,title:'听雨'},
  ])
  expect(groupZones([...turns,{...receipt,floor:undefined}]).zones.get(track.zoneId)?.episodes).toEqual([])
  expect(groupZones([...turns.filter(t=>t!==last),receipt]).zones.get(track.zoneId)?.episodes).toEqual([])
})
it('keeps depth insertions between the correct history messages, suffixes under the input and independent output protocol after it',()=>{
  const sequence={kind:'sequence'} as const
  const item=(id:string,placement:SequenceNode['placement']):SequenceNode=>({id,title:id,kind:'text',role:'system',placement,text:id})
  const {entries}=compileWriterPreset({preset:{schemaVersion:1,presetId:'edit',codecRef:'plain',sequence:[
    item('前',sequence),{id:'empty',title:'空槽',kind:'marker',marker:'world_lore_before',role:'user',placement:sequence},
    {id:'h',title:'对话历史',kind:'marker',marker:'chat_history',role:'user',placement:sequence},
    item('注入',{kind:'in_chat',depth:1,order:0}),item('末尾',{kind:'in_chat',depth:0,order:1}),
    item('尾锚一',{kind:'user_suffix'}),item('尾锚二',{kind:'user_suffix'}),
    {id:'codec',title:'演出格式',kind:'marker',marker:'output_protocol',role:'system',placement:sequence}
  ]},slots:{},history:[{role:'user',content:'Q1',turn:1},{role:'assistant',content:'A1',turn:1},{role:'user',content:'Q2',turn:2},
    {role:'assistant',content:'A2',turn:2}],format:'格式',input:'现在'})
  const turn=turns.find(t=>t.zone?.zoneTurn===2)!
  const page={...turn.pages[0],entries}
  const sections=presetSections(deckRows(turn,page).order)
  expect(sections.map(s=>[s.id,s.rows.map(r=>r.title)])).toEqual([
    ['before',['前']],['history',['第 1 轮','第 2 轮','注入','第 2 轮','末尾','当轮输入']],['after',['演出格式']],
  ])
  expect(sections[1].rows.flatMap(r=>r.children?.map(c=>c.text) ?? [])).toEqual(['Q1','A1','Q2','A2'])
  expect(sections[1].rows.at(-1)?.mounts?.map(r=>r.title)).toEqual(['尾锚一','尾锚二'])
  const header=presetHeader(turn,page,fixture.inspector.presets)
  expect(header).toEqual({title:'餐厨续演',policy:'分段',hasRequest:true})
  expect(presetHeader({...turn,events:[]},page,fixture.inspector.presets)).toEqual({...header,policy:undefined,hasRequest:false})
})
