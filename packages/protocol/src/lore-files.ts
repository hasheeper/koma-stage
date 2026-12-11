import {existsSync,readFileSync,readdirSync} from 'node:fs'
import {basename,join} from 'node:path'
import {z} from 'zod'
import {bookManifest,loreCatalog,loreDefinition,type LoreDefinition} from './lorebook'
import {parse as parseYaml} from 'yaml'

const files=(dir:string)=>readdirSync(dir,{withFileTypes:true}).filter(f=>!f.name.startsWith('.')).sort((a,b)=>a.name.localeCompare(b.name,'zh-Hans-CN'))
function notes(dir:string,path:string[]=[]):LoreDefinition[] {
  return files(dir).flatMap(f=>{
    const file=join(dir,f.name)
    if(f.isDirectory()) return notes(file,[...path,f.name.normalize()])
    if(!f.isFile() || !f.name.endsWith('.md')) return []
    try {
      const source=readFileSync(file,'utf8').replace(/^\uFEFF/,'').replaceAll('\r\n','\n')
      const front=/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(source)
      if(!front) throw Error('缺少 Markdown frontmatter')
      const meta=z.record(z.string(),z.unknown()).parse(parseYaml(front[1],{maxAliasCount:0}))
      const body=source.slice(front[0].length).trim(), stem=basename(f.name,'.md').normalize()
      return [loreDefinition.parse({id:stem,title:stem,...meta,folderPath:path,body})]
    } catch(cause) {throw Error(file+' · '+(cause instanceof Error?cause.message:String(cause)),{cause})}
  })
}
const order=(a:{order?:number},b:{order?:number})=>(a.order ?? Infinity)-(b.order ?? Infinity)
export function readLoreBooks(root?:string,auxiliaryRoot?:string) {
  const books=[root,auxiliaryRoot].flatMap((dir,i)=>!dir || !existsSync(dir)?[]:files(dir).flatMap(f=>{
    if(!f.isDirectory()) return []
    const bookDir=join(dir,f.name), file=join(bookDir,'book.json')
    if(!existsSync(file)) return []
    const book=bookManifest.parse(JSON.parse(readFileSync(file,'utf8')))
    if(i===1 && book.scope!=='auxiliary') throw Error(file+' · 外挂书须声明 auxiliary')
    return [{...book,entries:notes(bookDir).sort(order)}]
  }))
  const config=auxiliaryRoot && join(auxiliaryRoot,'mounts.json')
  if(config && existsSync(config)) {
    const enabled=z.record(z.string(),z.boolean()).parse(JSON.parse(readFileSync(config,'utf8')))
    for(const book of books) if(Object.hasOwn(enabled,book.bookId)) book.enabled=enabled[book.bookId]
  }
  return loreCatalog.parse(books.sort((a,b)=>Number(b.scope==='primary')-Number(a.scope==='primary') || order(a,b)))
}
