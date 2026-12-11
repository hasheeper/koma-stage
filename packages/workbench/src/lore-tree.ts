import type {AssemblyEntry, LoreEntry} from '@koma/protocol'

export interface LoreFolder {
  name:string
  folders:Map<string,LoreFolder>
  leaves:LoreEntry[]
  active:number
}
function folder(name:string):LoreFolder {return {name,folders:new Map(),leaves:[],active:0}}
export function loreTree(entries:LoreEntry[],all:boolean) {
  const root=folder('')
  for(const entry of entries) {
    if(!all && !entry.active) continue
    let parent=root
    for(const name of entry.folderPath) {
      parent.active+=Number(entry.active)
      let child=parent.folders.get(name)
      if(!child) {child=folder(name);parent.folders.set(name,child)}
      parent=child
    }
    parent.active+=Number(entry.active)
    parent.leaves.push(entry)
  }
  return root
}
export function loreRoles(entries:AssemblyEntry[]) {
  const roles=new Map<string,string[]>()
  const names={user:'用户消息',assistant:'助手消息',system:'系统消息'}
  for(const row of entries) for(const item of row.items ?? []) {
    if(!item.bookId || !item.entryId) continue
    const key=JSON.stringify([item.bookId,item.entryId]), label=names[item.role]
    const current=roles.get(key) ?? []
    if(!current.includes(label)) current.push(label)
    roles.set(key,current)
  }
  return roles
}
