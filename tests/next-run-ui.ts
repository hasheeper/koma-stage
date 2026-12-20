import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import type {Browser} from 'playwright'
import {serveStage} from '../packages/server/src/site'
import {nextRunFixture} from './next-run-fixture'

export async function verifyNextRun(browser:Browser,out:string,free:()=>Promise<number>) {
  const {db,ledger,info,inspector,root,surfaceRoot,view,run,season,calls}=await nextRunFixture()
  const port=await free()
  const site=await serveStage(ledger,info,{root,surfaceRoot,port,surfacePort:await free(),inspector:true,vocabulary:inspector})
  const page=await browser.newPage({viewport:{width:1600,height:900},reducedMotion:'reduce'})
  page.setDefaultTimeout(14000)
  const errors:string[]=[]
  page.on('pageerror',e=>errors.push(e.message))
  const f=page.frameLocator('iframe')
  const origin='http://127.0.0.1:'+port+'/'
  const playing=f.locator('#stage[data-route="play"]:not([data-routing])')
  const accept=()=>f.locator('#actionConfirm [data-answer="accept"]').click()
  const advance=()=>f.locator('#dialog.is-ready').press('ArrowRight')
  const choices=f.locator('#choices.is-open')
  const shot=async(name:string)=>{
    if(name!=='failure') await f.locator('#stage').evaluate(async stage=>{
      const transitions=stage.getAnimations({subtree:true}).filter(a=>a instanceof CSSTransition)
      await Promise.allSettled(transitions.map(a=>a.finished))
    })
    await page.screenshot({path:join(out,'next-run-'+name+'.png')})
  }
  const send=async(action:string,trigger:()=>Promise<void>)=>{
    const pending=page.waitForResponse(r=>r.url().endsWith('/api/command') && r.request().postDataJSON()?.action===action)
    const [result]=await Promise.all([pending,trigger()])
    assert.equal(result.status(),200,action+' '+await result.text())
    return (await result.json()).receipt
  }
  const finish=async()=>{
    await send('openSceneWeb',()=>f.locator('#ledgerEnter').click())
    await f.locator('#stage[data-mode="web"]').waitFor()
    if(run().slice===42) await shot('tide')
    await send('finishSceneSeason',async()=>{
      const confirm=run().inspiration>0
      await f.locator('.web__finish').click()
      if(confirm) await accept()
    })
  }
  const closeScene=async()=>{
    await choices.waitFor()
    await send('respondScene',()=>f.getByRole('button',{name:'主动合上手记'}).click())
    await f.locator('#whisper').filter({hasText:'明天再来看它'}).waitFor()
    await send('completeScene',advance)
  }
  // Advance repeated middle seasons through the same app and ledger, with no seeded state.
  async function playUntil(target:number) {
    await page.goto('about:blank')
    ledger.mount('local',randomUUID())
    for(let i=run().slice;i<target;i++) await season(i)
    assert.equal(run().slice,target)
    const at=view().checkpointId
    await page.goto(origin+'?view=play&resume=1')
    await playing.waitFor()
    assert.equal(view().checkpointId,at)
  }
  try {
    console.log('next-run: first outing from title')
    await page.goto(origin+'?view=play')
    await f.locator('[data-title-action="enter"]').click()
    await send('prologueSeen',()=>f.locator('#openingSkip').click())
    await playing.waitFor()
    const branch=view().branchId
    assert.equal(run().slice,5)
    await playUntil(10)
    assert.equal(run().firstSolo,'completed')
    assert.equal(run().recognitions?.[0]?.itemId,run().items[0].id)
    await f.locator('#mapEntry').click()
    await f.locator('[data-map-action="open-outing"]').click()
    await f.locator('[data-outing-mode="carry"]').click()
    await f.locator('[data-outing-dest="shoal"]').click()
    await f.locator('[data-map-action="depart-outing"]').click()
    await send('departOuting',accept)
    const script=run().turn!.script
    for(const [i,beat] of script.beats.entries()) {
      if(i) await advance()
      await f.locator('#whisper').filter({hasText:beat.text}).waitFor()
    }
    await send('chooseOuting',()=>choices.locator('.choice:visible').first().click())
    await advance()
    await f.locator('#whisper').filter({hasText:script.close[0].text}).waitFor()
    await send('completeOuting',advance)
    await finish()

    console.log('next-run: ten tides and non-empty seal')
    await playUntil(42)
    await f.locator('#mapEntry').press('Enter')
    await f.locator('#map.has-model .callout[data-zone="0"]').click()
    await f.locator('[data-scene-room="pool"]').click()
    await f.locator('[data-map-action="enter-room"]').click()
    await send('openScene',accept)
    await closeScene()
    await f.locator('#ledgerEnter').waitFor()
    assert.equal(run().lastDecay?.slice,42)
    await finish()
    const summary=f.locator('#runSummary[open]')
    const core=summary.locator('[data-candidate]').filter({hasText:'回声'})
    await core.click()
    await shot('seal')
    await send('openEnding',()=>f.locator('#restartRun').click())
    await closeScene()
    await summary.locator('.folio-back').waitFor()
    const first=run().ending!
    assert.equal(first.stage.stageId,'UNCLASSIFIED')
    assert.equal(run().history.length,38)
    assert.equal(first.coreIds.length,1)
    await f.getByRole('button',{name:'开启下一次观察'}).click()
    await summary.locator('[data-core="'+first.coreIds[0]+'"]').click()
    await summary.locator('[data-slot="0"]').click()
    await shot('cradle')
    await send('nextRun',()=>f.getByRole('button',{name:'开始观察',exact:true}).click())
    assert.equal(view().branchId,branch)
    assert.equal(run().runIndex,2)
    assert.equal(run().cradle[0].coreId,first.coreIds[0])
    assert.equal(run().research.eligible.length,3)
    const opening=view().checkpointId

    console.log('next-run: six slots and three instruments')
    const folio=f.locator('#saveFolio')
    await f.locator('#folioEntry').click()
    await folio.getByRole('tab',{name:'存入'}).click()
    await folio.getByRole('button',{name:'封存留影 01'}).click()
    await accept()
    await folio.locator('[data-slot="slot-1"] .folio-copy').waitFor()
    assert.equal(await folio.locator('.folio-card').count(),6)
    assert.match(await folio.innerText(),/第 2 周目/)
    await shot('folio')
    await page.keyboard.press('Escape')
    await f.locator('#mapEntry').click()
    await f.locator('#map.has-model .callout[data-zone="1"]').click()
    const before=calls()
    const tools=run().research.eligible
    for(const id of tools) {
      const tool=f.locator('[data-instrument="'+id+'"]')
      const receipt=await send('claimInstrument',()=>tool.click())
      assert.equal(receipt.floorId,null)
      await f.locator('[data-instrument="'+id+'"]:disabled').waitFor()
    }
    assert.equal(calls(),before)
    assert.deepEqual(run().research.claimed,tools)
    await shot('instruments')
    const claimed=view().checkpointId
    await page.goto(origin+'?work=0')
    await page.locator('.records-hub-row').first().click()
    const slots=page.locator('.row.slot')
    await slots.last().waitFor()
    assert.equal(await slots.count(),6)
    assert.match(await slots.first().innerText(),/第 2 周目/)
    await slots.nth(1).getByRole('button',{name:'保存快照'}).click()
    await page.getByRole('button',{name:'保存',exact:true}).click()
    await slots.nth(1).locator('.slot-location').waitFor()
    await page.screenshot({path:join(out,'next-run-launcher.png')})
    await slots.first().getByRole('button',{name:'读取'}).click()
    await page.getByRole('button',{name:'保留原进度并分叉'}).click()
    await playing.waitFor()
    assert.equal(view().checkpointId,opening)
    assert.notEqual(view().branchId,branch)
    assert.deepEqual(run().research.claimed,[])
    await f.locator('#folioEntry').click()
    await folio.getByRole('tab',{name:'读取'}).click()
    await folio.getByRole('button',{name:'读取留影 02'}).click()
    const restored=page.waitForResponse(r=>r.url().endsWith('/api/folio') && r.request().postDataJSON().operation==='load')
    await accept()
    assert.equal((await restored).status(),200)
    await f.locator('#stage[data-mode="observe"]').waitFor()
    assert.equal(view().branchId,branch)
    assert.equal(view().checkpointId,claimed)
    assert.deepEqual(run().research.claimed,tools)

    // Both snapshots remain usable when reading in place moves the same head back and forward.
    const branches=view().branches
    for (const [number,point] of [['01',opening],['02',claimed]]) {
      await f.locator('#folioEntry').click()
      await folio.getByRole('tab',{name:'读取'}).click()
      await folio.getByRole('button',{name:'读取留影 '+number}).click()
      await f.getByRole('button',{name:'保留原进度并分叉'}).waitFor()
      if (number==='01') await shot('load-options')
      const load=page.waitForResponse(r=>r.url().endsWith('/api/folio') && r.request().postDataJSON().operation==='load')
      await accept()
      assert.equal((await load).status(),200)
      await f.locator('#stage[data-mode="observe"]').waitFor()
      assert.equal(view().checkpointId,point)
      assert.equal(view().branchId,branch)
      assert.deepEqual(view().branches,branches)
    }

    console.log('next-run: first archive and cycle four reunion')
    await f.locator('#archiveEntry').click()
    await f.getByRole('tab',{name:/历代封存/}).click()
    await f.getByRole('tab',{name:/未录余响/}).click()
    await f.locator('[data-ending-play]').click()
    await f.locator('#stage[data-memory-replay]').waitFor()
    assert.equal(view().checkpointId,claimed)
    await shot('replay')
    await f.locator('#memoryReplayExit').click()
    await playUntil(16)
    assert.equal(run().cycle,4)
    assert.equal(run().cradle[0].status,'ready_to_awaken')
    await f.locator('#webEntry').press('Enter')
    await f.locator('[data-reunion]').first().press('Enter')
    await send('openScene',accept)
    await choices.waitFor()
    assert.equal(run().turn?.script.id,'reunion-'+first.coreIds[0])
    await shot('reunion')
    await closeScene()
    await f.locator('#ledgerEnter').waitFor()
    assert.equal(run().cradle[0].status,'awakened')
    assert.equal(view().branchId,branch)
    assert.deepEqual(errors,[])
    await writeFile(join(out,'next-run.json'),JSON.stringify({opening,claimed,first,tools,cycle:run().cycle,
      slice:run().slice,cradle:run().cradle,slots:ledger.readFolio('local').slots.map(s=>s.summary.label)},null,2))
  } catch(error) {
    console.error('next-run',errors,run().runIndex,run().slice,run().phase)
    await shot('failure').catch(()=>{})
    throw error
  } finally {
    await page.close()
    site.hostServer.close()
    site.surfaceServer?.close()
    db.close()
  }
}
