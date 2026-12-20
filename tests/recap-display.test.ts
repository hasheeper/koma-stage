import { expect, it } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sceneProposal, zoneFixture } from './zone-fixture'
import { api } from '../packages/server/src/http'

it('rereads display regex without changing chapter anchors or the GM payload', async () => {
  const {ledger,db,issue,info,root,inspector} = await zoneFixture()
  const dir = await mkdtemp(join(tmpdir(),'stage-scene-display-'))
  const file = join(dir,'view.json')
  try {
    const close = await issue('respondScene',{pick:{kind:'close'}})
    await issue('completeScene',{decisionId:close.receipt.clientRequestId})
    await expect.poll(() => ledger.history('local').some(f => f.presentation.recap)).toBe(true)
    const original = ledger.history('local')
    const head = ledger.view('local').checkpointId
    await writeFile(file,await readFile(join(root,inspector.stream!.recapRulesFile!),'utf8'))
    const server = api(ledger,info,'/surface','local',true,inspector,[],async () => JSON.parse(await readFile(file,'utf8')))
    async function view() {
      const request={method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(ledger.view('local'))}
      const result = await server.request('/api/history',request)
      expect(result.status).toBe(200)
      const {cards}=await result.json()
      const row=cards.find((r:{settlement?:unknown})=>r.settlement).settlement
      expect(row.presentation).not.toHaveProperty('recapSource')
      const audit=await server.request('/api/executions/'+row.executionId+'/detail',request)
      return {...row.presentation,recapSource:(await audit.json()).floor.presentation.recapSource}
    }
    const first = await view()
    expect(first.recapSource.arguments).toEqual(sceneProposal)
    await writeFile(file,JSON.stringify({rules:[
      {id:'star',stage:'Display-Only',pattern:'^杯沿的亮纹$',flags:'u',replacement:'新的亮纹'},
      {id:'echo',stage:'Display-Only',pattern:'^明天再听。$',flags:'u',replacement:'明天继续听。'},
      {id:'prompt',stage:'Prompt-Only',pattern:'^露缇',flags:'u',replacement:'她'},
    ]}))
    const updated = await view()
    expect(updated.recapView.episodes[1]).toEqual({...first.recap.episodes[1],
      highlight:'明天继续听。',deltas:[{label:'生成伴星',value:'新的亮纹'}],
    })
    expect(updated.recapView.overview).toBe(sceneProposal.overview)
    expect(updated.recap).toEqual(first.recap)
    expect(updated.recapSource).toEqual(first.recapSource)
    expect(ledger.view('local').checkpointId).toBe(head)
    expect(ledger.history('local')).toEqual(original)
  } finally {db.close();await rm(dir,{recursive:true,force:true})}
})
