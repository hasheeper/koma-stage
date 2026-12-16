import { it, expect, afterEach } from 'vitest'
import { zoneFixture, adopted, initialDraft, prefill, forkLine, windowNote } from '../../../tests/zone-fixture'

import {executionEvent,gmLoreCandidates,z,type WriterPage} from '@koma/protocol'
import {api} from './http'
const mist=(page:WriterPage)=>page.loreBooks!.find(b=>b.bookId==='norrens')!.entries.find(e=>e.id==='mist-sea')!
const notes=(p:WriterPage)=>p.entries?.filter(e=>e.marker==='gm_notes').flatMap(e=>e.items ?? []).map(({turn,text})=>({turn,text}))
const cleanup: (()=>void)[]=[]
afterEach(()=>{while(cleanup.length) cleanup.pop()!()})
async function fixture() {
  const f=await zoneFixture()
  cleanup.push(()=>f.db.close())
  return f
}
it('publishes the adopted Writer draft, all beats, turn-local deck and trace-backed contexts',async()=>{
  const {ledger,first,second}=await fixture()
  const floors=ledger.history('local')
  const firstPage=floors.find(f=>f.id===first.receipt.floorId)!.presentation.pages[0]
  const floor=floors.find(f=>f.id===second.receipt.floorId)!
  const page=floor.presentation.pages[0]
  expect(notes(firstPage)).toEqual([])
  expect(firstPage.fullRaw).toBe(prefill+firstPage.rawText)
  expect(firstPage.rawText?.startsWith(prefill)).toBe(false)
  expect(firstPage.blocks).toHaveLength(2)
  expect(firstPage.draft).toBeUndefined()
  expect(notes(page)).toEqual([{turn:2,text:windowNote}])
  expect(page.blocks.map(b=>b.text)).toEqual(['她把勺子放回碟边，等那一点颤音散尽。','杯子只响了一下。雨还在响。'])
  expect(page.blocks[1].cues).toMatchObject({expression:'curious',body:'peek'})
  expect(page.fullRaw).toBe(adopted)
  expect(page.rawText).toBe(adopted)
  expect(page.draft).toBe(initialDraft)
  const events=ledger.journal.events(floor.receipt.executionId)
  const request=events.find(e=>e.seq===page.contextSeq)
  expect(request).toMatchObject({kind:'writer_request',data:{role:'writer',toolCallId:page.toolCallId}})
  expect(JSON.stringify(request!.data)).toContain(windowNote)
  expect(page.repairSeqs).toHaveLength(1)
  const repair=events.find(e=>e.seq===page.repairSeqs![0])
  expect(repair).toMatchObject({kind:'writer_request',data:{role:'repair',toolCallId:page.toolCallId}})
  expect(JSON.stringify(repair!.data)).toContain('仅修复以下原文的格式')
  expect(new Set(floors.flatMap(f=>f.presentation.display.zone?.zoneId ?? [] )).size).toBe(1)
  expect(ledger.view('local').activeZone?.zoneTurn).toBe(2)
})

it('serves checkpoint data only on the matching inspector mount without moving the head',async()=>{
  const {ledger,info,first,second}=await fixture()
  const read=(enabled:boolean,session='local')=>api(ledger,info,'/surface',session,enabled).request('/api/inspection/state',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(first.snapshot),
  })
  const response=await read(true)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(await response.json()).toMatchObject({checkpointId:first.snapshot.checkpointId,state:{zone:{zoneTurn:1}}})
  expect((await read(false)).status).toBe(409)
  expect((await read(true,'other')).status).toBe(409)
  expect(ledger.view('local')).toEqual(second.snapshot)
})

it('restores the active scene at the inherited checkpoint and isolates its injections, turns and closure',async()=>{
  const {ledger,issue,first,second,db}=await fixture()
  const snapshotBytes=()=>db.prepare('SELECT stateJson,stateHash FROM checkpoints WHERE id=?').get(first.receipt.checkpointId)
  const original=snapshotBytes()
  const zoneId=first.snapshot.activeZone!.zoneId
  const a=first.snapshot.branchId
  const fork=await issue('fork',{sourceCheckpointId:first.receipt.checkpointId})
  const b=fork.snapshot.branchId
  expect(fork.snapshot).toMatchObject({checkpointId:first.receipt.checkpointId,activeZone:{zoneId,zoneTurn:1}})
  expect(ledger.history('local').map(f=>f.id)).not.toContain(second.receipt.floorId)
  const alternate=await issue('respondScene',{pick:{kind:'custom',text:forkLine}})
  expect(alternate.snapshot.activeZone).toMatchObject({zoneId,zoneTurn:2})
  expect(mist(ledger.history('local')[0].presentation.pages[0])).toMatchObject({active:true,reason:'本场第 2 轮由导演点亮',content:expect.stringContaining('以太迷雾')})
  expect(ledger.readCheckpoint(alternate.receipt.checkpointId!)).toMatchObject({zone:{activeLore:[{bookId:'norrens',entryId:'mist-sea',turn:2}]}})
  expect(notes(ledger.history('local')[0].presentation.pages[0])).toEqual([{turn:2,text:'灯移到了掌心旁边。'}])
  await issue('switch',{branchId:a})
  expect(mist(ledger.history('local')[0].presentation.pages[0])).toMatchObject({active:false})
  expect(mist(ledger.history('local')[0].presentation.pages[0])).not.toHaveProperty('content')
  expect(notes(ledger.history('local')[0].presentation.pages[0])).toEqual([{turn:2,text:windowNote}])
  expect(ledger.history('local').map(f=>f.id)).not.toContain(alternate.receipt.floorId)
  await issue('respondScene',{pick:{kind:'close'}}) // Explicit “合上手记” action.
  expect(ledger.view('local').activeZone).toBeNull()
  await issue('switch',{branchId:b})
  expect(ledger.view('local')).toMatchObject({checkpointId:alternate.receipt.checkpointId,activeZone:{zoneId,zoneTurn:2}})
  expect(snapshotBytes()).toEqual(original)
})
it('freezes emitted lore only in requests and adopted pages, and serves unsent static notes from the matching work',async()=>{
  const {ledger,info}=await fixture()
  const host=api(ledger,info,'/surface','local')
  const gm=executionEvent.array().parse(ledger.history('local').find(f=>f.action==='respondScene')!.evidence).find(e=>e.kind==='model_start')!
  const messages=z.object({messages:z.object({role:z.string(),content:z.unknown()}).array()}).parse(gm.data).messages
  const parts=z.array(z.object({text:z.string()})).parse(messages.findLast(m=>m.role==='user')!.content)
  const task=JSON.parse(parts[0].text)
  expect(task.loreCandidates).toEqual(gmLoreCandidates(ledger.extension.readLoreCatalog!()))
  expect(task.loreCandidates).toContainEqual({bookId:'norrens',entryId:'mist-sea',title:'迷雾海的航路',when:expect.stringContaining('外海')})
  for(const floor of ledger.history('local')) {
    for(const page of floor.presentation.pages) {
      const trace=executionEvent.array().parse(floor.evidence).find(e=>e.seq===page.contextSeq)!
      const request=z.object({loreRevision:z.string(),loreBooks:z.unknown(),messages:z.array(z.object({content:z.string()}))}).parse(trace.data)
      expect(request.loreBooks).toEqual(page.loreBooks)
      expect(request.loreRevision).toBe(page.loreRevision)
      for(const book of page.loreBooks!) for(const e of book.entries) {
        const sent=page.entries!.flatMap(row=>row.items ?? []).filter(item=>item.entryId===e.id && item.bookId===book.bookId)
        if(e.active) {
          expect(sent.map(x=>x.text)).toEqual([e.content])
          expect(request.messages.some(m=>m.content.includes(e.content))).toBe(true)
        } else {
          expect(sent).toHaveLength(0)
          expect(e).not.toHaveProperty('content')
          expect(e.reason.trim().length).toBeGreaterThan(0)
        }
      }
      const note=mist(page)
      const path='/api/lore/'+page.loreRevision+'/norrens/mist-sea'
      expect(note).toMatchObject({active:false,staticReadable:true})
      const response=await host.request(path)
      expect(response.status).toBe(200)
      const {content}=await response.json()
      expect(content).toContain('诺瓦外海')
      expect(JSON.stringify(trace.data)).not.toContain(content)
      expect(JSON.stringify(page)).not.toContain(content)
      expect((await host.request(path.replace(page.loreRevision!,'old-revision'))).status).toBe(404)
      expect((await host.request(path.replace('norrens/mist-sea','memory/shared'))).status).toBe(404)
      expect((await api(ledger,info,'/surface','local',false).request(path)).status).toBe(404)
    }
  }
})
