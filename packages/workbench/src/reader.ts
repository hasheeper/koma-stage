import { computed, inject, ref, shallowRef, type InjectionKey, type Ref } from 'vue'
import { identity, type ExecutionEvent, type Receipt, type Snapshot } from '@koma/protocol'
import type { AuditFloor, Card, ReadingRow } from '@koma/server/api'
import type { client } from './surface'

type Presentation=AuditFloor['presentation']
export type History=Array<Pick<AuditFloor,'id'|'action'|'checkpointId'|'canFork'> & {
  receipt:Pick<AuditFloor['receipt'],'executionId'|'publicReplies'>
  presentation:Pick<Presentation,'display'|'pages'|'outputs'> & Partial<Presentation> & ReadingRow['presentation']
  reading?:ReadingRow
  evidence?:AuditFloor['evidence']
}>
type Detail={events:ExecutionEvent[];floor?:AuditFloor}
export const detailKey:InjectionKey<(id:string)=>Promise<Detail|undefined>>=Symbol('execution detail')
export function useDetail() {
  return inject(detailKey)!
}

function unpack(cards:Card[]) {
  return cards.flatMap(({rounds,settlement,...card})=>[card,...(rounds ?? []),...(settlement ? [settlement] : [])])
}

// One index and at most one room. Keep responses scoped to the mounted run,
// including while a reader is browsing an earlier run on the same branch.
export function createReader(api:typeof client, current:Ref<Snapshot|undefined>, live:Ref<Map<string,ExecutionEvent[]>>) {
  const previous=ref<string>()
  const archive=ref<string>()
  const zone=ref<string>()
  const error=ref('')
  const checkpoints=shallowRef<{id:string}[]>([])
  const main=shallowRef<ReadingRow[]>([])
  const room=shallowRef<ReadingRow[]>([])
  const loose=shallowRef<ExecutionEvent[]>([])
  const details=shallowRef(new Map<string,Detail>())
  const pending=new Map<string,Promise<Detail|undefined>>()
  let controller=new AbortController()
  let page:AbortController|undefined
  let active=false
  let indexed=false
  let loading:Promise<void>|undefined
  const dirty=new Set<string>()
  const changed=new Set<string>()

  function reset() {
    page?.abort()
    loading=undefined
    controller.abort()
    controller=new AbortController()
    pending.clear()
    details.value=new Map()
    main.value=[]
    room.value=[]
    loose.value=[]
    dirty.clear()
    changed.clear()
    indexed=false
    checkpoints.value=[]
    previous.value=undefined
    archive.value=undefined
    zone.value=undefined
    error.value=''
  }
  function close() {
    active=false
    reset()
  }
  function open(zoneId?:string,older?:string) {
    reset()
    active=true
    archive.value=older
    return select(zoneId)
  }
  function select(zoneId?:string) {
    if (zone.value!==zoneId) {
      if (loading && !zone.value) indexed=false
      page?.abort()
      loading=undefined
      changed.clear()
      room.value=[]
      zone.value=zoneId
    }
    return load()
  }
  function load(force=false):Promise<void> {
    if (loading) return loading
    const scope=current.value
    if (!active || !scope) return Promise.resolve()
    const zoneId=zone.value
    const updates=zoneId ? changed : dirty
    const full=force || (zoneId ? !room.value.length : !indexed)
    if (!full && !updates.size) return Promise.resolve()
    const floorIds=full ? undefined : [...updates]
    updates.clear()
    const request=page=new AbortController()
    error.value=''
    loading=(async()=>{
      try {
        const response=await api.api.history.$post({
          json:{...identity.parse(scope),previous:archive.value,zoneId,floorIds},
        },{init:{signal:request.signal}})
        if (!response.ok) throw Error()
        const data=await response.json()
        if (request.signal.aborted) return
        const rows=unpack(data.cards)
        const target=zoneId ? room : main
        if (full) {
          target.value=rows
          if (!zoneId) indexed=true
          loose.value=data.records
          if (data.checkpoints) {
            const index=checkpoints.value.findIndex(cp=>cp.id===data.head)
            const prefix=index<0 ? checkpoints.value : checkpoints.value.slice(0,index)
            checkpoints.value=[...prefix,...data.checkpoints.map(id=>({id}))]
          }
          previous.value=data.previous
        } else {
          const updated=new Map(target.value.map(row=>[row.id,row]))
          for (const row of rows) updated.set(row.id,row)
          target.value=[...updated.values()]
        }
      } catch {
        if (!request.signal.aborted) error.value='读取记录失败'
      } finally {
        if (!request.signal.aborted) {
          loading=undefined
          if (updates.size && !error.value) await load()
        }
      }
    })()
    return loading
  }
  function invalidate(id:string) {
    pending.delete(id)
    if (!details.value.has(id)) return
    const next=new Map(details.value)
    next.delete(id)
    details.value=next
  }
  function commit(s:Snapshot,receipt?:Receipt) {
    if (!active || archive.value) return
    if (!receipt || receipt.replacesCheckpointId) {
      void open(s.activeZone?.zoneId)
      return
    }
    if (checkpoints.value[0]?.id!==s.checkpointId)
      checkpoints.value=[{id:s.checkpointId},...checkpoints.value]
    const target=receipt.facts?.settlement?.sourceFloorId
    if (target) {
      const owner=main.value.find(row=>row.id===target)
      if (owner) invalidate(owner.executionId)
    }
    for (const id of [receipt.floorId,target]) {
      if (!id) continue
      dirty.add(id)
      if (zone.value && receipt.facts?.zone?.zoneId===zone.value) changed.add(id)
    }
    // The activeZone watcher opens a newly entered room directly.
    if (receipt.facts?.zone?.phase==='enter' || (zone.value && receipt.facts?.zone?.phase==='leave')) return
    if (zone.value ? changed.size : dirty.size) void load()
  }

  function detail(id:string) {
    const scope=current.value
    if (!scope || !active || !id) return Promise.resolve(undefined)
    const cached=details.value.get(id)
    if (cached) {
      details.value.delete(id)
      details.value.set(id,cached)
      return Promise.resolve(cached)
    }
    const prior=pending.get(id)
    if (prior) return prior
    const signal=controller.signal
    const request:Promise<Detail|undefined>=api.api.executions[':id'].detail.$post({
      param:{id},json:{...identity.parse(scope),previous:archive.value},
    },{init:{signal}}).then(async response=>{
      if (!response.ok) throw Error()
      const result:Detail=await response.json()
      if (signal.aborted || pending.get(id)!==request) return
      const next=new Map(details.value)
      next.set(id,result)
      while (next.size>4) next.delete(next.keys().next().value!)
      details.value=next
      return result
    }).catch(()=>{
      if (!signal.aborted) error.value='读取详情失败，请重新打开'
      return undefined
    }).finally(()=>{
      if (pending.get(id)===request) pending.delete(id)
    })
    pending.set(id,request)
    return request
  }
  const rows=computed<History>(()=>(zone.value ? room : main).value.map(row=>{
    const {id,action,executionId,display,checkpointId,closes,settlementFor}=row
    const audit=details.value.get(executionId)?.floor
    return {id,action,checkpointId,canFork:row.canFork,reading:row,
      receipt:audit?.receipt ?? {executionId},evidence:audit?.evidence,
      presentation:{display,pages:row.pages ?? [],outputs:row.outputs ?? [],closes,settlementFor,
        ...audit?.presentation,...row.presentation},
    }
  }).reverse())
  const records=computed(()=>{
    const map=new Map<string,ExecutionEvent[]>()
    for (const e of loose.value) {
      const list=map.get(e.executionId) ?? []
      list.push(e)
      map.set(e.executionId,list)
    }
    if (!archive.value) for (const [id,events] of live.value) {
      const prior=map.get(id) ?? []
      map.set(id,[...prior.filter(e=>e.seq<(events[0]?.seq ?? 0)),...events])
    }
    for (const [id,detail] of details.value) {
      if (map.has(id) || rows.value.some(r=>r.receipt.executionId===id)) map.set(id,detail.events)
    }
    return map
  })
  return {open,select,close,load,commit,invalidate,detail,previous,archive,zone,checkpoints,error,rows,records,
    get active(){return active}}
}

