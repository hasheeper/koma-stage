import {describe,it,expect} from 'vitest'
import {compileWriterPreset,restoreWriterText,type WriterAssembly,type SequenceNode} from './preset'
const relative={kind:'sequence'} as const
const text=(id:string,placement:SequenceNode['placement']=relative):SequenceNode=>({id,title:id,role:'system',kind:'text',text:id,placement})
const marker=(id:Extract<SequenceNode,{kind:'marker'}>['marker'],role:SequenceNode['role']='system'):SequenceNode=>
  ({id,title:id,kind:'marker',marker:id,role,placement:relative})
const fixture=():WriterAssembly=>({
  preset:{schemaVersion:1,presetId:'room',codecRef:'scene',separator:'+',sequence:[
    text('S1'),marker('output_protocol'),marker('world_lore_before','user'),marker('chat_history'),
    text('N',{kind:'in_chat',depth:1,order:0}),text('Z',{kind:'user_suffix'}),text('P')]},
  slots:{},loreBooks:[{bookId:'primary',name:'Book',scope:'primary',entries:[{id:'w',title:'World',folderPath:[],activation:'constant',active:true,reason:'常驻',content:'W',slot:'world_lore_before'}]}],format:'S2',input:'Q',
  history:[{role:'user',content:'H'},{role:'assistant',content:'R'}],
})
const inspect=(a:WriterAssembly,protocol?:string)=>compileWriterPreset(a,protocol).messages.map(m=>m.role[0]+':'+m.content)
describe('native Writer assembly',()=>{
  it.each([
    ['none',['s:S1','s:S2','u:W','u:H','s:N','a:R','u:Q+Z','s:P']],
    ['merge_adjacent_role',['s:S1+S2','u:W+H','s:N','a:R','u:Q+Z','s:P']],
    ['system_then_user',['s:S1+S2','u:W+H+N+R+Q+Z+P']],
    ['single_user',['u:S1+S2+W+H+N+R+Q+Z+P']],
  ] as const)('compiles %s in source order',(policy,golden)=>{
    const a=fixture();a.preset.mergePolicy=policy
    expect(inspect(a)).toEqual(golden)
    expect(compileWriterPreset(a).entries.map(e=>e.id)).toEqual(['S1','output_protocol','world_lore_before','chat_history/0','N','chat_history/1','$current','Z','P'])
  })
  it.each(['none','merge_adjacent_role','system_then_user','single_user'] as const)('omits inactive and absent slots without inserting separators under %s',policy=>{
    const a=fixture()
    a.preset.mergePolicy=policy
    const first=a.loreBooks![0]
    const enabled=first.entries[0]
    first.entries.push({...enabled,id:'quiet',active:false,reason:'没有记录'})
    a.loreBooks!.push({bookId:'aux',name:'附录',scope:'auxiliary',entries:[
      {...enabled,active:true,content:'V'}, {...enabled,id:'late',slot:'world_lore_after',active:true,content:'OMITTED'},
    ]})
    const entries=compileWriterPreset(a).entries.find(e=>e.marker==='world_lore_before')!.items!
    expect(entries.map(item=>[item.bookId,item.entryId])).toEqual([['primary','w'],['aux','w']])
    const comparable=fixture()
    comparable.preset.mergePolicy=policy
    const expanded=inspect(a).join('|')
    expect(expanded).not.toMatch(/OMITTED|没有记录|\+\+/)
    expect(expanded.replace(policy==='none'?'u:W|u:V':'W+V',policy==='none'?'u:W':'W')).toBe(inspect(comparable).join('|'))
  })
  it.each(['none','merge_adjacent_role'] as const)('maps Google and joins adjacent user messages after %s',policy=>{
    const a=fixture();a.preset.mergePolicy=policy;a.preset.assistantPrefill='<planning>\n'
    expect(inspect(a,'google')).toEqual([...(policy==='none'?['s:S1','s:S2']:['s:S1+S2']),'u:W+H+N','a:R','u:Q+Z+P','a:<planning>\n'])
  })
  it('keeps historical speaker boundaries when wrapping and falls back without a system prefix',()=>{
    const a=fixture();a.preset.sequence=a.preset.sequence.slice(2);a.preset.mergePolicy='system_then_user'
    a.preset.wrappers={assistant:{prefix:'[',suffix:']'}}
    expect(inspect(a)).toEqual(['u:W+S2+H+N+[R]+Q+Z+P'])
  })
  it('clamps depth, orders ties and retains post-history assistant and user segments',()=>{
    const a=fixture();a.preset.sequence=[marker('chat_history'),text('x',{kind:'in_chat',depth:4,order:2}),
      text('y',{kind:'in_chat',depth:2,order:1}),text('z',{kind:'in_chat',depth:2,order:1}),
      {...text('a'),role:'assistant'},{...text('b'),role:'user'}]
    expect(inspect(a)).toEqual(['s:S2','s:y','s:z','s:x','u:H','a:R','u:Q','a:a','u:b'])
    expect(compileWriterPreset(a).entries.find(e=>e.id==='x')?.effectiveDepth).toBe(2)
  })
  it('permits absent optional slots, preserves input and codec exactly once',()=>{
    const a=fixture();a.preset.sequence=[marker('world_lore_after'),marker('output_protocol'),marker('output_protocol')]
    expect(inspect(a)).toEqual(['s:S2','u:Q'])
    expect(compileWriterPreset(a).entries[0].items).toEqual([])
  })
  it('supplies a missing codec and puts the current input last without leaking unselected history',()=>{
    const a=fixture();a.preset.sequence=[];a.preset.assistantPrefill='\n'
    expect(inspect(a)).toEqual(['s:S2','u:Q','a:\n'])
  })
  it('restores a continuation and leaves an echoed prefix and its whitespace byte-identical',()=>{
    const p='<planning>\n'
    expect(restoreWriterText('a</planning>',p)).toBe(p+'a</planning>')
    expect(restoreWriterText(' \n<planning>a</planning>',p)).toBe(' \n<planning>a</planning>')
    expect(restoreWriterText('reply')).toBe('reply')
  })
})
