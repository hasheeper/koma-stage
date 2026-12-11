import type {LoreCatalog,LoreBook,LoreDefinition,LoreEntry} from './lorebook'

type Inputs=Record<string,unknown>
type Clean=(text:string,field?:string)=>string
const usable=(v:unknown):v is string=>typeof v==='string' && /[\p{L}\p{N}]/u.test(v)
const own=(object:Inputs,key:string)=>Object.hasOwn(object,key)?object[key]:undefined
const list=(v:unknown)=>Array.isArray(v)?v:[v]
function sourceText(e:LoreDefinition,fields:Inputs,clean:Clean) {
  return list(own(fields,e.sourceField!)).flatMap(row=>{
    const values:Inputs=typeof row==='string'?{value:row}:row && typeof row==='object' && !Array.isArray(row)?row:{}
    let present=false
    const text=clean(e.itemTemplate ?? '{{value}}').replace(/\{\{([^{}]+)\}\}/g,(_,key:string)=>{
      const raw=own(values,key.trim()), value=usable(raw)?clean(raw,e.sourceField):''
      if(usable(value)) present=true
      return value
    })
    return present?[text]:[]
  }).join(e.separator ?? '、')
}
export function projectLore(catalog:LoreCatalog,env:Inputs,fields:Inputs,
  lights:readonly {bookId:string;entryId:string;turn:number}[],clean:Clean):LoreBook[] {
  return catalog.map(({bookId,name,scope,enabled=true,entries})=>({bookId,name,scope,enabled,entries:entries.map((e):LoreEntry=>{
    const {id,title,folderPath,activation,slot}=e, info={id,title,folderPath,activation,slot}
    const light=activation==='gm' && lights.find(r=>r.bookId===bookId && r.entryId===id)
    const matches=Object.entries(e.match ?? {}).every(([k,expected])=>list(expected).some(x=>list(own(env,k)).includes(x)))
    const body=clean(e.body)
    if(enabled && matches && (activation!=='gm' || light)) {
      const value=e.sourceField?sourceText(e,fields,clean):''
      const rendered=body.includes('{{value}}')?body.replaceAll('{{value}}',()=>value):[body,value].filter(Boolean).join('\n')
      const content=e.sourceField?(value?rendered:''):body
      if(usable(content)) return {...info,active:true,content,reason:light?'本场第 '+light.turn+' 轮由导演点亮':e.reason ?? (activation==='constant'?'作品常驻设定':'本轮条件满足')}
    }
    return {...info,active:false,reason:enabled?(e.inactiveReason ?? '本轮未触发'):'本书已停用',
      ...(!e.sourceField && usable(body) && body===e.body && {staticReadable:true as const})}
  })}))
}
