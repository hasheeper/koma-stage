import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'
import { projectState } from '../packages/protocol/src/state-vfs'
import { z, type Json } from '../packages/protocol/src'
import { loadApp } from '../packages/server/src/app-package'
import { database } from '../packages/server/src/database'
import { Ledger } from '../packages/server/src/ledger'
import { sampleModels } from '../packages/server/src/mock-models'
import { sources } from '../packages/server/src/timeline'

const root = resolve(process.env.LUTIE_ROOT ?? '../project-lutie','dist-koma/lutie.koma-app')
const runtime = (name:string) => import(pathToFileURL(join(root,'prototype/js/runtime/game/'+name+'.js')).href)

it('keeps the scene, greeting origin and confirmed GM floor with every inspector action hidden', async () => {
  const {extension,info,samples,inspector} = await loadApp(root)
  inspector.stream!.actions.length = 0
  delete inspector.stream!.settlement
  const db = database(':memory:')
  try {
    const ledger = new Ledger(db,extension,info.release,sampleModels(samples))
    const initial = ledger.mount('local','hidden')
    const issue = (action:string,payload:Json={}) => {
      const view = ledger.view('local')
      return ledger.execute({...view,action,payload,expectedCheckpointId:view.checkpointId,clientRequestId:randomUUID()})
    }
    const auto = await issue('greetWhisper',{reason:'season'})
    expect(auto.receipt.floorId).toBeTruthy()
    const [event] = sources(db,extension.agent!,auto.receipt.checkpointId,initial.checkpointId,true)
    expect(event.eventOrigin).toBe('season')
    expect(event.player).toBeUndefined()
    const entry = await issue('enterScene',{room:'dining'})
    expect(entry.snapshot.activeZone?.zoneId).toBe(entry.receipt.floorId)
    await issue('openScene')
    const close = await issue('respondScene',{pick:{kind:'close'},fullSerial:true})
    const submit = () => ledger.history('local').find(f=>f.action==='commit_scene_settlement')
    await expect.poll(submit).toBeDefined()
    const confirmed = await issue('completeScene',{decisionId:close.receipt.clientRequestId})
    expect(confirmed.receipt.floorId).toBeNull()
    expect(confirmed.snapshot.view).toMatchObject({chamber:{phase:'settle'}})
    const [episode] = ledger.recentEpisodes('local')
    expect(ledger.readEpisode('local',episode.episodeId)?.gmFloorId).toBe(submit()!.id)
  } finally {
    db.close()
  }
})

it('projects a fresh season into the real GM and Writer requests without copying the VFS into SQLite', async () => {
  const {extension,info,samples} = await loadApp(root)
  const E = await runtime('engine-v3')
  const graph = await runtime('concept-graph')
  const first = E.playScene(E.commitAction(E.startNewRun(),{kind:'room',room:'pool'}))
  const game = E.advanceSlice(E.enterWebStep(E.settleSlice(E.applyChoice(first,0),[])))
  const {run} = game
  const quote = run.snapshots[0].quote
  run.web = graph.narrativeLink(run.web,'water','glass','隔窗波纹',5)
  run.web = graph.narrativeLink(run.web,'glass','name','远处署名',5)
  run.web = graph.addSatellite(run.web,'glass',{name:'窗缘微凉',points:{p:10,k:0,m:0}},'event')
  run.web = graph.addSatellite(run.web,'name',{name:'远端印章',points:{p:10,k:0,m:0}},'event')
  run.web = graph.reserveLink(run.web,'touch','name',5)
  run.nextSeasonMemo = '导演备忘甲'
  run.brewingPool = [1,2,3].map(n=>({id:'brew-'+n,nodeIds:['light','water'],note:'酝酿线索'+n}))
  run.items = [{id:'cup-1',templateId:'caramel-cup',name:'焦糖布丁',kind:'taste',room:'dining',at:[0,0,0],tags:[]}]
  const db = database(':memory:')
  const ledger = new Ledger(db,extension,info.release,sampleModels(samples))
  const issue = (action:string,payload:Json={}) => {
    const view = ledger.view('local')
    return ledger.execute({...view,action,payload,expectedCheckpointId:view.checkpointId,clientRequestId:randomUUID()})
  }
  try {
    ledger.mount('local','memory',{game,prologueSeen:true})
    const input = '窗边的暗号还记得吗？'
    await issue('whisper',{input})
    const entered = await issue('enterScene',{room:'dining'})
    const state = ledger.readCheckpoint(entered.receipt.checkpointId)
    const nodes = () => extension.agent!.stateVfs!(state,{action:'openScene',payload:{},clientRequestId:'read'})
    const persistent = projectState(nodes(),{perspective:'gm',tier:'persistent'})
    expect(persistent.some(f=>f.path.startsWith('/hooks/pending/'))).toBe(true)
    expect(persistent.some(f=>/^\/(whispers|vitals)\//.test(f.path))).toBe(false)
    const detail = projectState(nodes(),{perspective:'gm',lod:2,paths:new Set(['/graph/nodes/glass'])})
    expect(detail[0].value).toMatchObject({name:'玻璃',spectrum:expect.any(Object),reinforcement:expect.any(Number)})
    const {receipt} = await issue('openScene')
    const events = ledger.journal.events(receipt.executionId)
    const raw = events.find(e=>e.kind==='model_start')!.data
    const request = z.object({role:z.literal('gm'),messages:z.array(z.object({role:z.string(),content:z.unknown()}))}).parse(raw)
    const [anchor,task] = request.messages.filter(m=>m.role==='user').map(m=>
      JSON.parse(z.array(z.object({text:z.string()})).parse(m.content)[0].text))
    const context={...anchor.context,...task.context}
    expect(task.context.活星).toBeUndefined()
    expect(task.records.find((r:{action:string})=>r.action==='whisper').player.text).toBe(input)
    expect(context.活星).toHaveLength(6)
    expect(context.本季.酝酿池).toEqual(run.brewingPool)
    expect(context.本季.备忘).toBe(run.nextSeasonMemo)
    expect(context.待印证).toMatchObject([{星:['名字','触碰']}])
    expect(context.场景.共同经历).toBeUndefined()
    expect(context.信物[0]).toMatchObject({名称:'焦糖布丁',已认识:false})
    const writer = events.find(e=>e.kind==='writer_request')!.data
    const sent = z.object({messages:z.array(z.object({content:z.string()}))}).parse(writer)
    const text = sent.messages.map(m=>m.content).join('\n')
    expect(context.世界书).toHaveLength(4)
    for (const note of context.世界书) expect(text.split(note)).toHaveLength(2)
    for (const star of context.活星) {
      expect(text).toContain(star.质地)
      expect(text).toContain(star.名称)
    }
    for (const view of [text,JSON.stringify({context,records:task.records})]) {
      for (const fact of [quote,input,'我听到了。窗上的水纹还在动。','玻璃 — 水：隔窗波纹','窗缘微凉'])
        expect(view.split(fact),fact).toHaveLength(2)
      expect(view).not.toMatch(/远处署名|远端印章/)
      expect(view).not.toContain(run.history[0].choice)
    }
    expect(text).toContain('琥珀色')
    expect(text).not.toMatch(/焦糖布丁|caramel-cup|cup-1|酝酿线索|导演备忘甲|spectrum|reinforcement/)
    const checkpoint = ledger.readCheckpoint(receipt.checkpointId)
    expect(Object.keys(checkpoint as object).sort()).toEqual(['game','prologueSeen','zone'])
    expect(JSON.stringify(checkpoint)).not.toContain('/graph/nodes/')
  } finally {
    db.close()
  }
})
