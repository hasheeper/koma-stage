import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { chromium } from 'playwright'
import type { Command } from '../packages/protocol/src/index'
import { Ledger } from '../packages/server/src/ledger'
import { database } from '../packages/server/src/database'
import { loadApp } from '../packages/server/src/app-package'
import { serveStage } from '../packages/server/src/site'

const surfaceRoot=resolve(process.env.LUTIE_ROOT ?? '../project-lutie')
const root=join(surfaceRoot,'dist-koma/lutie.koma-app')
const {extension,info}=await loadApp(root)
const E=await import(pathToFileURL(join(root,'prototype/js/runtime/game/engine-v3.js')).href)
const s=E.startNewRun()
const trip=E.commitAction(s,{kind:'outing',mode:'solo',dest:'street'},'narrative')
const initial=E.advanceSlice(E.enterWebStep(E.settleSlice(E.applyChoice(E.playScene(trip),0))),{})
const item=initial.run.items[0]
const label='隔窗暖'
const tmp=await mkdtemp(join(tmpdir(),'stage-ecology-'))
const out=resolve('test-results/step2')
await mkdir(out,{recursive:true})
const db=database(join(tmp,'test.sqlite'))
const ledger=new Ledger(db,{
  ...extension,
  stream:{...extension.stream,actions:[...(extension.stream?.actions ?? []),'fixtureScene']},
  floorActions:[...(extension.floorActions ?? []),'fixtureScene'],
  internalActions:[...(extension.internalActions ?? []),'fixtureScene'],
  apply(state,action,payload,floor) {
    if(action!=='fixtureScene')return extension.apply(state,action,payload,floor)
    // Only the model-free scene preparation is supplied by this test. The shipped
    // extension validates the settlement and records its real floor in the normal transaction.
    const before=state as {game:typeof initial; prologueSeen:boolean}
    const rest=E.playScene(E.commitAction(before.game,{kind:'room',room:'pool'},'narrative'))
    const season=E.advanceSlice(E.enterWebStep(E.settleSlice(E.applyChoice(rest,0))),{})
    const opened=E.playScene(E.commitAction(season,{kind:'room',room:'dining',itemId:item.id},'narrative'))
    const afterBeat=opened.run.turn.script.beats.length-1
    const game=E.applyChoice(E.setBeat(opened,afterBeat),0,{kind:'close',afterBeat,
      beats:[{speaker:'lutie',text:label,expression:'calm'}],journal:{entry:label},snapshotQuote:label,settlement:null})
    return extension.apply({...before,game},'settleScene',payload,floor)
  },
},info.release)
ledger.mount('local','seed',{game:initial,prologueSeen:true})
async function free() {
  const server=createServer().listen(0,'127.0.0.1')
  await once(server,'listening')
  const address=server.address()
  assert(address && typeof address !== 'string')
  await new Promise<void>(r=>server.close(()=>r()))
  return address.port
}
const port=await free(), surfacePort=await free()
const site=await serveStage(ledger,info,{root,surfaceRoot,port,surfacePort,inspector:true})
const origin='http://127.0.0.1:'+port
const browser=await chromium.launch({args:process.platform==='darwin'?['--use-gl=angle','--use-angle=metal','--enable-gpu']:[]})
try {
  const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'})
  const errors:string[]=[]
  page.on('pageerror',e=>{errors.push(e.message); console.error(e.message)})
  await page.goto(origin)
  page.setDefaultTimeout(14500)
  const surface=page.frameLocator('iframe')
  await surface.locator('[data-title-action="enter"]').click()
  const frame=page.frames().find(f=>f.url().includes('hosted=1'))!
  await frame.waitForFunction(()=>Reflect.get(window,'Lutie')?.Rooms && document.querySelector('#stage')?.getAttribute('data-route')==='play' && !document.querySelector('#stage')?.hasAttribute('data-routing'))
  await surface.locator('#mapEntry').click()
  await surface.locator('#stage[data-mode="map"]').waitFor()
  await surface.locator('[data-air="tide"]').click()
  const read=()=>ledger.readCheckpoint(ledger.view('local').checkpointId) as {game:typeof initial}
  const air=surface.locator('[data-air="tide"]')
  await air.waitFor()
  await frame.waitForFunction(()=>document.querySelector('#stage')?.getAttribute('data-air')==='tide')
  await surface.locator('#consoleBack').click()
  await surface.locator('#webEntry').press('Enter')
  const stats=()=>frame.evaluate(()=>Reflect.get(window,'Lutie').Web.stats())
  const before=await stats()
  for(const id of ['light','glass']) await surface.locator('.web__node[data-concept="'+id+'"]').press('Enter')
  await frame.waitForFunction(()=>Reflect.get(window,'Lutie').Web.stats().pending===1)
  const pending=await stats()
  assert.equal(pending.links,before.links)
  assert.equal(pending.layout,before.layout)
  assert.equal(pending.satellites,before.satellites)
  const a=ledger.view('local')
  function cmd(action:string,payload:Command['payload']={}):Command {
    const s=ledger.view('local')
    return {...s,action,payload,expectedCheckpointId:s.checkpointId,clientRequestId:crypto.randomUUID()}
  }
  const pendingEdge=read().game.run.web.edges['edge-'+(read().game.run.web.nextId-1)]
  assert.equal(pendingEdge.status,'pending')
  await ledger.execute(cmd('fork',{sourceCheckpointId:a.checkpointId}))
  // The inherited checkpoint has the same pending count. Wait for the actual replace,
  // which closes the old branch's open chart, before inspecting the new branch.
  await frame.waitForFunction(()=>document.querySelector('#stage')?.getAttribute('data-mode')!=='web' &&
    Reflect.get(window,'Lutie').Web.stats().pending===1)
  await surface.locator('#webEntry').press('Enter')
  await frame.evaluate(()=>Reflect.get(window,'Lutie').Web.focus('light'))
  const marker=surface.locator('[data-pending-edge="'+pendingEdge.id+'"]')
  await marker.click()
  assert.equal(await marker.getAttribute('aria-pressed'),'true')
  await page.screenshot({path:join(out,'pending.png')})
  const c=cmd('fixtureScene',{newLinks:[{from:'glass',to:'light',bridgeZh:label,points:{p:1,k:1,m:1}}],
    recognizedItemId:item.id,satellites:[{host:'光',name:'甜晃',p:1,k:0,m:0}]})
  for(const action of ['settleScene','advanceSeason','fixtureScene']) {
    const denied=await fetch(origin+'/api/command',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({...c,action})})
    assert.equal((await denied.json()).code,'INVALID_ACTION')
  }
  const b=ledger.view('local')
  db.exec("CREATE TRIGGER fixture_failure BEFORE INSERT ON executions BEGIN SELECT RAISE(ABORT,'rollback'); END")
  await assert.rejects(ledger.execute(c),/rollback/)
  assert.equal(ledger.view('local').checkpointId,b.checkpointId)
  assert.equal(read().game.run.recognitions,undefined)
  db.exec('DROP TRIGGER fixture_failure')
  const {receipt}=await ledger.execute(c)
  assert.equal((await ledger.execute(c)).receipt.replayed,true)
  await frame.waitForFunction(()=>Reflect.get(window,'Lutie').Web.stats().fulfilled===1)
  assert.equal(await surface.locator('#stage').getAttribute('data-mode'),'web')
  assert.equal(await marker.count(),0)
  const confirmed=surface.locator('[data-edge-detail="'+pendingEdge.id+'"]')
  assert.equal(await confirmed.getAttribute('aria-pressed'),'true')
  assert.match(await confirmed.innerText(),/隔窗暖/)
  assert.ok(await confirmed.evaluate(el=>el===document.activeElement))
  assert.equal(await surface.locator('.web-insight').getAttribute('data-node'),'light')
  const live=read().game.run.web.edges[pendingEdge.id]
  assert.deepEqual([live.status,live.bornSlice-live.createdSlice,live.bridgeZh],['live',1,label])
  assert.equal(read().game.run.recognitions[0].floorId,receipt.floorId)
  assert.ok(receipt.floorId)
  assert.equal(db.prepare('SELECT checkpointId FROM floors WHERE id=?').get(receipt.floorId)?.checkpointId,receipt.checkpointId)
  await surface.locator('[data-page="companions"]').first().click()
  await surface.getByText(label,{exact:true}).first().waitFor()
  await page.screenshot({path:join(out,'fulfilled.png')})
  await ledger.execute(cmd('switch',{branchId:a.branchId}))
  await frame.waitForFunction(()=>Reflect.get(window,'Lutie').Web.stats().pending===1 && Reflect.get(window,'Lutie').Web.stats().fulfilled===0)
  assert.equal(ledger.view('local').checkpointId,a.checkpointId)
  assert.equal(read().game.run.recognitions,undefined)
  assert.equal(read().game.run.web.edges[pendingEdge.id].status,'pending')
  assert.deepEqual(errors,[])
  console.log('verified pending springs +0, one fulfillment, immutable A → B → A, floor provenance and rollback')
} finally {
  await browser.close()
  site.hostServer.close()
  site.surfaceServer?.close()
  db.close()
  await rm(tmp,{recursive:true,force:true})
}
