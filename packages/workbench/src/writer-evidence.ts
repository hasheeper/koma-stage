import type { WriterPage } from '@koma/protocol'
import { object, type Turn } from './stream'

export function writerRequests(turn:Turn, page:Pick<WriterPage,'toolCallId'|'contextSeq'|'repairSeqs'>, role:'writer'|'repair') {
  const attempts = turn.events.filter(e => {
    const data = object(e.data)
    return (e.kind==='writer_request' || e.kind==='model_start') && data.toolCallId===page.toolCallId && data.role===role
  })
  const native=attempts.filter(e=>e.kind==='writer_request')
  const starts=native.length ? native : attempts
  // A legacy page may lack sequence pointers. Use its last Writer attempt, never
  // concatenate retries into a request that was never sent.
  if (role==='repair') return starts.filter(e=>!page.repairSeqs || page.repairSeqs.includes(e.seq))
  const selected=page.contextSeq===undefined ? starts.at(-1) : starts.find(e=>e.seq===page.contextSeq)
  return selected ? [selected] : []
}

export function writerMessages(turn:Turn, page:WriterPage, role:'writer'|'repair') {
  return writerRequests(turn,page,role).flatMap(e => {
    const messages = object(e.data).messages
    return Array.isArray(messages) ? messages.map(object) : []
  })
}

export function messageText(content:unknown) {
  if (typeof content==='string') return content
  if (!Array.isArray(content)) return ''
  return content.map(object).filter(p=>p.type==='text' && typeof p.text==='string').map(p=>p.text).join('\n')
}
