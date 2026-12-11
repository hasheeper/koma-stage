import { z } from 'zod'

const key = z.string().min(1)
export const loreRef = z.object({ bookId:key, entryId:key })
export const loreSlot = z.enum(['world_lore_before','world_lore_after'])
const entryInfo = z.object({
  id:key, title:key, folderPath:z.array(key), slot:loreSlot,
  activation:z.enum(['constant','conditional','gm']),
})
const bookInfo = z.object({ bookId:key, name:key, scope:z.enum(['primary','auxiliary']), enabled:z.boolean().optional() })
const scalar=z.union([z.string(),z.number(),z.boolean()])
export const loreDefinition = entryInfo.extend({
  body:z.string(), when:key.optional(), order:z.int().optional(),
  match:z.record(key,z.union([scalar,scalar.array()])).optional(), sourceField:key.optional(),
  itemTemplate:z.string().optional(), separator:z.string().optional(), reason:key.optional(), inactiveReason:key.optional(),
})
export const bookManifest=bookInfo.extend({order:z.int().optional()}).strict()
export type LoreDefinition = z.infer<typeof loreDefinition>
export const loreCatalog = bookInfo.extend({entries:loreDefinition.array()}).array().superRefine((books,ctx)=>{
  if(books.length && books.filter(b=>b.scope==='primary').length!==1)
    ctx.addIssue({code:'custom',message:'挂载世界书需要一本主书'})
  if(new Set(books.map(b=>b.bookId)).size!==books.length)
    ctx.addIssue({code:'custom',message:'书目标识重复'})
  for(const b of books) {
    if(new Set(b.entries.map(e=>e.id)).size!==b.entries.length)
      ctx.addIssue({code:'custom',message:'书内词条标识重复 · '+b.bookId})
    if(b.entries.some(e=>e.activation==='conditional' && !e.match && !e.sourceField))
      ctx.addIssue({code:'custom',message:'条件词条需要 match 或 sourceField · '+b.bookId})
    if(b.entries.some(e=>e.activation==='gm' && !e.when?.trim()))
      ctx.addIssue({code:'custom',message:'导演词条缺少触发说明 · '+b.bookId})
  }
})
export type LoreCatalog = z.infer<typeof loreCatalog>

// Inactive entries retain navigable historical metadata. Their body exists only in the work.
export const loreEntry = z.discriminatedUnion('active',[
  entryInfo.extend({active:z.literal(true),reason:key,content:z.string().refine(text=>text.trim().length>0)}),
  entryInfo.extend({active:z.literal(false),reason:key,staticReadable:z.literal(true).optional()}),
])
export const loreBook = bookInfo.extend({entries:loreEntry.array()})
export type LoreBook = z.infer<typeof loreBook>
export type LoreEntry = z.infer<typeof loreEntry>

export function gmLoreCandidates(catalog:LoreCatalog) {
  return catalog.filter(book=>book.enabled!==false).flatMap(book=>book.entries.filter(e=>e.activation==='gm').map(e=>({
    bookId:book.bookId,entryId:e.id,title:e.title,when:e.when!,
  })))
}
