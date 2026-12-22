import {throughSeason} from './season-sequence'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {writeFile} from 'node:fs/promises'
import type {Browser} from 'playwright'
import {loadApp} from '../packages/server/src/app-package'
import {database} from '../packages/server/src/database'
import {Ledger} from '../packages/server/src/ledger'
import {currentTask,mockModels,response} from '../packages/server/src/model-fixture.test-support'
import {serveStage} from '../packages/server/src/site'
import {asDiningHistory} from './zone-fixture'

const zones = {pool:0,wetdeck:0,office:1,support:2,living:3,dining:3,bedroom:3}
type Room = keyof typeof zones
const route:Room[] = ['dining','dining','dining','pool','bedroom','wetdeck','living','support','office']
type Item = {id:string,room:Room,templateId:string,at:number[]}
type State = {game:{run:{slice:number,vitals:{hyd:number},items:Item[],inspiration:number,
  turn?:{target:Room,presentedItemId:string|null},snapshots:{room:Room}[]}}}

export async function verifyRooms(browser:Browser,out:string,free:()=>Promise<number>) {
  const surfaceRoot=resolve(process.env.LUTIE_ROOT ?? '../project-lutie')
  const root=join(surfaceRoot,'dist-koma/lutie.koma-app')
  const {extension,info,inspector,samples}=await loadApp(root)
  const shared=(file:string)=>import(pathToFileURL(join(root,'prototype/js/runtime/game/'+file+'.js')).href)
  const {drawOutingItem}=await shared('outings')
  const {ROOM_NAMES}=await shared('state')
  const shell:Item=drawOutingItem('shoal','solo',{slice:5,heldItems:[]})
  const book:Item=drawOutingItem('street','solo',{slice:5,heldItems:[{templateId:'caramel-cup'},{templateId:'silver-spoon'},{templateId:'lamp-prism'}]})
  const items=[shell,book]
  let writerText=''
  const ask=(toolName:string,args:unknown)=>response([{type:'tool-call',toolName,toolCallId:randomUUID(),input:JSON.stringify(args)}])
  const models=mockModels(async args=>{
    const {event}=currentTask(args)
    if(event.action==='finishSceneSeason') return ask('advance_season',{})
    if(event.action==='commit_scene_settlement') return ask('commit_scene_settlement',{
      title:'手心的光',episodes:[{id:'light',title:'手心的光',startTurn:1,endTurn:4,summary:'她伸出手。',deltas:[]}],
    })
    const mode=event.action==='openScene'?'opening':'continue'
    const sampleBrief=(samples.gm.openScene.input as {brief:Record<string,unknown>}).brief
    return ask('run_writer',{mode,presetId:mode,decision:mode,
      brief:mode==='opening'?{...sampleBrief,focus:'光',relatedStars:['光'],direction:'手心',tone:'轻声'}:null})
  },async args=>{
    writerText=args.prompt.map(m=>typeof m.content==='string'?m.content:
      m.content.map(p=>p.type==='text'?p.text:'').join('')).join('\n')
    if(writerText.includes('本轮指定 whisper')) return response([{type:'text',text:'<lutie>看见了。</lutie><cue/>'}])
    const closing=writerText.includes('本轮指定 close')
    const beat='<beat speaker="lutie" glass="true">看见了。</beat>'
    return response([{type:'text',text:beat+(closing
      ? '<snapshot>看见了。</snapshot><journal>她伸出手。</journal>'
      : '<choices>[{"label":"看看掌心","hint":"看光"}]</choices>')}])
  })
  const db=database(':memory:')
  const ledger=new Ledger(db,extension,info.release,models)
  const seed=extension.initial() as State
  ledger.mount('local','seed',{...seed,prologueSeen:true,game:{...seed.game,run:{...seed.game.run,items,proactiveGreetSlots:{slice:seed.game.run.slice,outing:true}}}})
  const port=await free()
  const site=await serveStage(ledger,info,{root,surfaceRoot,port,surfacePort:await free(),inspector:true,vocabulary:inspector})
  const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'})
  page.setDefaultTimeout(20000)
  const errors:string[]=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.on('console',message=>{
    if (message.type()==='warning' && message.text().startsWith('Koma Live ')) errors.push(message.text())
  })
  const view=()=>ledger.view('local')
  const read=()=> (ledger.readCheckpoint(view().checkpointId) as State).game.run
  const f=page.frameLocator('iframe')
  const choices=f.locator('#choices.is-open')
  const title=async()=>{
    await page.goto('http://127.0.0.1:'+port+'/?view=play')
    await f.locator('[data-title-action="enter"]').click()
    if(!read().turn && !read().snapshots.length) await f.getByRole('button',{name:'跳过，直接进舱'}).click()
    await f.locator('#stage[data-route="play"]:not([data-routing])').waitFor()
  }
  const send=async(action:string,trigger:()=>Promise<void>)=>{
    const request=page.waitForResponse(r=>r.url().endsWith('/api/command') && r.request().postDataJSON()?.action===action)
    const [result]=await Promise.all([request,trigger()])
    assert.equal(result.status(),200,action+' '+await result.text())
  }
  const accept=()=>f.locator('#actionConfirm [data-answer="accept"]').click()
  const openDesk=()=>page.getByRole('button',{name:'打开观测工作台'}).click()
  const closeDesk=()=>page.getByRole('button',{name:'收起工作台'}).click()
  const checkSound=async(base:string)=>{
    const frame=page.frames().find(frame=>frame.url().includes('hosted=1'))!
    await frame.waitForFunction(expected=>Reflect.get(window,'Lutie')?.Audio?.sound?.snapshots.base===expected,
      base,{timeout:8000})
  }
  const checkAssembly=async(place:Room|'window')=>{
    const floor=ledger.history('local').find(row=>row.checkpointId===view().checkpointId)!
    const source=floor.presentation.pages[0]
    const notes=source.loreBooks!.find(book=>book.bookId==='habitat')!.entries.filter(e=>e.active)
    const location=notes.filter(e=>e.folderPath.includes('观察舱分区'))
    const age=notes.filter(e=>e.folderPath.includes('成长周期'))
    assert.deepEqual(location.map(e=>e.id),[place])
    assert.equal(age.length,1)
    for(const note of [...location,...age]) assert.equal(writerText.split(note.content).length,2,note.id)
    if(place!=='window') {
      assert.equal(source.blocks[0].cues.glassTouch,String(place==='pool'))
      assert.ok(source.entries!.every(e=>e.marker!=='chat_history' || !e.items?.length))
    }
    if(!['pool','wetdeck','window','office'].includes(place)) return
    await openDesk()
    if(place==='window') {
      const turn=page.locator('[data-turn-id="'+floor.receipt.executionId+'"]')
      await turn.hover()
      await turn.getByRole('button',{name:'查看本轮上下文'}).click()
      const message=page.locator('.turn-detail .message').filter({hasText:location[0].content})
      await message.getByRole('button').click()
      assert.equal(await message.locator('pre').textContent(),location[0].content)
    } else {
      await page.getByRole('button',{name:'工作台选项'}).click()
      await page.getByRole('menuitem',{name:'本场装配台'}).click()
      const deck=page.getByRole('complementary',{name:'本场装配台'})
      await deck.getByRole('tab',{name:'世界书'}).click()
      const leaf=deck.locator('[data-entry="'+place+'"]')
      await leaf.getByRole('button').click()
      assert.equal(await leaf.locator('.lore-note p').last().textContent(),location[0].content)
    }
    await page.screenshot({path:join(out,place+'-context.png')})
    await closeDesk()
  }
  const report=[]
  try {
    await title()
    for(const [index,room] of route.entries()) {
      const {slice,vitals}=read()
      console.log('room',slice,room,'hyd',vitals.hyd)
      const item=room==='wetdeck'?shell:room==='bedroom'?book:undefined
      const save=!!item || room==='office'
      const zone=zones[room]
      if(room==='office') {
        await f.locator('#mapEntry').press('t')
        const whisper=f.locator('#whisperInput')
        await whisper.fill('看见了吗？')
        await send('whisper',()=>whisper.press('Enter'))
        await f.locator('#dialog[data-whisper="responding"]').waitFor()
        await checkAssembly('window')
        assert.equal(read().slice,slice)
      }
      await f.locator('#mapEntry').click()
      const map=f.locator('#stage[data-mode="map"] #map.has-model')
      if(slice===8) {
        assert.ok(vitals.hyd <= 20, '三次餐厨后应处于岸上房间关闭的低凝润区间')
        await map.locator('.callout[data-zone="3"][aria-disabled="true"]').waitFor()
        await page.screenshot({path:join(out,'pool-low-hyd.png')})
      }
      await map.locator('.callout[data-zone="'+zone+'"]').click()
      if(zone===0 || zone===3) await f.locator('[data-scene-room="'+room+'"]').click()
      const camera=room==='pool'?'#stage[data-place="window"]':'#stage[data-place="shore"][data-room="'+room+'"]'
      const name=ROOM_NAMES[room]
      await f.locator('.cslot-room-title').filter({hasText:name}).waitFor()
      if(item) {
        const token=map.locator('[data-item="'+item.id+'"]')
        const at=()=>token.evaluate(el=>[el.style.left,el.style.top])
        const home=await at()
        const tray=f.locator('[data-relic-id="'+item.id+'"]')
        await tray.click()
        const carried=await at()
        assert.notDeepEqual(carried,home)
        await token.click()
        assert.deepEqual(await at(),home)
        await token.click()
        assert.deepEqual(await at(),carried)
        await page.screenshot({path:join(out,room+'-map.png')})
      }
      const entry=view().checkpointId
      await f.locator('[data-map-action="enter-room"]').click()
      await send('openScene',accept)
      await choices.waitFor()
      await f.locator(camera).waitFor()
      assert.equal(read().turn?.target,room)
      assert.equal(read().turn?.presentedItemId,item?.id ?? null)
      const opening=ledger.history('local').find(row=>row.checkpointId===view().checkpointId)!
      assert.equal(opening.presentation.display.zone?.title,name)
      assert.equal(opening.presentation.display.zone?.zoneTurn,1)
      assert.equal(await f.locator('#hull').isVisible(),room==='pool')
      await f.locator('.lutie').waitFor({state:'visible'})
      await f.locator('.lutie__rig canvas').first().waitFor({state:'visible'})
      assert.deepEqual(errors,[])
      const space=room==='pool'?'window':room==='living'||room==='bedroom'?'shore_living':'shore_other'
      await checkSound(space)
      await checkAssembly(room)
      if(save) {
        const slot='slot-'+(index-3)
        const current=view()
        const scope={...current,type:'ui.folio' as const,slot,expectedCheckpointId:current.checkpointId}
        const saved=ledger.folio({...scope,requestId:randomUUID(),operation:'save',version:null})
        const version=saved.folio.slots.find(s=>s.id===slot)!.version
        await send('respondScene',()=>choices.locator('.choice:visible').first().click())
        const restored=ledger.folio({...scope,...view(),requestId:randomUUID(),operation:'load',version,expectedCheckpointId:view().checkpointId})
        assert.equal(restored.snapshot?.checkpointId,current.checkpointId)
        await title()
        await choices.waitFor()
        await f.locator(camera).waitFor()
        await checkSound(space)
        assert.equal(read().turn?.presentedItemId,item?.id ?? null)
        await page.screenshot({path:join(out,room+'-restore.png')})
      }
      await send('respondScene',()=>choices.locator('.choice:visible').first().click())
      await choices.waitFor()
      if(index===0) {
        // Remount a published dining half-scene, then finish it with the new commands.
        asDiningHistory(db)
        await title()
        await choices.waitFor()
        assert.equal(view().activeZone?.zoneId,opening.presentation.display.zone?.zoneId)
      }
      const input=f.getByRole('textbox',{name:'自由回应'})
      await input.fill('再看一眼')
      await send('respondScene',()=>input.press('Enter'))
      await choices.waitFor()
      await f.getByRole('button',{name:'主动合上手记'}).click()
      await send('respondScene',accept)
      await send('completeScene',()=>f.locator('#dialog.is-ready').press('ArrowRight'))
      await f.locator('#ledgerEnter').waitFor()
      assert.equal(read().snapshots.at(-1)?.room,room)
      assert.equal(read().snapshots.length,index+1)
      assert.deepEqual(read().items,items)
      if(index===0) {
        await openDesk()
        const cards=page.getByRole('region',{name:'主区导演流'}).locator('.zone-card')
        await cards.locator('[data-zone-card="'+opening.presentation.display.zone!.zoneId+'"]').waitFor()
        assert.equal(await cards.count(),1)
        assert.equal(await cards.getAttribute('data-archived'),'true')
        assert.match(await cards.innerText(),/共 4 轮 · 1 幕/)
        await cards.screenshot({path:join(out,'dining-upgrade.png')})
        await closeDesk()
      }
      await send('openSceneWeb',()=>f.locator('#ledgerEnter').click())
      await f.locator('#stage[data-mode="web"]').waitFor()
      await throughSeason(f,()=>send('finishSceneSeason',async()=>{
        const confirm=read().inspiration>0
        await f.locator('.web__finish').click()
        if(confirm) await accept()
      }))
      assert.equal(read().slice,slice+1)
      assert.equal(view().activeZone,null)
      if(room==='pool') assert.equal(read().vitals.hyd,100)
      await f.locator('#stage[data-mode="observe"][data-place="window"]').waitFor()
      await checkSound('window')
      report.push({slice,room,entry,hyd:vitals.hyd,after:read().vitals.hyd,item:item?.templateId,save,space})
      if(save) {
        await f.locator('#archiveEntry').click()
        await f.locator('[data-arch-tab="snapshots"]').click()
        await f.locator('[data-snap-idx="0"]').click()
        await f.locator('.memory-replay-trigger').click()
        await f.locator(camera+'[data-memory-replay]').waitFor()
        await checkSound(space)
        await f.locator('#memoryReplayWhere').filter({hasText:name}).waitFor()
        await f.locator('#dialog.is-ready').waitFor()
        await f.locator('.console-frame').waitFor({state:'hidden'})
        await f.locator('.lutie__rig').evaluate(async el=>{
          await Promise.all(el.getAnimations().filter(a=>a instanceof CSSTransition).map(a=>a.finished))
        })
        await page.screenshot({path:join(out,room+'-replay.png')})
        await f.locator('#memoryReplayExit').click()
        await f.locator('#stage[data-mode="archive"]').waitFor()
        await page.keyboard.press('Escape')
      }
    }
    assert.deepEqual(errors,[])
    await writeFile(join(out,'rooms.json'),JSON.stringify(report,null,2))
  } catch(error) {
    console.error('rooms',errors,read().slice,read().turn?.target)
    await page.screenshot({path:join(out,'rooms-failure.png'),timeout:4000}).catch(()=>{})
    throw error
  } finally {
    await page.close()
    site.hostServer.close()
    site.surfaceServer?.close()
    db.close()
  }
}
