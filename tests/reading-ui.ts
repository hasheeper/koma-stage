import assert from 'node:assert/strict'
import {createServer} from 'node:net'
import {setTimeout as delay} from 'node:timers/promises'
import {chromium} from 'playwright'
import {serveStage} from '../packages/server/src/site'
import {nextRunFixture} from './next-run-fixture'
import {zoneFixture} from './zone-fixture'
import {cards} from '../packages/server/src/reading'

const browser=await chromium.launch({args:process.platform==='darwin'?['--use-gl=angle','--use-angle=metal','--enable-gpu']:[]})
type Fixture=Awaited<ReturnType<typeof nextRunFixture>>|Awaited<ReturnType<typeof zoneFixture>>
function free() {
  return new Promise<number>(resolve=>{
    const server=createServer().listen(0,'127.0.0.1',()=>{
      const {port}=server.address() as {port:number}
      server.close(()=>resolve(port))
    })
  })
}
async function host(f:Fixture) {
  const port=await free()
  const site=await serveStage(f.ledger,f.info,{root:f.root,surfaceRoot:f.surfaceRoot,port,surfacePort:await free(),
    inspector:true,vocabulary:f.inspector})
  const origin='http://127.0.0.1:'+port
  const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'})
  page.setDefaultTimeout(30000)
  const requests:{path:string;zoneId?:string;previous?:string;floorIds?:string[]}[]=[]
  const errors:string[]=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>{
    const path=new URL(r.url()).pathname
    if (/^\/api\/(history|executions(?:$|\/[^/]+\/detail)|replay)$/.test(path))
      requests.push({path,...r.postDataJSON()})
  })
  const ear=page.locator('.ear')
  const stream=page.locator('.ask-stream')
  const turns=page.locator('.ask-turn')
  const open=()=>ear.click()
  const close=async()=>{
    await page.getByRole('button',{name:'收起工作台'}).first().click()
    await ear.waitFor()
    assert.equal(await stream.count(),0)
  }
  async function cold() {
    for (const suffix of ['','&resume=1']) {
      requests.length=0
      await page.goto(origin+'/?view=play'+suffix,{waitUntil:'domcontentloaded'})
      await ear.waitFor()
      await page.waitForFunction(()=>!!document.querySelector('iframe'))
      await delay(200)
      assert.deepEqual(requests,[])
      assert.equal(await stream.count(),0)
      assert.equal(await turns.count(),0)
      if (!suffix) {
        await open()
        await page.locator('.title-idle').waitFor()
        assert.equal(await stream.count(),0)
        assert.deepEqual(requests,[])
        await close()
      }
    }
  }
  async function dispose() {
    await page.close()
    site.hostServer.close()
    site.surfaceServer?.close()
    assert.deepEqual(errors,[])
  }
  return {page,ear,open,close,stream,turns,requests,cold,dispose,origin}
}

function index(f:Fixture,count:number) {
  const {ledger,db}=f
  const v=ledger.view('local')
  assert.equal(v.checkpoints.length,1)
  const read=ledger.readCheckpoint
  ledger.readCheckpoint=()=>{throw Error('list tried to load checkpoint state')}
  try {
    const {rows,...meta}=ledger.reading(v,{})
    assert.equal(rows.length,count)
    const main=cards(db,rows.reverse())
    const body=JSON.stringify({...meta,cards:main})
    assert.doesNotMatch(body,/"(?:evidence|rawText|fullRaw|messages|draft|entries|repairSeqs|loreBooks|recapSource)":/)
    assert.ok(main.every(c=>!c.display.zone || (!c.pages && (c.rounds ?? []).every(r=>!r.pages))))
    const bytes=Buffer.byteLength(body)
    assert.ok(bytes<=256*1024)
    console.log({floors:count,cards:main.length,bytes,snapshot:Buffer.byteLength(JSON.stringify(v))})
    return {main,...meta}
  } finally {
    ledger.readCheckpoint=read
  }
}

async function longRoom() {
  const f=await zoneFixture()
  const {ledger,db,issue}=f
  const ui=await host(f)
  const {page,requests,turns,stream}=ui
  try {
    const zoneId=ledger.view('local').activeZone!.zoneId
    for(let turn=3;turn<=36;turn++) {
      await issue('respondScene',{pick:0})
      if (turn===3) {
        index(f,5)
        await ui.cold()
        await ui.open()
        await turns.nth(2).waitFor()
        assert.equal(requests.length,1)
        assert.equal(requests[0].zoneId,zoneId)
        await ui.close()
        await page.goto('about:blank')
        requests.length=0
      }
      if (turn===18) {
        index(f,20)
        await page.goto(ui.origin+'/?view=play&resume=1')
        await ui.open()
        await turns.nth(17).waitFor()
        await ui.close()
        await page.goto('about:blank')
        requests.length=0
      }
    }
    assert.equal(requests.length,0)
    const room=ledger.reading(ledger.view('local'),{zoneId}).rows.reverse().filter(row=>row.pages)
    assert.equal(room.length,36)
    const ids=room.map(r=>r.executionId)
    let connections=0
    page.on('request',request=>{if (new URL(request.url()).pathname==='/api/events') connections++})
    await page.route('**/api/events*',route=>route.fulfill({contentType:'text/event-stream',body:'retry: 100\n\n'}),{times:1})
    const reconnected=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/events' && connections===2)
    await page.goto(ui.origin+'/?view=play&resume=1&inspector=open')
    await turns.nth(19).waitFor()
    await reconnected
    const visible=()=>turns.evaluateAll(nodes=>nodes.map(el=>el.getAttribute('data-turn-id')))
    assert.deepEqual(await visible(),ids.slice(16))
    await stream.evaluate(el=>{el.scrollTop=el.scrollHeight})
    await page.waitForFunction(()=>document.querySelector('.ask-stream')!.scrollTop>0)
    await stream.evaluate(el=>{el.scrollTop=0})
    await turns.nth(35).waitFor()
    assert.deepEqual(await visible(),ids)
    assert.equal(requests.length,1)
    await turns.first().getByLabel('查看模型原文').press('Enter')
    await page.locator('.sheet-head').waitFor()
    assert.equal(requests.at(-1)?.path,'/api/executions/'+ids[0]+'/detail')
    await page.keyboard.press('Escape')
    await page.getByLabel('返回主区').first().click()
    await page.locator('[data-zone-card]').waitFor()
    assert.equal(await page.locator('[data-zone-card]').count(),1)
    assert.equal(requests.length,3)
    const fork=await issue('fork',{sourceCheckpointId:room[1].checkpointId})
    assert.throws(()=>ledger.executionDetail(fork.snapshot,ids.at(-1)!))
    assert.ok(ledger.executionDetail(fork.snapshot,ids[0]).floor)
    console.log('36 room rounds, 20 initial, local expansion, single audit')
  } finally {
    await ui.dispose()
    db.close()
  }
}

async function twoRuns() {
  const f=await nextRunFixture()
  const {ledger,db,issue,view,game,season,closeScene}=f
  ledger.mount('local','initial')
  await issue('prologueSeen')
  for(let slice=5;slice<=42;slice++) await season(slice)
  const first=index(f,190)
  const previous=first.main[0].executionId
  const ui=await host(f)
  const {page,requests,stream}=ui
  try {
    await ui.cold()
    await ui.open()
    const groups=stream.locator('.turn-group')
    await groups.nth(19).waitFor()
    assert.equal(await groups.count(),20)
    assert.equal(requests.length,1)
    await ui.close()
    const node=(view().view as {hud:{finale:{candidates:{name:string;id:string}[]}}}).hud.finale.candidates.find(c=>c.name==='回声')!
    await issue('reserveEnding',{intent:'none',nodeIds:[node.id]})
    await issue('openEnding')
    await closeScene(true)
    await issue('nextRun',{coreIds:[game().profile.cabinet[0].id]})
    const second=index(f,0)
    assert.ok(second.previous)
    assert.throws(()=>ledger.executionDetail(view(),previous))
    assert.ok(ledger.executionDetail(view(),previous,second.previous).events.length)
    await ui.cold()
    await ui.open()
    const older=page.getByRole('button',{name:'查看上一周目'})
    await older.waitFor()
    assert.equal(await groups.count(),0)
    const before=view()
    await older.click()
    await groups.nth(19).waitFor()
    assert.equal(requests.at(-1)?.previous,second.previous)
    await page.getByRole('button',{name:'返回当前周目'}).click()
    await older.waitFor()
    assert.equal(await groups.count(),0)
    assert.equal(view().checkpointId,before.checkpointId)
    assert.deepEqual(view().branches,before.branches)
    await page.frameLocator('iframe').locator('#stage[data-route="play"]:not([data-routing])').waitFor()
    const n=requests.length
    const nextAir=f.run().air==='still'?'mist':'still'
    const airRes=await issue('selectAir',{air:nextAir})
    assert.equal(airRes.receipt.floorId,null)
    assert.equal(f.run().air,nextAir)
    await delay(200)
    assert.equal(requests.length,n)
    await issue('enterScene',{room:'pool'})
    index(f,1)
    await page.getByRole('region',{name:'场景子区'}).waitFor()
    if (f.run().phase==='prelude') await issue('openScene')
    await stream.locator('.writer-page').first().waitFor()
    const opening=ledger.reading(view(),{}).rows.find(r=>r.action==='openScene')!
    assert.ok(requests.some(r=>r.zoneId && r.floorIds?.[0]===opening.id))
    await closeScene()
    await page.locator('[data-zone-card]').first().waitFor()
    await page.locator('.zone-card[data-archived="true"]').first().waitFor()
    assert.equal(await page.locator('.zone-card').count(),1)
    assert.ok(requests.slice(n).every(r=>r.zoneId || r.floorIds))
    await ui.close()
    await page.goto('about:blank')
    await issue('openSceneWeb')
    await issue('finishSceneSeason')
    for(let slice=6;slice<=42;slice++) await season(slice)
    assert.equal(db.prepare('SELECT count(*) n FROM floors').get()?.n,384)
    const end=index(f,190)
    assert.equal(end.main.length,76)
    await ui.cold()
    await ui.open()
    await groups.nth(19).waitFor()
    assert.equal(await groups.count(),20)
    for(let i=0;i<10;i++) {
      await stream.evaluate(el=>{el.scrollTop=0})
      await delay(60)
      assert.ok(await groups.count()<=60)
      await stream.evaluate(el=>{el.scrollTop=el.scrollHeight})
      await delay(60)
    }
    assert.equal(requests.length,1)
    const card=stream.locator('[data-zone-card]').nth(3)
    await card.scrollIntoViewIfNeeded()
    await delay(100)
    const top=await stream.evaluate(el=>el.scrollTop)
    await card.click()
    await page.getByRole('region',{name:'场景子区'}).locator('.writer-page').first().waitFor()
    await page.getByLabel('返回主区').first().click()
    await card.waitFor()
    await delay(100)
    assert.ok(Math.abs(await stream.evaluate(el=>el.scrollTop)-top)<3)
    assert.equal(requests.length,2)
    assert.ok(requests.at(-1)?.zoneId)
    await ui.close()
    let release!:()=>void
    const held=new Promise<void>(resolve=>{release=resolve})
    await page.route('**/api/history',async route=>{
      const response=await route.fetch()
      await held
      await route.fulfill({response}).catch(()=>{})
    },{times:1})
    const started=page.waitForRequest('**/api/history')
    await ui.open()
    await started
    await ui.close()
    await ui.open()
    await groups.nth(19).waitFor()
    release()
    await delay(100)
    assert.equal(await groups.count(),20)
    assert.equal(requests.length,4)
    console.log('previous run read-only, no list on instrument claim, bounded local scroll')
  } finally {
    await ui.dispose()
    db.close()
  }
}
try {
  await longRoom()
  await twoRuns()
} finally {await browser.close()}

