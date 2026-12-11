import {gmLoreCandidates,loreCatalog,loreBook,type LoreCatalog,type LoreBook,type AssemblyEntry} from '@koma/protocol'
import {hash} from './database'

const libraries=new WeakMap<LoreCatalog,ReturnType<typeof indexCatalog>>()
const empty:LoreCatalog=[]
function indexCatalog(source:LoreCatalog) {
  const catalog=loreCatalog.parse(source)
  const texts=new Map(catalog.map(book=>[book.bookId,new Map(book.entries.flatMap(entry=>
    !entry.sourceField && entry.body ? [[entry.id,entry.body] as const] : []))]))
  return {revision:hash(JSON.stringify(catalog)),texts,candidates:gmLoreCandidates(catalog)}
}
export function loreLibrary(catalog:LoreCatalog=empty) {
  let result=libraries.get(catalog)
  if(!result) {result=indexCatalog(catalog);libraries.set(catalog,result)}
  return result
}

export function snapshotLore(books:LoreBook[]|undefined, entries:AssemblyEntry[], catalog:LoreCatalog|undefined) {
  if(!books) return {}
  const library=loreLibrary(catalog)
  const sent=new Map<string,Set<string>>()
  for(const entry of entries) for(const item of entry.items ?? []) {
    if(!item.bookId || !item.entryId) continue
    const ids=sent.get(item.bookId) ?? new Set<string>()
    ids.add(item.entryId)
    sent.set(item.bookId,ids)
  }
  const loreBooks=books.map(book=>loreBook.parse({...book,entries:book.entries.map(entry=>{
    if(!entry.active || sent.get(book.bookId)?.has(entry.id)) return entry
    const {content,...info}=entry
    return {...info,active:false,reason:entries.some(row=>row.marker===entry.slot)?'本轮没有可发送的正文':'本预设未挂载此插槽',
      staticReadable:library.texts.get(book.bookId)?.get(entry.id)===content || undefined}
  })}))
  return {loreBooks,loreRevision:library.revision}
}
