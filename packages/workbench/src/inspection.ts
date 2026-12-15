import { ref, shallowRef, watch } from 'vue'
import { z, type WriterPage } from '@koma/protocol'
import type { Episode } from '@koma/server/api'
import { object, type Turn } from './stream'
import { messageText, writerMessages, writerRequests } from './writer-evidence'

export type InspectorTab = 'variables' | 'memory'
export type Disclosure = 'turns' | 'why' | 'raw'
export type MemoryView = {archive:boolean; id?:string; spot?:{path:string; ordinal:number}; detail?:Disclosure}

export function useInspection<T>(key: () => string | undefined,
  request: (key: string, signal: AbortSignal) => Promise<Response>) {
  const data = shallowRef<T>()
  const failed = ref(false)
  const attempt = ref(0)
  watch([key,attempt], async ([id], _, cleanup) => {
    data.value = undefined
    failed.value = false
    if (!id) return
    const controller = new AbortController()
    cleanup(() => controller.abort())
    try {
      const response = await request(id,controller.signal)
      if (!response.ok) throw Error()
      const value = await response.json()
      if (!controller.signal.aborted) data.value = value
    } catch {
      if (!controller.signal.aborted) failed.value = true
    }
  }, { immediate:true })
  return {data, failed, retry:() => attempt.value++}
}

const historyRecall = z.object({
  tokens:z.number().optional(),
  episodes:z.array(z.looseObject({episodeId:z.string(),reasons:z.array(z.string()).optional()})),
})
const memoryUsage = z.object({directory:z.number(),scene:z.number(),history:z.number()})
export function memoryEvidence(turn?: Turn, page?: WriterPage) {
  const data = object(turn && page && writerRequests(turn,page,'writer')[0]?.data)
  return {
    recall:historyRecall.safeParse(data.historyRecall).data,
    usage:memoryUsage.safeParse(data.memoryUsage).data,
  }
}
export type MemoryEvidence = ReturnType<typeof memoryEvidence>
export type LoreMatch = {bookId:string; entryId:string; title:string; line:string}

export function matchLore(episode: Episode, turn?: Turn, page?: WriterPage) {
  if (!turn || !page || !episode.quote || !episode.digest) return
  const sent = writerMessages(turn,page,'writer').flatMap(m => messageText(m.content).split('\n'))
    .filter(line => line.includes(episode.quote) && line.includes(episode.digest))
  const matches: LoreMatch[] = []
  for (const book of page.loreBooks ?? []) {
    for (const entry of book.entries) {
      if (!entry.active) continue
      for (const line of sent) {
        if (entry.content.includes(line)) matches.push({bookId:book.bookId,entryId:entry.id,title:entry.title,line})
      }
    }
  }
  if (matches.length === 1) return matches[0]
}
