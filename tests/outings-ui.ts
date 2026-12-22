import {throughSeason} from './season-sequence'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import type { Browser } from 'playwright'
import { loadApp } from '../packages/server/src/app-package'
import { database } from '../packages/server/src/database'
import { Ledger } from '../packages/server/src/ledger'
import { currentTask, mockModels, response } from '../packages/server/src/model-fixture.test-support'
import { serveStage } from '../packages/server/src/site'

// Solo errands charge on departure; restored legacy carry trips settle on return.
const routes = [
  ['shoal','solo',100,41,'ocean-shell','pool'],
  ['institute','solo',100,41,'field-scope','living'],
  ['street','solo',100,41,'caramel-cup','dining'],
] as const
type State = {game:{run:{
  slice:number, phase:string, firstSolo:string, inspiration:number, vitals:{hyd:number,press:number},
  turn?:{presentedItemId?:string,script:{id:string,beats:{text:string}[],close:{text:string}[]}},
  items:{id:string,templateId:string,name:string,room:string}[],
  snapshots:{quote:string,location:{kind:string,dest?:string}}[],
  history:{itemId?:string,presentedItemId?:string}[],recognitions?:{itemId:string,floorId:string}[],
}}}

export async function verifyOutings(browser:Browser,out:string,free:()=>Promise<number>) {
  const report:unknown[]=[]
  await verifyRoutes(browser,out,free,'solo',report)
  await verifyLegacyCarry(browser,out,free,report)
  await writeFile(join(out,'outings.json'),JSON.stringify(report,null,2))
}
async function verifyLegacyCarry(browser:Browser,out:string,free:()=>Promise<number>,report:unknown[]) {
  const surfaceRoot=resolve(process.env.LUTIE_ROOT ?? '../project-lutie')
  const root=join(surfaceRoot,'dist-koma/lutie.koma-app')
  const {extension,info,inspector}=await loadApp(root)
  const {withCarrier,paidCarry}=await import(pathToFileURL(join(surfaceRoot,'tests/carrier-fixture.mjs')).href)
  const {playScene}=await import(pathToFileURL(join(root,'prototype/js/runtime/game/engine-v3.js')).href)
  const restored=playScene(paidCarry(withCarrier(),'shoal','narrative'))
  const db=database(':memory:')
  const ledger=new Ledger(db,extension,info.release)
  ledger.mount('local','seed',{game:restored,prologueSeen:true})
  const view=()=>ledger.view('local')
  const read=()=> (ledger.readCheckpoint(view().checkpointId) as State).game.run
  const port=await free()
  const site=await serveStage(ledger,info,{root,surfaceRoot,port,surfacePort:await free(),inspector:true,vocabulary:inspector})
  const page=await browser.newPage({viewport:{width:1600,height:900},reducedMotion:'reduce'})
  page.setDefaultTimeout(16000)
  const f=page.frameLocator('iframe')
  const advance=()=>f.locator('#dialog.is-ready').press('ArrowRight')
  const choices=f.locator('#choices.is-open')
  const send=async(action:string,trigger:()=>Promise<void>)=>{
    const network=page.waitForResponse(r=>r.url().endsWith('/api/command') && r.request().postDataJSON()?.action===action)
    const [result]=await Promise.all([network,trigger()])
    assert.equal(result.status(),200,action+' '+await result.text())
  }
  try {
    await page.goto('http://127.0.0.1:'+port+'/?view=play')
    await f.locator('[data-title-action="enter"]').click()
    await f.locator('#stage[data-room="shoal"][data-art]').waitFor()
    const script=read().turn!.script
    for(const [i,beat] of script.beats.entries()) {
      if(i) await advance()
      await f.locator('#whisper').filter({hasText:beat.text}).waitFor()
    }
    await choices.waitFor()
    await send('chooseOuting',()=>choices.locator('.choice:visible').first().click())
    await advance()
    await f.locator('#whisper').filter({hasText:script.close[0].text}).waitFor()
    await send('completeOuting',advance)
    await f.locator('#ledgerEnter').waitFor()
    assert.equal(read().items.length,restored.run.items.length+1)
    report.push({legacyCarry:'shoal',completed:true,item:read().items.at(-1)?.templateId})
  } finally {
    await page.close()
    site.hostServer.close()
    site.surfaceServer?.close()
    db.close()
  }
}
async function verifyRoutes(browser:Browser,out:string,free:()=>Promise<number>,travel:'carry'|'solo',report:unknown[]) {
  const surfaceRoot=resolve(process.env.LUTIE_ROOT ?? '../project-lutie')
  const root=join(surfaceRoot,'dist-koma/lutie.koma-app')
  const {extension,info,inspector,samples}=await loadApp(root)
  let calls=0, writer='', seasonItem='', itemId=''
  let pauseSettlement:Promise<void>|undefined
  const ask=(toolName:string,input:unknown)=>response([{type:'tool-call',toolName,toolCallId:randomUUID(),input:JSON.stringify(input)}])
  const models=mockModels(async args=>{
    calls++
    const {event,context}=currentTask(args)
    if(event.action==='finishSceneSeason') {
      seasonItem=context.本季.增量.外出?.带回
      return ask('advance_season',{})
    }
    if(event.action==='commit_scene_settlement') {
      await pauseSettlement
      return ask('commit_scene_settlement',{title:'餐厨',
        episodes:[{id:'cup',title:'浅杯',recognizedItemId:itemId,startTurn:1,endTurn:2,summary:'她认识了它。',deltas:[]}]})
    }
    const sampleBrief=(samples.gm.openScene.input as {brief:Record<string,unknown>}).brief
    return ask('run_writer',{mode:'opening',presetId:'opening',decision:'opening',
      brief:{...sampleBrief,focus:'光',relatedStars:['光'],direction:'看看桌上',tone:'轻声'}})
  },async args=>{
    calls++
    writer=JSON.stringify(args.prompt)
    const ending=writer.includes('本轮指定 close')
    return response([{type:'text',text:'<beat speaker="lutie">看见了。</beat>'+(ending
      ? '<snapshot>看见了。</snapshot><journal>她伸出手。</journal>'
      : '<choices>[{"label":"看看桌上","hint":"看光"}]</choices>')}])
  })
  const db=database(':memory:')
  const ledger=new Ledger(db,extension,info.release,models)
  const view=()=>ledger.view('local')
  const read=()=> (ledger.readCheckpoint(view().checkpointId) as State).game.run
  const seed=extension.initial() as State
  if (travel==='carry') {
    const {withCarrier}=await import(pathToFileURL(join(surfaceRoot,'tests/carrier-fixture.mjs')).href)
    seed.game=withCarrier()
    assert.equal(seed.game.run.firstSolo,'completed')
    assert.equal(seed.game.run.slice,10)
  }
  ledger.mount('local','seed',{...seed,prologueSeen:true})
  const port=await free()
  const site=await serveStage(ledger,info,{root,surfaceRoot,port,surfacePort:await free(),inspector:true,vocabulary:inspector})
  const page=await browser.newPage({viewport:{width:1600,height:900},reducedMotion:'reduce'})
  page.setDefaultTimeout(16000)
  const errors:string[]=[]
  page.on('pageerror',e=>errors.push(e.message))
  const f=page.frameLocator('iframe')
  const shot=async(name:string)=>{
    if(name!=='failure') {
      await f.locator('#stage').evaluate(async stage=>{
        await new Promise(requestAnimationFrame)
        const transitions=stage.getAnimations({subtree:true}).filter(a=>a instanceof CSSTransition)
        await Promise.allSettled(transitions.map(a=>a.finished))
      })
    }
    await page.screenshot({path:join(out,'outing-'+name+'.png')})
  }
  const accept=()=>f.locator('#actionConfirm [data-answer="accept"]').click()
  const advance=()=>f.locator('#dialog.is-ready').press('ArrowRight')
  const line=(text:string)=>f.locator('#whisper').filter({hasText:text}).waitFor()
  const choices=f.locator('#choices.is-open')
  const title=async()=>{
    await page.goto('http://127.0.0.1:'+port+'/?view=play')
    await f.locator('[data-title-action="enter"]').click()
    if(!read().turn && !read().snapshots.length) await f.getByRole('button',{name:'跳过，直接进舱'}).click()
    await f.locator('#stage[data-route="play"]:not([data-routing])').waitFor()
  }
  const send=async(action:string,trigger:()=>Promise<void>)=>{
    const network=page.waitForResponse(r=>r.url().endsWith('/api/command') && r.request().postDataJSON()?.action===action)
    const [result]=await Promise.all([network,trigger()])
    assert.equal(result.status(),200,action+' '+await result.text())
    const {receipt}=await result.json()
    if(action.endsWith('Outing')) {
      assert.equal(!!receipt.floorId,action==='completeOuting')
      const repeat=await ledger.execute(result.request().postDataJSON())
      assert.deepEqual(repeat.receipt,{...receipt,replayed:true})
    }
  }
  function save(slot:string) {
    const current=view()
    const scope={type:'ui.folio' as const,slot,expectedCheckpointId:current.checkpointId,...current}
    const saved=ledger.folio({...scope,requestId:randomUUID(),operation:'save',version:null})
    const version=saved.folio.slots.find(s=>s.id===slot)!.version
    return async()=>{
      const restored=ledger.folio({...scope,...view(),requestId:randomUUID(),operation:'load',version,expectedCheckpointId:view().checkpointId})
      assert.equal(restored.snapshot?.checkpointId,current.checkpointId)
      await title()
    }
  }
  async function season() {
    await send('openSceneWeb',()=>f.locator('#ledgerEnter').click())
    await f.locator('#stage[data-mode="web"]').waitFor()
    await throughSeason(f,()=>send('finishSceneSeason',async()=>{
      const confirm=read().inspiration>0
      await f.locator('.web__finish').click()
      if(confirm) await accept()
    }))
    await f.locator('#stage[data-mode="observe"][data-place="window"]').waitFor()
  }
  try {
    await title()
    const restart=save('slot-1')
    for (const [index,[dest,mode,hyd,press,templateId,room]] of routes.filter(row=>row[1]===travel).entries()) {
      if(index) await restart()
      const start=view().checkpointId, before=calls
      console.log('outing',dest,mode)
      const camera=mode==='solo'?'#stage[data-place="window"]':'#stage[data-room="'+dest+'"][data-art]'
      await f.locator('#mapEntry').click()
      await f.locator('[data-map-action="open-outing"]').click()
      if (mode==='solo') assert.equal(await f.locator('[data-outing-mode="carry"]').isHidden(),true)
      await f.locator('[data-outing-mode="'+mode+'"]').click()
      await f.locator('[data-outing-dest="'+dest+'"]').click()
      const panel=f.locator('#consoleMapRightSlot')
      assert.equal(await panel.locator('[aria-pressed="true"]').count(),2)
      const photos=panel.locator('[data-outing-dest] img')
      assert.equal(await photos.count(),3)
      await photos.evaluateAll(imgs=>Promise.all(imgs.map(el=>(el as HTMLImageElement).decode())))
      if(index===1 || dest==='street' && mode==='solo') await shot('map-'+mode)
      const depart=f.locator('[data-map-action="depart-outing"]')
      await depart.click()
      if(!index) {
        await f.locator('#actionConfirm [data-answer="cancel"]').click()
        await depart.click()
      }
      assert.equal(view().checkpointId,start)
      await send('departOuting',accept)
      if (mode === 'solo') {
        await f.locator('[data-map-action="enter-room"]').waitFor()
        const run = read(), item = run.items[0]
        assert.equal(run.vitals.hyd, hyd)
        assert.equal(run.vitals.press, press)
        assert.equal(run.turn, null)
        assert.equal(run.firstSolo,'pending')
        assert.equal(run.items.length, 1)
        assert.deepEqual([item.templateId, item.room], [templateId, room])
        assert.match(await f.locator('[data-map-action="enter-room"]').innerText(), [...item.name].length > 9 ? /携所选信物进入/ : new RegExp('携「' + item.name + '」'))
        await f.locator('[data-relic-id="' + item.id + '"].is-on').filter({ hasText: item.name }).waitFor()
        assert.equal(view().activeZone, null)
        assert.equal(calls, before)
        report.push({dest,mode,hyd,press,templateId,room,modelCalls:calls-before})
        continue
      }
      await f.locator(camera).waitFor()
      assert.equal(read().vitals.hyd,hyd)
      assert.equal(read().vitals.press,seed.game.run.vitals.press)
      const script=read().turn!.script
      assert.equal(script.id,'outing-'+dest+'-'+mode)
      const restorePaid=index===1 ? save('slot-2') : undefined
      const choose=async()=>{
        await line(script.beats[0].text)
        for(const beat of script.beats.slice(1)) {
          await advance()
          await line(beat.text)
        }
        await choices.waitFor()
        assert.equal(await choices.locator('.choice:visible').count(),2)
        assert.equal(await f.getByRole('textbox',{name:'自由回应'}).isVisible(),false)
        assert.equal(await f.getByRole('button',{name:'主动合上手记'}).isVisible(),false)
        assert.equal(await f.locator('#hull').isVisible(),false)
        await f.locator('.console-frame').waitFor({state:'hidden'})
        assert.ok((await f.locator('.shore__art').getAttribute('style'))?.includes('outing-'+dest))
        await shot(dest+'-'+mode)
        await send('chooseOuting',()=>choices.locator('.choice:visible').nth(index%2).click())
      }
      await choose()
      if(restorePaid) {
        await restorePaid()
        assert.equal(read().vitals.hyd,hyd)
        assert.deepEqual(read().turn!.script,script)
        await choose()
        await title()
        await f.locator(camera).waitFor()
      }
      assert.deepEqual(read().items,seed.game.run.items)
      assert.equal(ledger.history('local').length,0)
      await advance()
      await line(script.close[0].text)
      await send('completeOuting',advance)
      await f.locator('#ledgerEnter').waitFor()
      const run=read(), item=run.items.at(-1)!
      assert.equal(run.vitals.press,press)
      assert.equal(run.vitals.hyd,hyd)
      assert.equal(run.items.length,seed.game.run.items.length+1)
      assert.deepEqual([item.templateId,item.room],[templateId,room])
      assert.equal(run.history.at(-1)?.itemId,item.id)
      assert.equal(run.snapshots.length,seed.game.run.snapshots.length+1)
      assert.deepEqual(run.snapshots.at(-1)?.location,{kind:'outing',dest})
      assert.deepEqual(ledger.history('local').map(f=>f.action),['completeOuting'])
      assert.equal(view().activeZone,null)
      assert.equal(calls,before)
      if(dest==='street' && mode==='carry') {
        await page.getByRole('button',{name:'打开观测工作台'}).click()
        const stream=page.getByRole('region',{name:'主区导演流'})
        await stream.locator('.delivery').filter({hasText:item.name}).waitFor()
        assert.equal(await stream.locator('.zone-card,.player-message').count(),0)
        await shot('return')
        await page.getByRole('button',{name:'收起工作台'}).click()
      }
      report.push({dest,mode,hyd,press,templateId,room,modelCalls:calls-before,quote:run.snapshots.at(-1)?.quote})
      await season()
      assert.equal(seasonItem,item.name)
      assert.deepEqual(read().items,run.items)
      await f.locator('#archiveEntry').click()
      await f.locator('[data-arch-tab="snapshots"]').click()
      await f.locator('[data-snap-idx="0"]').click()
      await f.locator('.memory-replay-trigger').click()
      await f.locator(camera+'[data-memory-replay]').waitFor()
      await f.locator('#dialog.is-ready').waitFor()
      if(index===1) await shot('replay')
      await f.locator('#memoryReplayExit').click()
      await f.locator('#stage[data-mode="archive"]').waitFor()
      await page.keyboard.press('Escape')
    }
    if (travel==='carry') {
      assert.deepEqual(errors,[])
      return
    }
    itemId=read().items[0].id
    const dining=async(alreadySelected = false)=>{
      if (!alreadySelected) {
        await f.locator('#mapEntry').click()
        await f.locator('#map.has-model .callout[data-zone="3"]').click()
        await f.locator('[data-scene-room="dining"]').click()
        await f.locator('[data-relic-id="'+itemId+'"]').click()
      }
      await f.locator('[data-map-action="enter-room"]').click()
      await send('openScene',accept)
      await choices.waitFor()
      assert.equal(read().turn!.presentedItemId,itemId)
    }
    await dining(true)
    assert.match(writer,/未入口就浮着暖香/)
    assert.match(writer,/亲手带进房递到露缇面前的是「法叶街的焦糖布丁」[\s\S]*露缇此刻尚未认识/)
    assert.doesNotMatch(writer,/caramel-cup/)
    const restoreDining=save('slot-3')
    for(const confirmFirst of [false,true]) {
      if(confirmFirst) {
        await restoreDining()
        await choices.waitFor()
      }
      let release!:()=>void
      const gate=new Promise<void>(resolve=>{release=resolve})
      pauseSettlement=confirmFirst ? gate : undefined
      const settled=()=>ledger.history('local').find(f=>f.action==='commit_scene_settlement')
      await f.getByRole('button',{name:'主动合上手记'}).click()
      await send('respondScene',accept)
      if(!confirmFirst) {
        for(let n=0;n<100 && !settled();n++) await delay(30)
        assert.ok(settled())
      }
      await send('completeScene',advance)
      if(confirmFirst) assert.equal(settled(),undefined)
      release()
      await f.locator('#ledgerEnter').waitFor()
      assert.equal(read().history.at(-1)?.presentedItemId,itemId)
      const recognition=read().recognitions![0]
      assert.equal(recognition.itemId,itemId)
      assert.equal(recognition.floorId,settled()!.receipt.floorId)
      report.push({confirmFirst,recognition})
    }
    await season()
    assert.equal(seasonItem,'法叶街的焦糖布丁')
    await f.locator('#archiveEntry').click()
    await f.locator('[data-arch-tab="snapshots"]').click()
    await f.locator('[data-snap-idx="0"]').click()
    await f.locator('.memory-replay-trigger').click()
    await f.locator('#stage[data-memory-replay]').waitFor()
    await f.locator('#dialog.is-ready').waitFor()
    await shot('replay')
    await f.locator('#memoryReplayExit').click()
    await f.locator('#stage[data-mode="archive"]').waitFor()
    await page.keyboard.press('Escape')
    await dining()
    assert.match(writer,/法叶街的焦糖布丁/)
    assert.deepEqual(errors,[])
  } catch(error) {
    console.error('outings',errors,read().phase,read().turn?.script?.id)
    await shot('failure').catch(()=>{})
    throw error
  } finally {
    await page.close()
    site.hostServer.close()
    site.surfaceServer?.close()
    db.close()
  }
}
