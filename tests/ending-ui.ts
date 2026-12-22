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

export async function verifyEnding(browser:Browser,out:string,free:()=>Promise<number>) {
  const surfaceRoot=resolve(process.env.LUTIE_ROOT ?? '../project-lutie')
  const root=join(surfaceRoot,'dist-koma/lutie.koma-app')
  const {extension,info,inspector,samples}=await loadApp(root)
  const {playSample}=await import(pathToFileURL(join(surfaceRoot,'prototype/js/v3-play-samples.js')).href)
  const report=[]
  for (const [sample,intent,room,theme] of [
    ['finale','release','shoal','fog-sea'],
    ['finale','keep','wetdeck','lamplight'],
    ['finale-wild','none','','wild-memory'],
    ['finale-still','none','','still-water'],
  ]) {
    console.log('ending',theme)
    const initial=playSample(sample).initial
    const wild=theme==='wild-memory', fallback=theme==='still-water'
    const skipNote=intent==='keep'
    const db=database(':memory:')
    let openings=0
    const note={gmNote:samples.gm.commit_scene_settlement.input.gmNote}
    const models=mockModels(async args=>{
      const {event}=currentTask(args)
      if (event.action==='openEnding' && ++openings===1 && !wild && !skipNote) throw Error('offline')
      if (event.action==='commit_scene_settlement' && skipNote) throw Error('offline')
      const call=samples.gm[event.action]
      const input=event.action==='commit_scene_settlement' ? note : call.input
      return response([{type:'tool-call',toolName:call.tool,toolCallId:randomUUID(),input:JSON.stringify(input)}])
    },async args=>{
      const prompt=JSON.stringify(args.prompt)
      const mode=prompt.includes('本轮指定 close')||prompt.includes('closing')?'close':prompt.includes('本轮指定 continue')?'continue':'opening'
      if (wild && mode!=='opening') throw Error('offline')
      return response([{type:'text',text:samples.writer[mode]}])
    })
    const ledger=new Ledger(db,extension,info.release,models)
    ledger.mount('local','seed',{game:initial,prologueSeen:true})
    const view=()=>ledger.view('local')
    const read=()=> (ledger.readCheckpoint(view().checkpointId) as {game:typeof initial}).game.run
    const port=await free()
    const site=await serveStage(ledger,info,{root,surfaceRoot,port,surfacePort:await free(),inspector:true,vocabulary:inspector})
    const page=await browser.newPage({viewport:{width:1600,height:900},reducedMotion:'reduce'})
    page.setDefaultTimeout(12000)
    const errors:string[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    const f=page.frameLocator('iframe')
    const stage=f.locator('#stage')
    const mount=async()=>{
      await page.goto('http://127.0.0.1:'+port+'/?view=play')
      await f.locator('[data-title-action="enter"]').click()
      await f.locator('#stage[data-route="play"]:not([data-routing])').waitFor()
    }
    const shot=(name:string)=>page.screenshot({path:join(out,'ending-'+theme+'-'+name+'.png')})
    const next=()=>f.locator('#dialog.is-ready').press('ArrowRight')
    const choice=f.locator('#choices.is-open')
    const checkShot=async()=>{
      await f.locator('#stage[data-ending-theme="'+theme+'"]').waitFor()
      assert.equal(await stage.getAttribute('data-room'),room||null)
      assert.equal(await stage.getAttribute('data-place'),room?'shore':'window')
    }
    try {
      await mount()
      const primary=f.locator('#restartRun')
      await f.locator('#runSummary[open]').waitFor()
      if (wild) {
        await f.locator('[data-candidate="twilight"]').click()
        assert.equal(await f.locator('[data-candidate="ember"]').isDisabled(),true)
      } else if (!fallback) {
        await f.locator('[data-candidate="ember"]').click()
        // One ordinary star is a valid seal, including a lone survivor.
        assert.equal(await primary.isEnabled(),true)
        await f.locator('[data-candidate="echo"]').click()
        await f.locator('[data-intent="'+intent+'"]').click()
      }
      assert.equal(await primary.isEnabled(),true)
      await shot('seal')
      await primary.click()
      if (!wild && !skipNote) {
        const cancel=f.getByRole('button',{name:'播放尾声底本'})
        await cancel.waitFor()
        const reserved=read().pendingEnding
        assert.ok(reserved)
        if (fallback) await cancel.click()
        else await mount()
        await f.locator('#stage[data-ending-theme="'+theme+'"]').waitFor()
        assert.equal(read().turn?.finale?.createdAt ?? read().ending?.completedAt,reserved.createdAt)
      }
      if (!fallback) {
        await f.locator('#whisper').filter({hasText:'我向露缇伸出手。'}).waitFor()
        await next()
        await choice.waitFor()
        await checkShot()
        await shot('choices')
        const checkpoint=view().checkpointId
        await mount()
        await choice.waitFor()
        await checkShot()
        assert.equal(view().checkpointId,checkpoint)
        if (wild) {
          assert.equal(await f.getByPlaceholder('此刻，我想……').isVisible(),false)
          assert.equal(await f.getByRole('button',{name:'主动合上手记'}).isVisible(),false)
          await choice.locator('.choice:visible').first().click()
          const local=f.getByRole('button',{name:'使用舞台底本收尾'})
          await local.waitFor()
          const fallbackClose=page.waitForResponse(r=>r.url().endsWith('/api/command') && r.request().postDataJSON()?.action==='respondSceneLocally')
          await local.click()
          assert.equal((await fallbackClose).status(),200)
          const turn=read().turn
          const closing=turn.script.beats.at(-1).choices[turn.choice].then
          for(const beat of closing) {
            await f.locator('#whisper').filter({hasText:beat.text}).waitFor()
            await next()
          }
        } else if (intent==='keep') {
          await choice.getByText('翻过手掌',{exact:true}).click()
          await f.locator('#whisper').filter({hasText:'我向露缇伸出手。'}).waitFor()
          await next()
          await choice.waitFor()
          await f.getByRole('button',{name:'主动合上手记'}).click()
          await f.getByRole('alertdialog').getByRole('button',{name:'合上手记'}).click()
          await f.locator('#whisper').filter({hasText:'明天再来看它'}).waitFor()
          await next()
          if (skipNote) await f.getByRole('button',{name:'使用本地手记继续'}).click()
        } else {
          // Two-beat monologue/montage finale closes in a single player gesture.
          assert.equal(await f.getByPlaceholder('此刻，我想……').isVisible(),false)
          assert.equal(await f.getByRole('button',{name:'主动合上手记'}).isVisible(),false)
          assert.equal(await choice.locator('.choice:visible').count(),2)
          await choice.getByText('慢慢放低透明玻璃盒，让海水漫进盒口',{exact:true}).click()
          await f.locator('#whisper').filter({hasText:'明天再来看它'}).waitFor()
          await next()
        }
      } else {
        await f.locator('#stage[data-memory-replay]').waitFor()
        await checkShot()
        await f.locator('#memoryReplayExit').click()
      }
      await f.locator('#runSummary[open] .folio-back').waitFor()
      const {ending,slice}=read()
      assert.equal(slice,42)
      assert.equal(ending.stage.visualTheme,theme)
      if(wild) assert.equal(ending.decisions.at(-1).label,'翻过手掌')
      assert.equal(ledger.history('local').filter(row=>row.action==='reserveEnding').length,1)
      assert.equal(view().activeZone,null)
      await shot('record')
      await f.getByRole('button',{name:'重温尾声'}).click()
      await f.locator('#stage[data-memory-replay]').waitFor()
      await checkShot()
      await shot('replay')
      await f.locator('#memoryReplayExit').click()
      await page.getByRole('button',{name:'打开观测工作台'}).click()
      if (await page.getByRole('region',{name:'场景子区'}).isVisible()) await page.getByRole('button',{name:'返回主区'}).click()
      const main=page.getByRole('region',{name:'主区导演流'})
      const card=main.locator('.zone-card[data-archived="true"]')
      await card.waitFor()
      assert.equal(await main.locator('.zone-card').count(),1)
      assert.doesNotMatch(await main.innerText(),/未能完成|等待离场|正在核对|已停止/)
      assert.equal(await card.locator('.edge-status,.episodes').count(),0)
      assert.equal(await card.getByRole('heading').innerText(),ending.stage.title)
      await shot('archive')
      const raw=card.getByRole('button',{name:'查看原始交付结构'})
      if (!fallback && !wild && !skipNote) {
        await card.getByText(String(note.gmNote),{exact:true}).waitFor()
        await raw.click()
        const original=await card.getByLabel('GM 原始工具参数与守门结果').innerText()
        assert.deepEqual(JSON.parse(original).arguments,note)
        await shot('raw')
      } else assert.equal(await raw.count(),0)
      assert.deepEqual(errors,[])
      report.push({theme,room:room||'window',openings,stage:ending.stage.stageId,turns:ending.decisions?.length,cores:ending.coreIds.length,
        slice,actions:ledger.history('local').map(row=>row.action),gmNote:ending.gmNote})
    } catch(error) {
      console.error('ending',theme,errors,read().phase,ledger.history('local').map(row=>row.action))
      await shot('failure').catch(()=>{})
      throw error
    } finally {
      await page.close()
      site.hostServer.close()
      site.surfaceServer?.close()
      db.close()
    }
  }
  await writeFile(join(out,'ending.json'),JSON.stringify(report,null,2))
}
