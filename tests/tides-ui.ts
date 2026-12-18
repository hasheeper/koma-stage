import {throughSeason} from './season-sequence'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {writeFile} from 'node:fs/promises'
import {join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import type {Browser} from 'playwright'
import {loadApp} from '../packages/server/src/app-package'
import {database} from '../packages/server/src/database'
import {Ledger} from '../packages/server/src/ledger'
import {currentTask,mockModels,response} from '../packages/server/src/model-fixture.test-support'
import {serveStage} from '../packages/server/src/site'

type State = {game:{run:{
  slice:number, phase:string, inspiration:number, caseRecalled?:boolean,
  lastDecay?:{slice:number,brokenEdgeIds:string[]},
  review?:{kind:string,satelliteIds:string[]},
  web:{buds:{status:string,eventId:string}[],satellites:Record<string,{name:string}>},
  cradle:{status:string,coreId:string}[],
  turn?:{script?:{id:string},decisions?:unknown[]},
  snapshots:{replay:{sceneId:string}}[],
}}}

export async function verifyTides(browser:Browser,out:string,free:()=>Promise<number>) {
  const surfaceRoot=resolve(process.env.LUTIE_ROOT ?? '../project-lutie')
  const root=join(surfaceRoot,'dist-koma/lutie.koma-app')
  const {extension,info,inspector}=await loadApp(root)
  const {playSample}=await import(pathToFileURL(join(surfaceRoot,'prototype/js/v3-play-samples.js')).href)
  const report=[]
  for(const scenario of ['decay-buds','reunion','instinct']) {
    console.log('tides',scenario)
    const initial=playSample(scenario).initial
    const last=scenario==='instinct'
    const bud=scenario==='decay-buds'
    let fast=0, writer='', profile=''
    const ask=(toolName:string,input:unknown)=>response([{type:'tool-call',toolName,toolCallId:randomUUID(),input:JSON.stringify(input)}])
    const mock=mockModels(async args=>{
      const {event,context}=currentTask(args)
      if(event.action==='finishSceneSeason') return ask('advance_season',{})
      if(event.action==='commit_scene_settlement') return ask('commit_scene_settlement',{
        title:'观察窗',episodes:[{id:'one',title:'窗边',startTurn:1,endTurn:context.本场.总轮数,summary:'窗边',deltas:[]}],
      })
      return ask('run_writer',{mode:'opening',presetId:'opening',decision:'opening',
        brief:{focus:'光',relatedStars:['光'],direction:'观察窗',tone:'轻声'}})
    },async args=>{
      if(profile==='fast') {
        if(++fast===1) throw new Error('offline')
        return response([{type:'text',text:'<review_word>微凉</review_word>'}])
      }
      writer=JSON.stringify(args.prompt)
      const ending=writer.includes('本轮指定 close')
      return response([{type:'text',text:'<beat speaker="lutie">窗边。</beat>'+(ending
        ? '<snapshot>窗边。</snapshot><journal>窗边。</journal>'
        : '<choices>[{"label":"伸手","hint":"触碰"}]</choices>')}])
    })
    const db=database(':memory:')
    const ledger=new Ledger(db,extension,info.release,(...args:Parameters<typeof mock>)=>{
      profile=args[1]
      return mock(...args)
    })
    const view=()=>ledger.view('local')
    const read=()=> (ledger.readCheckpoint(view().checkpointId) as State).game.run
    ledger.mount('local','seed',{game:initial,prologueSeen:true})
    const port=await free()
    const site=await serveStage(ledger,info,{root,surfaceRoot,port,surfacePort:await free(),inspector:true,vocabulary:inspector})
    const page=await browser.newPage({viewport:{width:1600,height:900},reducedMotion:bud?'no-preference':'reduce'})
    page.setDefaultTimeout(15000)
    const errors:string[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    const f=page.frameLocator('iframe')
    async function shot(name:string) {
      if(name!=='failure') await f.locator('#stage').evaluate(async el=>{
        await new Promise(requestAnimationFrame)
        const transitions=el.getAnimations({subtree:true}).filter(a=>a instanceof CSSTransition)
        await Promise.allSettled(transitions.map(a=>a.finished))
      })
      await page.screenshot({path:join(out,'tides-'+name+'.png')})
    }
    const accept=()=>f.locator('#actionConfirm [data-answer="accept"]').click()
    const cancel=()=>f.locator('#actionConfirm [data-answer="cancel"]').click()
    const choices=f.locator('#choices.is-open')
    const mount=async()=>{
      await page.goto('http://127.0.0.1:'+port+'/?view=play')
      await f.locator('[data-title-action="enter"]').click()
      await f.locator('#stage[data-route="play"]:not([data-routing])').waitFor()
    }
    const send=async(action:string,trigger:()=>Promise<void>)=>{
      const pending=page.waitForResponse(r=>r.url().endsWith('/api/command') && r.request().postDataJSON()?.action===action)
      const [result]=await Promise.all([pending,trigger()])
      assert.equal(result.status(),200,action+' '+await result.text())
      return (await result.json()).receipt
    }
    try {
      await mount()
      await f.locator('#webEntry').press('Enter')
      await f.locator('#stage[data-mode="web"]').waitFor()
      if(bud || last) {
        const nodeId=bud?'reflection':'glass'
        await f.locator('#stage').evaluate((_,id)=>Reflect.get(window,'Lutie').Web.focus(id),nodeId)
        const button=f.locator('[data-review="'+nodeId+'"]')
        const before=view()
        await button.waitFor()
        if(bud) {
          await button.click()
          const retry=f.locator('#actionConfirm [data-answer="retry"]')
          await retry.waitFor()
          assert.equal(view().checkpointId,before.checkpointId)
          assert.equal(read().review,null)
          await shot('offline')
        }
        const receipt=await send('lingerReview',()=>bud?f.locator('#actionConfirm [data-answer="retry"]').click():button.click())
        assert.equal(receipt.floorId,null)
        assert.equal(receipt.publicReplies,undefined)
        assert.equal(view().checkpoints.length,before.checkpoints.length+1)
        assert.equal(view().activeZone,null)
        assert.equal(ledger.history('local').length,0)
        assert.equal(read().review?.kind,bud?'grow_shield':'block_lethal')
        assert.equal(fast,bud?2:0)
        if(bud) for(const id of read().review!.satelliteIds) assert.equal(read().web.satellites[id].name,'微凉')
        await button.waitFor({state:'detached'})
        await shot('review-'+scenario)
        await f.locator('#stage').evaluate(()=>Reflect.get(window,'Lutie').Web.focus(null))
      }
      if(last) {
        await f.locator('#consoleBack').click()
        await f.locator('#mapEntry').press('Enter')
        await f.locator('#map.has-model .callout[data-zone="0"]').click()
        await f.locator('[data-scene-room="pool"]').click()
        await f.locator('[data-map-action="enter-room"]').click()
      } else {
        await f.locator(bud?'[data-bud]':'[data-reunion]').first().press('Enter')
      }
      await send('openScene',accept)
      await choices.waitFor()
      await f.locator('#stage[data-place="window"]').waitFor()
      assert.equal(await f.locator('#hull').isVisible(),true)
      const scene=read().turn!.script!.id
      if(bud) assert.equal(scene,initial.run.web.buds[0].eventId)
      else if(!last) assert.equal(scene,'reunion-'+read().cradle[0].coreId)
      else assert.match(scene,/^wane-/)
      const lookback=f.locator('#sceneLookback')
      assert.equal(await lookback.isVisible(),last)
      await shot(scenario)
      if(last) {
        const before=view().checkpointId
        await lookback.click()
        await cancel()
        assert.equal(view().checkpointId,before)
        await lookback.click()
        await send('respondScene',accept)
        await choices.waitFor()
        assert.match(writer,/Yuma\s*已在池边提起水箱回望/)
        assert.equal(read().caseRecalled,true)
        assert.equal(await lookback.isVisible(),false)
      }
      await send('respondScene',()=>f.getByRole('button',{name:'主动合上手记'}).click())
      await send('completeScene',()=>f.locator('#dialog.is-ready').press('ArrowRight'))
      await f.locator('#ledgerEnter').waitFor()
      assert.equal(read().snapshots.length,initial.run.snapshots.length+1)
      assert.equal(read().snapshots.at(-1)?.replay.sceneId,scene)
      if(bud) assert.equal(read().web.buds[0].status,'crystallized')
      else if(!last) assert.equal(read().cradle[0].status,'awakened')
      if(last) {
        assert.equal(read().lastDecay?.slice,42)
        const settled=view().checkpointId
        await mount()
        await f.locator('#ledgerEnter').waitFor()
        assert.equal(view().checkpointId,settled)
      }
      await send('openSceneWeb',()=>f.locator('#ledgerEnter').click())
      await f.locator('#stage[data-mode="web"]').waitFor()
      if(bud) await f.locator('.web[data-tide-cue="peel"], .web[data-tide-cue="extinguish"], .web[data-tide-cue="ripple"]').waitFor({state:'attached'})
      await shot(scenario+'-web')
      const {slice,review,lastDecay,inspiration}=read()
      const finish=()=>send('finishSceneSeason',async()=>{
        await f.locator('.web__finish').click()
        if(inspiration>0) await accept()
      })
      if(last) {
        await finish()
        await f.locator('#runSummary[open]').waitFor()
        assert.equal(await f.locator('#agentPresence').isVisible(),false)
        await shot('summary')
      } else await throughSeason(f,finish)
      assert.equal(read().phase,last?'summary':'brief')
      assert.equal(read().slice,last?42:slice+1)
      assert.deepEqual(read().lastDecay,lastDecay)
      assert.deepEqual(errors,[])
      report.push({scenario,scene,slice,review,fast,lastDecay,phase:read().phase})
    } catch(error) {
      console.error('tides',scenario,errors,read().phase,read().turn?.script?.id)
      await shot('failure').catch(()=>{})
      throw error
    } finally {
      await page.close()
      site.hostServer.close()
      site.surfaceServer?.close()
      db.close()
    }
  }
  await writeFile(join(out,'tides.json'),JSON.stringify(report,null,2))
}
