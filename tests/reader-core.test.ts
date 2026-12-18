import {expect,it} from 'vitest'
import {compactGroups, type Turn} from '../packages/workbench/src/stream'
import {deckRows} from '../packages/workbench/src/stage-deck'
import {presetSections} from '../packages/workbench/src/preset-tree'
import {compileWriterPreset,type SequenceNode} from '../packages/protocol/src/preset'

it('joins only consecutive compact replies on the same branch',() => {
  const whisper = {id:'brief',branch:'original',compact:'short'} as Turn
  const scene = {...whisper,compact:undefined}
  const other = {...whisper,id:'other',branch:'fork'}
  expect(compactGroups([whisper,{...whisper,id:'next'},scene,whisper,other]).map(g=>g.items.length)).toEqual([2,1,1,1])
})

it('keeps a player reply accessible after an automatic event using the same compact preset',()=>{
  const greeting = {id:'event',action:'announce',branch:'main',compact:'short'} as Turn
  const reply = {...greeting,id:'input',action:'respond',origin:{method:'free_text' as const}}
  const next = {...reply,id:'next'}
  const groups = compactGroups([greeting,reply,next])
  expect(groups.map(g=>g.items.map(t=>t.id))).toEqual([['event'],['input','next']])
  expect(compactGroups([reply,next],new Set(['next']))).toHaveLength(2)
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
  const turn={events:[]} as unknown as Turn
  const page={toolCallId:'writer',blocks:[],entries}
  const sections=presetSections(deckRows(turn,page).order)
  expect(sections.map(s=>[s.id,s.rows.map(r=>r.title)])).toEqual([
    ['before',['前']],['history',['第 1 轮','第 2 轮','注入','第 2 轮','末尾','当轮输入']],['after',['演出格式']],
  ])
  expect(sections[1].rows.flatMap(r=>r.children?.map(c=>c.text) ?? [])).toEqual(['Q1','A1','Q2','A2'])
  expect(sections[1].rows.at(-1)?.mounts?.map(r=>r.title)).toEqual(['尾锚一','尾锚二'])
})
