import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, type ServerResponse } from 'node:http'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { tmpdir } from 'node:os'
import { setTimeout as pause } from 'node:timers/promises'
import { chromium } from 'playwright'
import { z } from '../packages/protocol/src/index'
import { loadApp } from '../packages/server/src/app-package'
import { Ledger } from '../packages/server/src/ledger'
import { database } from '../packages/server/src/database'
import { serveStage } from '../packages/server/src/site'
import { modelRunner, readBindings } from '../packages/server/src/models'
import { ModelSettings } from '../packages/server/src/model-settings'

const live=process.argv.includes('--live')
const configPath=process.env.KOMA_MODELS
if (live && !configPath) throw Error('KOMA_MODELS 需要指向宿主模型配置')
type CapturedRequest = {
  model:string
  messages:{role:string;content:string}[]
  reasoning_effort?:string
  tools?:unknown[]
  tool_choice?:unknown
  stop?:string[]
}
const captures: CapturedRequest[] = []
const sceneProposal = {
  focusStar:'光', gmNote:'看了杯子的影子', title:'杯子的影子',
  episodes:[
    {id:'cup',title:'杯影',startTurn:1,endTurn:1,summary:'她看了杯子的影子。',deltas:[]},
    {id:'water',title:'近处的水',startTurn:2,endTurn:3,summary:'她摸了摸杯沿。',highlight:'下次还来。',deltas:[]},
  ],
}
let settlementGate: Promise<void> | undefined
let releaseSettlement: (()=>void) | undefined
let whisperAttempts=0
let declineFarewell=false, declineSettlement=false, declineFree=false, declineOpening=false
let farewellGate: Promise<void> | undefined
let releaseFarewell: (()=>void) | undefined
let releaseGreeting: (()=>void) | undefined
function rejectProvider(res:ServerResponse, status:number, message:string, code?:string) {
  res.writeHead(status,{'content-type':'application/json'}).end(JSON.stringify({error:{message,code,type:'invalid_request_error'}}))
}
const rateLimit='Request rate limit exceeded, please try again later.'
const writerChoices='<choices>'+JSON.stringify([
  {label:'把水放近',hint:'看倒影'},
  {label:'收拾好碟子去水池边',hint:'结束桌旁的尝试'},
  {label:'递给她银勺',hint:'试试杯沿的声音'},
  {label:'合上手记',hint:'离开餐厨',intent:'close'},
  {label:'转动浅杯',hint:'看灯影怎么走'},
  {label:'把茶碟移近',hint:'闻闻桌边的茶香'},
])+'</choices>'
const provider=createServer(async (req,res)=>{
  let body='';for await(const chunk of req)body+=chunk
  const request: CapturedRequest=JSON.parse(body)
  captures.push(request)
  const currentInput=request.messages.findLast(message=>message.role==='user')?.content
  assert.ok(currentInput)
  let content='', toolCalls:unknown[]|undefined
  if(request.model==='fast' || currentInput.includes('本轮指定 whisper')) {
    whisperAttempts++
    if(whisperAttempts===1) return rejectProvider(res,429,rateLimit)
    content=whisperAttempts===2?'<lutie>手心有一点暖。':'<lutie>手心有一点暖。</lutie><cue/>'
  } else if(request.model==='gm') {
    const {event}=JSON.parse(currentInput)
    if(event.action==='openScene') {
      if (!declineOpening) await pause(300)
      if(request.reasoning_effort!=='none') return rejectProvider(res,400,"Function tools with reasoning_effort are not supported in /v1/chat/completions. To use function tools, use /v1/responses or set reasoning_effort to 'none'.")
    }
    const mode=event.action==='openScene'?'opening':'continue'
    const sampleBrief=(samples.gm.openScene.input as {brief:Record<string,unknown>}).brief
    let name='run_writer', args:unknown={mode,presetId:mode,decision:mode,brief:mode==='opening'
      ? {...sampleBrief,focus:'光',relatedStars:['光'],direction:'轻碰杯沿',tone:'轻声'}:null}
    if(event.action==='commit_scene_settlement') {
      await settlementGate
      if(declineSettlement) {declineSettlement=false;return rejectProvider(res,429,rateLimit)}
      name='commit_scene_settlement';args=sceneProposal
    } else if(event.action==='finishSceneSeason') {await pause(300);name='advance_season';args={inspirationDelta:2}}
    if (request.stop?.[0] === '</tool_call>') {
      content = '<tool_call name="' + name + '">' + JSON.stringify(args)
    } else {
      toolCalls=[{id:crypto.randomUUID(),type:'function',function:{name,arguments:JSON.stringify(args)}}]
    }
  }
  else if(declineOpening && currentInput.includes('本轮指定 opening')) {
    declineOpening=false
    return rejectProvider(res,429,rateLimit)
  }
  else if(declineFree && currentInput.includes('今天回去吧')) {
    declineFree=false
    content='Error 429: '+JSON.stringify({error:{code:429,message:rateLimit,type:'request_rate_limit_exceeded'}})
  }
  else if(currentInput.includes('本轮指定 close')) {
    await farewellGate
    if(declineFarewell) {declineFarewell=false;await pause(300);return rejectProvider(res,429,rateLimit)}
    content='<beat speaker="yuma">收起杯子。</beat><beat speaker="lutie">下次还来。</beat><snapshot>下次还来。</snapshot><journal>她摸了摸杯沿。</journal>'
  }
  else content='<beat speaker="inner">我把杯子向她挪近一点。杯沿接住了窗下的一线暖光。</beat>'+
    '<beat speaker="lutie" expr="curious">刚才还在晃呢。……现在停下来了。</beat>'+writerChoices+
    (currentInput.startsWith('Yuma 此刻的言行意图：把水放近') ? '<suggest_close>true</suggest_close>' : '')
  res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({id:'chat-mock',created:1,model:request.model,object:'chat.completion',choices:[{index:0,message:{role:'assistant',content,tool_calls:toolCalls},finish_reason:toolCalls?'tool_calls':'stop'}],usage:{prompt_tokens:5,completion_tokens:5,total_tokens:10}}))
})
async function port(s:ReturnType<typeof createServer>) {
  s.listen(0,'127.0.0.1');await once(s,'listening')
  const addr=s.address();assert(addr && typeof addr!=='string');return addr.port
}
async function free(){const s=createServer(),p=await port(s);await new Promise<void>(r=>s.close(()=>r()));return p}
const root=resolve(process.env.LUTIE_ROOT ?? '../project-lutie'), pack=join(root,'dist-koma/lutie.koma-app')
const {extension,info,inspector,samples}=await loadApp(pack)
const baseURL=live ? '' : 'http://127.0.0.1:'+await port(provider)+'/v1'
const tmp=await mkdtemp(join(tmpdir(),'stage-dining-')), db=database(join(tmp,'test.sqlite'))
const settings=live ? undefined : new ModelSettings(tmp,samples)
const bind=(modelId:string)=>({providerId:'fixture',modelId})
settings?.save({expectedRevision:0,mode:'live',slots:{gm:bind('gm'),writer:bind('writer'),fast:bind('fast')},
  providers:[{id:'fixture',name:'本地替身',protocol:'openai-compatible',toolTransport:'native',baseUrl:baseURL,models:['gm','writer','writer-next','fast']}]})
const ledger=new Ledger(db,extension,info.release,live ? modelRunner(readBindings(configPath!)) : undefined,false,settings)
const start=extension.initial() as {game:{run:{slice:number;items:unknown[]}}}
// Select a real inventory instance through the room's tray before the common fork point.
const {drawOutingItem}=await import(pathToFileURL(join(pack,'prototype/js/runtime/game/outings.js')).href)
const carried=z.object({id:z.string()}).passthrough().parse(drawOutingItem('street','solo',{slice:start.game.run.slice,heldItems:[]}))
ledger.mount('local','seed',{...start,prologueSeen:true,game:{...start.game,run:{...start.game.run,items:[carried],proactiveGreetSlots:{slice:start.game.run.slice,outing:true}}}})
const hp=await free(), sp=await free()
const site=await serveStage(ledger,info,{root:pack,surfaceRoot:root,port:hp,surfacePort:sp,inspector:true,vocabulary:inspector})
const beat=z.object({text:z.string()})
const choice=z.object({label:z.string(),intent:z.string().optional(),then:z.array(beat).optional()})
const surface=z.object({game:z.object({run:z.object({phase:z.string(),slice:z.number(),inspiration:z.number(),inspirationBonus:z.number(),
  vitals:z.object({hyd:z.number()}),whispersThisSlice:z.array(z.object({reply:z.string()})).optional(),
  snapshots:z.array(z.unknown()),turn:z.object({choice:z.number().nullable(),closingDecisionId:z.string().optional(),presentedItemId:z.string().nullable().optional(),
    decisions:z.array(z.object({afterBeat:z.number()})).optional(),journalRequested:z.boolean().optional(),
    script:z.object({beats:z.array(beat.extend({choices:z.array(choice).optional()})),exitChoice:choice.optional(),close:z.array(beat).optional()}).nullable(),beat:z.number()}).nullable()})})})
const current=()=>ledger.view('local'), read=()=>surface.parse(ledger.readCheckpoint(current().checkpointId)).game.run
const count=()=>db.prepare('SELECT count(*) n FROM checkpoints').get()!.n
const browser=await chromium.launch({...(process.env.STAGE_HEADED ? {headless:false,channel:'msedge'} : {}),args:process.platform==='darwin'?['--use-gl=angle','--use-angle=metal','--enable-gpu']:[]})
const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'})
const out=resolve(process.env.STAGE_SHOTS_DIR ?? (live?'test-results/step3/live-browser':'test-results/step3'));await mkdir(out,{recursive:true})
const errors:string[]=[],commands:string[]=[]
page.on('crash',()=>console.error('Chromium renderer crashed'))
page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
page.on('request',r=>{if(r.url().endsWith('/api/command')) commands.push(r.postDataJSON().action)})
page.on('console',m=>{if (/map|webgl|specifier/i.test(m.text()) && m.type()!=='debug') console.error(m.text().slice(0,450))})
page.on('response',r=>{if(r.status()>=400 && !r.url().includes('/v1/')) console.error('resource',r.status(),new URL(r.url()).pathname,r.request().postDataJSON()?.action ?? '')})
page.setDefaultTimeout(live ? 240000 : 20000)
const f=page.frameLocator('iframe')
const options=f.locator('#choices.is-open')
const suggestion=f.getByRole('button',{name:'合上手记（休止建议）'})
const leaveScene=f.getByRole('button',{name:'主动合上手记'})
async function sayFarewell(trigger=leaveScene) {
  await trigger.click()
  await f.getByRole('alertdialog').getByRole('button',{name:'合上手记'}).click()
}
const advance=()=>f.locator('#dialog.is-ready').press('ArrowRight')
const metrics:unknown[]=[]
const sampleRows:unknown[]=[]
async function sendAndWait(action:string,trigger:()=>Promise<void>,status=200) {
  const network=page.waitForResponse(r=>r.url().endsWith('/api/command') && r.request().postDataJSON()?.action===action)
  const [response]=await Promise.all([network,trigger()])
  assert.equal(response.status(),status,action)
  return response
}
async function runTurn(action:string,trigger:()=>Promise<void>) {
  const start=performance.now()
  const response=await sendAndWait(action,trigger)
  const {receipt}=await response.json()
  const committedMs=Math.round(performance.now()-start)
  const row=ledger.history('local').find(r=>r.receipt.executionId===receipt.executionId)!
  const run=read(),turn=run.turn
  const script=turn?.script
  const picked=turn?.choice!=null ? script?.exitChoice ?? script?.beats.at(-1)?.choices?.[turn.choice] : undefined
  const first=turn?.decisions?.at(-1)?.afterBeat
  const beats=action==='whisper' ? [run.whispersThisSlice!.at(-1)!.reply] :
    [...(script?.beats??[]),...(picked?.then??[]),...(script?.close??[])].slice(first===undefined?0:first+1).map(b=>b.text)
  const text=f.locator(action==='whisper'?'#line':'#whisper').filter({hasText:beats[0]})
  await text.waitFor()
  if(action==='whisper') await f.locator('#dialog[data-whisper="responding"]').waitFor()
  else await text.locator('.ch.is-on').first().waitFor()
  const visibleMs=Math.round(performance.now()-start)
  const evidence=ledger.journal.events(receipt.executionId)
  const calls=evidence.filter(e=>e.kind==='model_start').map(e=>z.object({role:z.string(),presetId:z.string()}).parse(e.data))
  const presets=calls.map(e=>e.presetId)
  const expected=action==='whisper'?'whisper':action==='openScene'?'opening':picked?'close':'continue'
  assert.ok(calls.some(e=>e.role==='writer' && e.presetId===(action==='whisper'?'whisper_writer':expected)))
  const pick=(row.input as {pick?: number | {kind:string}}).pick
  const viaGM=action==='openScene'||(action==='respondScene'&&typeof pick==='object'&&pick.kind==='custom')
  assert.equal(calls.some(e=>e.role==='gm'),viaGM)
  if(!live) {
    const model=settings!.read().slots.writer!.modelId
    const body=captures.findLast(c=>c.model===model && c.messages.some(m=>m.content.includes('本轮指定 '+expected)))
    assert.ok(body)
    assert.equal(body.messages[0].role,'system')
    const input=body.messages.at(-1)
    assert.equal(input?.role,'user')
    assert.ok(input.content.includes('本轮指定 '+expected))
    if(expected!=='whisper') {
      assert.ok(body.messages.some(m=>m.role==='user' && m.content.includes('<think_format>')))
    }
    assert.equal('tools' in body,false)
  }
  const providerCalls=calls.length
  metrics.push({action,presets,providerCalls,committedMs,firstVisibleMs:visibleMs,beatCount:beats.length})
  sampleRows.push({branch:current().branchId,action,input:row.input,beats,evidence:row.evidence})
  await writeFile(join(out,'timings.json'),JSON.stringify(metrics,null,2))
  await writeFile(join(out,'samples.json'),JSON.stringify(sampleRows,null,2))
  console.log(action,expected,committedMs,visibleMs)
  return {beats,turn}
}
async function readPages(beats:string[],close=false) {
  for(let i=1;i<beats.length;i++) {
    await advance()
    await f.locator('#whisper').filter({hasText:beats[i]}).waitFor()
  }
  if(close) await advance()
  else await options.waitFor()
}
const retryButton=f.getByRole('button',{name:'重新尝试',exact:true})
async function retryLimitedTurn(action:string,trigger:()=>Promise<void>,beforeRetry?:()=>Promise<void>) {
  const head=current().checkpointId
  const model=settings!.read().slots.writer!.modelId
  const before=captures.filter(c=>c.model===model).length
  const failed=await sendAndWait(action,trigger,500)
  await retryButton.waitFor()
  assert.equal((await failed.json()).kind,'rate_limit')
  assert.match(await f.locator('#confirmNote').innerText(),/429/)
  assert.equal(await f.getByRole('button',{name:'继续',exact:true}).count(),0)
  assert.equal(current().checkpointId,head)
  assert.equal(captures.filter(c=>c.model===model).length,before+1)
  const {clientRequestId,payload}=failed.request().postDataJSON()
  const gmCalls=captures.filter(c=>c.model==='gm').length
  const previous=captures.at(-1)!
  await beforeRetry?.()
  const result=await runTurn(action,()=>retryButton.click())
  const floor=ledger.history('local').find(row=>row.checkpointId===current().checkpointId)!
  if (action==='respondScene') {
    assert.equal(floor.receipt.clientRequestId,clientRequestId)
    assert.equal(captures.filter(c=>c.model==='gm').length,gmCalls)
    assert.deepEqual(captures.at(-1)!.messages,previous.messages)
  } else assert.notEqual(floor.receipt.clientRequestId,clientRequestId)
  assert.deepEqual(floor.input,payload)
  return result
}
try {
  await page.goto('http://127.0.0.1:'+hp+'/?view=play')
  await f.locator('[data-title-action="enter"]').click()
  await f.getByRole('button',{name:'跳过，直接进舱'}).click()
  const frame=page.frames().find(f=>f.url().includes('hosted=1'))!
  await frame.waitForFunction(()=>document.querySelector('#stage')?.getAttribute('data-route')==='play' && !document.querySelector('#stage')?.hasAttribute('data-routing'))
  await f.locator('#mapEntry').press('t')
  await f.locator('#whisperInput').fill('我把掌心贴到窗上，你看得到吗？')
  const whisper=()=>f.locator('#whisperInput').press('Enter')
  if (live) await runTurn('whisper',whisper)
  else {
    await retryLimitedTurn('whisper',whisper);assert.equal(whisperAttempts,3)
    const original=current()
    const open=page.getByRole('button',{name:'打开观测工作台'})
    await open.click()
    const turn=page.getByRole('region',{name:'主区导演流'}).locator('[data-checkpoint-id="'+original.checkpointId+'"]')
    await turn.hover()
    assert.equal(await turn.getByRole('button',{name:/重演本轮|重新生成/}).count(),0)
    assert.equal(read().whispersThisSlice?.length,1)
    await f.locator('#dialog[data-whisper="responding"]').waitFor()
    await page.getByRole('button',{name:'收起工作台'}).click()
  }
  await f.locator('#mapEntry').press('Enter')
  const map=f.locator('#stage[data-mode="map"] #map.has-model')
  await map.getByRole('button',{name:/人类生活区/}).click()
  await f.getByRole('button',{name:'餐厨',exact:true}).click()
  await f.locator('[data-relic-id="'+carried.id+'"]').click()
  await f.locator('[data-map-action="enter-room"]').click()
  const unexpectedPrelude = await frame.evaluateHandle(() => {
    const dialogue = document.querySelector('#dialog')!
    const seen = {text:''}
    new MutationObserver(() => {
      if (document.querySelector('#stage')?.getAttribute('data-scene') === 'prelude') {
        const text = dialogue.querySelector('#whisper')?.textContent?.trim()
        if (text) seen.text = text
      }
    }).observe(dialogue,{subtree:true,childList:true,characterData:true})
    return seen
  })
  const opening=await runTurn('openScene',async()=>{
    await sendAndWait('enterScene',()=>f.locator('#actionConfirm [data-answer="accept"]').click())
    await f.locator('#agentPresence').getByRole('heading',{name:'正在写下相处的第一幕'}).waitFor({timeout:3000})
    assert.equal(await f.locator('.stage[data-scene="prelude"] #dialog').isVisible(),false)
    if(!live) await page.screenshot({path:join(out,'dining-opening-loading.png')})
  })
  assert.deepEqual(await unexpectedPrelude.jsonValue(),{text:''})
  await unexpectedPrelude.dispose()
  if(!live) assert.deepEqual(captures.filter(c=>c.model==='gm').map(c=>c.reasoning_effort),[undefined,'none'])
  if (!live) {
    const original=current(),hyd=read().vitals.hyd
    const priorPath=ledger.branchPoints('local',original.branchId).slice(1)
    await page.getByRole('button',{name:'打开观测工作台'}).click()
    const turn=page.getByRole('region',{name:'场景子区'}).locator('[data-checkpoint-id="'+original.checkpointId+'"]')
    await turn.hover()
    const [replay]=await Promise.all([
      page.waitForResponse(r=>r.url().endsWith('/replay') && r.request().postDataJSON().operation==='reroll'),
      turn.getByRole('button',{name:'重新生成第一幕'}).click({timeout:6000}),
    ])
    assert.equal(replay.status(),200)
    assert.equal(current().branchId,original.branchId)
    assert.deepEqual(current().branches,original.branches)
    assert.notEqual(current().checkpointId,original.checkpointId)
    assert.equal(current().checkpointCount,original.checkpointCount)
    assert.deepEqual(ledger.branchPoints('local',original.branchId).slice(1),priorPath)
    await f.locator('#whisper').filter({hasText:opening.beats[0]}).waitFor()
    assert.equal(read().vitals.hyd,hyd)
    // The inherited opening has a floor but no local execution in this branch.
    const inherited=page.getByRole('region',{name:'场景子区'}).locator('[data-checkpoint-id="'+current().checkpointId+'"]')
    await inherited.hover()
    await sendAndWait('fork',()=>inherited.getByRole('button',{name:'从此处分叉'}).click())
    await inherited.hover()
    const preserved=current()
    declineOpening=true
    const [failed]=await Promise.all([
      page.waitForResponse(r=>r.url().endsWith('/replay') && r.request().postDataJSON().operation==='reroll'),
      inherited.getByRole('button',{name:'重新生成第一幕'}).click(),
    ])
    assert.equal((await failed.json()).kind,'rate_limit')
    await page.getByRole('button',{name:'重试本轮'}).waitFor()
    assert.deepEqual(current(),preserved)
    assert.equal(await retryButton.isVisible(),false)
    assert.equal(commands.filter(x=>x==='openScene').length,1)
    const prompt=captures.at(-1)!.messages, before=captures.length
    const [retried]=await Promise.all([
      page.waitForResponse(r=>r.url().endsWith('/replay') && r.request().postDataJSON().operation==='resume'),
      page.getByRole('button',{name:'重试本轮'}).click(),
    ])
    assert.equal(retried.status(),200)
    assert.equal(current().branchId,preserved.branchId)
    assert.deepEqual(current().branches,preserved.branches)
    assert.notEqual(current().checkpointId,preserved.checkpointId)
    assert.equal(captures.length,before+1)
    assert.deepEqual(captures.at(-1)!.messages,prompt)
    assert.equal(read().vitals.hyd,hyd)
    await page.getByRole('button',{name:'收起工作台'}).click()
    await f.locator('#whisper').filter({hasText:opening.beats[0]}).waitFor()
  }
  const p1=current(), costs=read().vitals.hyd, before=count(), sent=commands.length
  assert.equal(read().turn!.presentedItemId,carried.id)
  assert.equal(read().turn!.beat,read().turn!.script!.beats.length-1)
  await readPages(opening.beats)
  assert.equal(count(),before);assert.equal(commands.length,sent)
  const input=f.getByRole('textbox',{name:'自由回应'})
  const continuation=await runTurn('respondScene',async()=>{
    if(live) {await input.fill('我把杯子移到光底下，你看见什么了？');await input.press('Enter')}
    else await options.getByText('把水放近',{exact:true}).click()
  })
  await readPages(continuation.beats)
  const visibleChoices = await options.locator('.choice:visible .choice__text').allTextContents()
  assert.ok(visibleChoices.length<=3)
  if(!live) {
    assert.deepEqual(visibleChoices,['把水放近','递给她银勺','转动浅杯'])
    await suggestion.waitFor()
    assert.ok(await input.isEditable())
    assert.equal(await options.locator('.choice:visible:enabled').count(),3)
  }
  await page.mouse.move(760,200)
  await page.screenshot({path:join(out,'dining-choice.png')})
  if(!live) await page.screenshot({path:join(out,'dining-choice-detail.png'),clip:{x:1040,y:210,width:360,height:365}})
  const end=await runTurn('respondScene',()=>sayFarewell(live ? leaveScene : suggestion))
  if(!live) {
    const deadline=Date.now()+20000
    while(!ledger.history('local').some(row=>row.action==='commit_scene_settlement')) {
      assert.ok(Date.now()<deadline && !ledger.pendingError('local'),'GM 应在末页确认前提交场结算')
      await pause(25)
    }
    assert.equal(read().phase,'theatre');assert.equal(read().snapshots.length,0)
  }
  await sendAndWait('completeScene',()=>readPages(end.beats,true))
  await f.locator('#ledgerEnter').waitFor();assert.equal(read().snapshots.length,1)
  await page.getByRole('button',{name:'打开观测工作台'}).click()
  async function verifyPublicFloors(archived:boolean) {
    const rows=ledger.history('local')
    const scene=page.getByRole('region',{name:'场景子区'})
    if(await scene.isVisible()) await page.getByRole('button',{name:'返回主区'}).click()
    const main=page.getByRole('region',{name:'主区导演流'})
    const card=main.locator(archived ? '.zone-card[data-archived="true"]' : '.zone-card:not([data-archived])')
    await card.waitFor();assert.equal(await card.count(),1)
    assert.equal(await main.locator('.scene-event article').count(),1)
    assert.doesNotMatch(await main.innerText(),/本场观察已提交|读完本场|打开星图|reasoning_effort|rate limit/i)
    if(archived && !live) {
      assert.equal(await card.getByRole('heading').innerText(),'餐厨 · '+sceneProposal.title)
      assert.match(await card.innerText(),/共 3 轮 · 2 幕/)
      await card.getByText('下次还来。',{exact:true}).waitFor()
      await card.getByRole('button',{name:'查看原始交付结构'}).click()
      const original=await card.getByLabel('GM 原始工具参数与守门结果').innerText()
      assert.deepEqual(JSON.parse(original).arguments,sceneProposal)
      await card.getByRole('button',{name:'返回复盘阅读态'}).click()
    }
    const openingTurn=main.locator('.ask-turn:has([data-zone-card])')
    assert.match(await openingTurn.locator('.ask-q').innerText(),/前往餐厨/)
    assert.equal(await main.locator('.player-origin,.player-choice').count(),0)
    for(const row of rows.filter(r=>r.presentation.pages.length && !r.presentation.display.zone)) {
      const turn=main.locator('[data-turn-id="'+row.receipt.executionId+'"]')
      assert.deepEqual(await turn.locator('.writer-page .line').allTextContents(),row.presentation.pages.flatMap(p=>p.blocks.map(b=>b.text)))
    }
    await card.getByRole('button',{name:archived ? '查看回放 · 餐厨' : '回到现场 · 餐厨'}).click()
    for(const row of rows.filter(r=>r.presentation.display.zone && r.presentation.pages.length)) {
      const turn=scene.locator('[data-turn-id="'+row.receipt.executionId+'"]')
      await turn.waitFor()
      assert.deepEqual(await turn.locator('.writer-page .line').allTextContents(),row.presentation.pages.flatMap(p=>p.blocks.map(b=>b.text)))
      if (row.action==='openScene') assert.equal(await turn.locator('.player-message').count(),0)
      else {
        assert.equal(await turn.locator('.ask-q').innerText(),row.presentation.display.text)
        if (row.presentation.display.playerOrigin?.method==='option') {
          assert.match(await turn.locator('.message-type').innerText(),/选项/)
        }
      }
      assert.equal(await turn.locator('.ask-tool-group,.cues').count(),0)
      await turn.hover()
      await turn.getByRole('button',{name:'查看模型原文',exact:true}).click()
      assert.equal(await page.getByLabel('模型返回原文').textContent(),row.presentation.pages[0].rawText)
      await page.keyboard.press('Escape')
    }
    assert.equal(await page.locator('.public-reply[data-scope="agent"]').count(),0)
  }
  await page.getByRole('region',{name:'主区导演流'}).locator('.zone-card[data-archived="true"]').screenshot({path:join(out,'dining-archive.png')})
  await verifyPublicFloors(true)
  await page.locator('[data-checkpoint-id="'+p1.checkpointId+'"]').hover()
  await sendAndWait('fork',()=>page.locator('[data-checkpoint-id="'+p1.checkpointId+'"]').getByRole('button',{name:'从此处分叉'}).click())
  assert.notEqual(current().branchId,p1.branchId)
  await verifyPublicFloors(false)
  await page.getByRole('button',{name:'收起工作台'}).click()
  await options.waitFor();assert.equal(read().snapshots.length,0);assert.equal(read().vitals.hyd,costs)
  assert.equal(current().checkpointId,p1.checkpointId);assert.equal(read().turn!.presentedItemId,carried.id)
  if(!live) settlementGate=new Promise(resolve=>{releaseSettlement=resolve})
  await input.fill(live?'我们今天就到这里吧，我送你回去休息。':'今天回去吧')
  declineFree=!live
  const spoken=live ? await runTurn('respondScene',()=>input.press('Enter')) : await retryLimitedTurn('respondScene',()=>input.press('Enter'),async()=>{
    assert.equal(await f.locator('input[aria-label="自由回应"]').inputValue(),'今天回去吧')
    await f.getByRole('button',{name:'打开工作台调模型'}).click()
    await page.getByRole('heading',{name:'模型与供应商'}).waitFor()
    await page.getByRole('button',{name:'Writer',exact:true}).click()
    await page.getByRole('menuitemradio',{name:'本地替身 / writer-next',exact:true}).click()
    await page.getByRole('button',{name:'编辑连接 本地替身'}).click()
    await page.getByRole('button',{name:'GM 工具传输'}).click()
    await page.getByRole('menuitemradio',{name:'文本兼容'}).click()
    await page.getByRole('button',{name:'保存设置'}).click()
    await retryButton.waitFor()
  })
  assert.equal(spoken.turn?.closingDecisionId,undefined)
  await readPages(spoken.beats)
  declineFarewell=!live
  let farewell
  if (live) farewell=await runTurn('respondScene',sayFarewell)
  else {
    const before=current().checkpointId
    // Wait for the inline indicator after the confirmation fades before rejecting the close.
    farewellGate=new Promise(resolve=>{releaseFarewell=resolve})
    const failed=await sendAndWait('respondScene',async()=>{
      await sayFarewell()
      await f.locator('#dialog[data-agent-loading="true"]').waitFor()
      releaseFarewell!()
      farewellGate=undefined
    },500)
    await retryButton.waitFor()
    assert.equal(current().checkpointId,before)
    await page.getByRole('button',{name:'打开观测工作台'}).click()
    const retry=page.getByRole('button',{name:'重试本轮'})
    await retry.waitFor()
    await page.locator('.panel').screenshot({path:join(out,'retry-actions.png')})
    const retryResult=()=>page.waitForResponse(r=>r.url().endsWith('/replay') && r.request().postDataJSON().operation==='retry')
    farewellGate=new Promise(resolve=>{releaseFarewell=resolve})
    declineFarewell=true
    const rejected=retryResult()
    const providerCalls=captures.length
    await retry.click()
    await retryButton.waitFor({state:'hidden'})
    await f.locator('#dialog[data-agent-loading="true"]').waitFor()
    assert.equal(current().checkpointId,before)
    const staleCommand=failed.request().postDataJSON()
    const duplicate=()=>page.evaluate(async command=>{
      const response=await fetch('/api/command',{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({...command,clientRequestId:crypto.randomUUID()})})
      return {status:response.status,body:await response.json()}
    },staleCommand)
    await f.locator('#dialog').press('ArrowRight')
    assert.deepEqual(await duplicate(),{status:500,body:{code:'UNAVAILABLE',retryable:true}})
    assert.equal(captures.length,providerCalls+1)
    releaseFarewell!()
    farewellGate=undefined
    assert.equal((await rejected).status(),500)
    await retryButton.waitFor()
    const completed=retryResult()
    await retry.click()
    assert.equal((await completed).status(),200)
    await retryButton.waitFor({state:'hidden'})
    await page.locator('.ask-fail').waitFor({state:'hidden'})
    const row=ledger.history('local').find(item=>item.checkpointId===current().checkpointId)!
    assert.notEqual(row.receipt.clientRequestId,failed.request().postDataJSON().clientRequestId)
    assert.deepEqual(row.input,failed.request().postDataJSON().payload)
    assert.deepEqual(await duplicate(),{status:409,body:{code:'HEAD_STALE',retryable:true}})
    const attempts=ledger.executions('local',current().branchId).filter(item=>{
      const start=item.events[0]?.data as {expectedCheckpointId?:string;action?:string}
      return start?.expectedCheckpointId===before && start.action==='respondScene'
    })
    assert.deepEqual(attempts.map(item=>item.status),['failed','failed','done'])
    const turn=read().turn!
    farewell={turn,beats:turn.script!.exitChoice!.then!.map(beat=>beat.text)}
    await page.getByRole('button',{name:'收起工作台'}).click()
  }
  assert.ok(farewell.turn?.closingDecisionId)
  await sendAndWait('completeScene',()=>readPages(farewell.beats,true))
  if(!live) {
    assert.equal(read().snapshots.length,0);assert.equal(read().turn?.journalRequested,true)
    await f.locator('#dialog[data-agent-loading="true"]').waitFor()
    declineSettlement=true
    releaseSettlement!()
    await retryButton.waitFor()
    assert.equal(read().snapshots.length,0)
    await sendAndWait('retrySceneNotes',()=>retryButton.click())
  }
  await f.locator('#ledgerEnter').waitFor();assert.equal(read().snapshots.length,1)
  await page.screenshot({path:join(out,'dining-journal.png')})
  await f.locator('#ledgerEnter').click()
  await f.locator('#stage[data-mode="web"]').waitFor()
  const greeting=new Promise<void>(resolve=>{releaseGreeting=resolve})
  let delivered:Promise<import('playwright').Response>|undefined
  if (!live) {
    // Hold the host request after the surface sent it, then dismiss playback
    // and immediately end the season, as in observation 7.
    await page.route('**/api/command',async route=>{
      if (route.request().postDataJSON().action==='greetWhisper') await greeting
      await route.continue()
    })
    const sent=page.waitForRequest(r=>r.url().endsWith('/api/command') && r.postDataJSON()?.action==='greetWhisper')
    delivered=page.waitForResponse(r=>r.url().endsWith('/api/command') && r.request().postDataJSON()?.action==='greetWhisper')
    await frame.evaluate(()=>{
      const lutie=(window as any).Lutie
      lutie.Web.close()
      void lutie.requestProactiveWhisper('after_scene',{force:true})
    })
    assert.equal((await sent).postDataJSON().payload.reason,'after_scene')
    await frame.evaluate(()=>(window as any).Lutie.Web.open())
  }
  const needsConfirm=read().inspiration>0
  const finished=page.waitForResponse(r=>r.url().endsWith('/api/command') && r.request().postDataJSON()?.action==='finishSceneSeason')
  await f.locator('.web__finish').click()
  if(needsConfirm) await f.locator('#actionConfirm [data-answer="accept"]').click()
  await f.locator('#agentPresence').getByRole('heading',{name:'正在整理本季星图'}).waitFor()
  if (delivered) {
    assert.equal(commands.filter(x=>x==='finishSceneSeason').length,0)
    releaseGreeting!()
    const {receipt}=await (await delivered).json()
    assert.equal((await finished).request().postDataJSON().expectedCheckpointId,receipt.checkpointId)
    assert.equal(commands.filter(x=>x==='finishSceneSeason').length,1)
  }
  assert.equal((await finished).status(),200)
  await page.getByRole('button',{name:'打开观测工作台'}).click()
  await verifyPublicFloors(true)
  assert.equal(read().slice,6)
  if(!live) assert.equal(read().inspirationBonus,2)
  assert.equal(commands.filter(x=>x==='enterScene').length,1)
  assert.equal(commands.filter(x=>x==='openScene').length,1)
  if (!live) {
    const textGM = captures.filter(c => c.model === 'gm' && c.stop?.[0] === '</tool_call>')
    assert.equal(textGM.some(c => c.messages.at(-1)?.content.includes('今天回去吧')),false)
    const actions = textGM.map(c => JSON.parse(c.messages.at(-1)!.content).event.action)
    assert.ok(actions.includes('commit_scene_settlement'))
    assert.ok(actions.includes('finishSceneSeason'))
    const settlement=textGM[actions.lastIndexOf('commit_scene_settlement')].messages
    const season=textGM[actions.indexOf('finishSceneSeason')].messages
    assert.deepEqual(season.slice(0,settlement.length),settlement)
    const added=JSON.parse(season.at(-1)!.content)
    assert.equal(added.context.本场,undefined)
    assert.equal(added.context.世界书,undefined)
    // Settlement already covers the room. Only the later greeting belongs
    // in the new performance delta.
    const performed=added.records.filter((r:{performance?:unknown})=>r.performance)
    assert.deepEqual(performed.map((r:{action:string})=>r.action),['greetWhisper'])
    assert.match(JSON.stringify(performed[0].performance),/手心有一点暖/)
    assert.ok(textGM.every(c => !c.tools && !c.tool_choice))
    assert.ok(captures.filter(c => c.model !== 'gm').every(c => !c.tools && !c.stop))
  }
  assert.deepEqual(errors,[])
  if(!live) {
    await writeFile(join(out,'mock-requests.json'),JSON.stringify(captures,null,2))
    const old=current(), modelCalls=captures.length
    await page.getByRole('button',{name:'收起工作台'}).click()
    await frame.evaluate(()=>{location.hash='#/title'})
    await f.getByRole('button',{name:'新开一局',exact:true}).click()
    await sendAndWait('newObservation',()=>f.locator('#actionConfirm').getByRole('button',{name:'新开一局'}).click())
    await f.getByRole('button',{name:'跳过，直接进舱'}).click()
    const opening=current()
    assert.equal(opening.branches.find(branch=>branch.id===opening.branchId)?.name,'开局 2')
    assert.equal(db.prepare('SELECT head FROM branches WHERE id=?').get(old.branchId)?.head,old.checkpointId)
    assert.equal(opening.checkpointCount,1)
    await page.getByRole('button',{name:'打开观测工作台'}).click()
    await page.getByRole('button',{name:'当前分支'}).click()
    await sendAndWait('fork',()=>page.getByRole('menuitem',{name:'从当前处分叉'}).click())
    await page.getByRole('button',{name:'当前分支'}).click()
    const child=page.getByRole('menuitemradio',{name:'开局 2 - 分支 1',exact:true})
    await child.waitFor()
    assert.equal(await child.getAttribute('aria-checked'),'true')
    assert.equal(captures.length,modelCalls)
  }
  // Release the dining iframe and its WebGL surfaces before the long room tour.
  if (!live) await page.close()
  if (!live) await (await import('./rooms-ui')).verifyRooms(browser,out,free)
  if (!live) await (await import('./outings-ui')).verifyOutings(browser,out,free)
  if (!live) await (await import('./tides-ui')).verifyTides(browser,out,free)
  if (!live) await (await import('./ending-ui')).verifyEnding(browser,out,free)
  if (!live) await (await import('./next-run-ui')).verifyNextRun(browser,out,free)
  console.log('verified real iframe P1, local pages +0, A/B choices, both closing orders, four wire samples and shared retry budget')
} catch(e) {
  console.error('commands',commands,'phase',read().phase,'background',ledger.pendingError('local')?'failed':'idle')
  if (!page.isClosed()) await page.screenshot({path:join(out,'failure.png'),timeout:3000}).catch(()=>{})
  throw e
} finally {
  releaseGreeting?.()
  releaseFarewell?.();releaseSettlement?.();await browser.close();site.hostServer.close();site.surfaceServer?.close();if(provider.listening)provider.close();db.close()
  await rm(tmp,{recursive:true,force:true})
}
