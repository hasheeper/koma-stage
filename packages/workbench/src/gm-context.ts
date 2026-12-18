import {computed,ref,shallowRef,watch} from 'vue'
import {identity,sameMount} from '@koma/protocol'
import type {ContextInspection} from '@koma/server/api'
import {client,type surface} from './surface'

export type Archive=ContextInspection['archives'][number]
export const reasonLabel=(reason:string)=>reason==='manual'?'手动':reason==='scene'?'场间':'应急'
export const amount=(n:number)=>n.toLocaleString('zh-CN')
export const shortAmount=(n:number)=>n<1000 ? String(n) : (n/1000).toFixed(1)+'K'

export function useContext(desk:ReturnType<typeof surface>,visible:()=>boolean,busy:()=>boolean) {
  const info=shallowRef<ContextInspection|null>()
  const sending=ref(false)
  const error=ref('')
  const updated=ref(0)
  const scope=computed(()=>{
    const s=desk.current.value
    if (!s || !visible() || !desk.config.value?.capabilities.inspector) return
    return {...identity.parse(s),checkpointId:s.checkpointId}
  })
  const version=()=>desk.models.current.value?.revision
  watch([scope,version,desk.contextRevision,busy,updated],([point,revision],previous,cleanup)=>{
    if (!point || !previous[0] || !sameMount(point,previous[0]) || revision!==previous[1]) {
      info.value=undefined
      error.value=''
    }
    if (!point) return
    const request=new AbortController()
    // A commit can send execution, compaction and view updates together. Read only the latest snapshot.
    const frame=requestAnimationFrame(async()=>{
      try {
        const result=await client.api.inspection.context.$post({json:point},{init:{signal:request.signal}})
        if (!result.ok) throw Error()
        const next=await result.json()
        if (!request.signal.aborted) {
          info.value=next
          if (error.value==='上下文读取失败') error.value=''
        }
      } catch {
        if (!request.signal.aborted) error.value='上下文读取失败'
      }
    })
    cleanup(()=>{
      cancelAnimationFrame(frame)
      request.abort()
    })
  },{immediate:true})
  const control=computed<ContextControl>(()=>{
    const state=info.value
    if (!state) return
    if (state.job) return {action:'stop',label:'停止压缩'}
    if (state.queued) return {action:'cancel',label:'取消压缩预约'}
    if (state.open) return {action:'schedule',label:'本场结束后压缩',disabled:state.disabled}
    return {action:'start',label:state.failure?'重试压缩':'压缩上下文',disabled:state.disabled || (busy()?'本轮执行中':'')}
  })
  async function manage() {
    const point=scope.value, task=control.value
    if (!point || !task || sending.value || task.disabled) return
    sending.value=true
    error.value=''
    try {
      const result=await client.api.inspection.compact.$post({json:{...point,action:task.action,jobId:info.value?.job?.id}})
      if (!result.ok) throw Error()
    } catch {
      if (point===scope.value) error.value='状态已变化，请重新操作'
    } finally {
      sending.value=false
      updated.value++
    }
  }
  return {info,control,manage,sending,error,scope,reload:()=>{error.value='';updated.value++}}
}
export type ContextControl={action:'start'|'schedule'|'cancel'|'stop';label:string;disabled?:string}|undefined
