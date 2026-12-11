import {expect,it} from 'vitest'
import {compileWriterPreset,loreCatalog,type WriterAssembly,type LoreBook} from '@koma/protocol'
import {snapshotLore} from './lore-library'

it('freezes only mounted bodies, preserves whitespace and keeps inactive static notes outside snapshots',()=>{
  const info={id:'e',title:'同名笔记',folderPath:['海岸'],activation:'constant' as const,slot:'world_lore_before' as const}
  const notes:LoreBook[]=[
    {bookId:'a',name:'主书',scope:'primary',entries:[{...info,active:true,content:'  潮声。\n',reason:'在场'}]},
    {bookId:'b',name:'辅书',scope:'auxiliary',entries:[{...info,active:true,slot:'world_lore_after',content:'只能在书库回读。',reason:'在场'}]},
  ]
  const catalog=loreCatalog.parse(notes.map(b=>({...b,entries:b.entries.map(e=>({id:e.id,title:e.title,folderPath:e.folderPath,slot:e.slot,activation:e.activation,body:e.active?e.content:''}))})))
  const input:WriterAssembly={preset:{schemaVersion:1,presetId:'test',codecRef:'plain',sequence:[
    {kind:'marker',marker:'world_lore_before',id:'lore',title:'前',role:'user',placement:{kind:'sequence'}}]},
    input:'在吗？',history:[],slots:{},format:'正文',loreBooks:notes}
  const {entries,messages}=compileWriterPreset(input)
  const {loreBooks}=snapshotLore(notes,entries,catalog)
  expect(loreBooks![0].entries[0]).toHaveProperty('content',messages[0].content)
  expect(messages[0].content).toBe('  潮声。\n')
  expect(loreBooks![1].entries[0]).toMatchObject({active:false,staticReadable:true,reason:'本预设未挂载此插槽'})
  expect(JSON.stringify([loreBooks,messages])).not.toContain('只能在书库回读')
})
it('validates book identity, per-book entry IDs and GM discovery hints at declaration time',()=>{
  const e={id:'e',body:'海风。',title:'海风',folderPath:[],activation:'gm',slot:'world_lore_after'}
  const main={bookId:'main',name:'主书',scope:'primary',entries:[{...e,when:'船离港'}]}
  expect(loreCatalog.safeParse([]).success).toBe(true)
  expect(loreCatalog.safeParse([main,{...main,scope:'auxiliary',bookId:'aux'}]).success).toBe(true)
  for(const shelves of [[{...main,scope:'auxiliary'}],[main,main],[{...main,entries:[e]}],[{...main,entries:[...main.entries,...main.entries]}]])
    expect(loreCatalog.safeParse(shelves).success).toBe(false)
})
