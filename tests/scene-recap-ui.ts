import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {resolve} from 'node:path'
import {chromium} from 'playwright'
import type {Recap} from '../packages/protocol/src/index'
import {sceneProposal} from './zone-fixture'

const url='http://127.0.0.1:'+Number(process.env.STAGE_PREVIEW_PORT ?? 4337)
const config=await (await fetch(url+'/api/bootstrap')).json()
assert.deepEqual(config.modelLabels,['Mock GM','Mock Writer'])
const out=resolve(process.env.STAGE_SHOTS_DIR ?? 'test-results/scene-recap')
await mkdir(out,{recursive:true})
const browser=await chromium.launch({headless:!process.env.STAGE_HEADED,channel:process.env.STAGE_BROWSER_CHANNEL})
try {
  const page=await browser.newPage({viewport:{width:1440,height:760},deviceScaleFactor:2,reducedMotion:'reduce'})
  await page.goto(url+'/?view=runtime')
  const main=page.getByRole('region',{name:'主区导演流'})
  const cluster=main.locator('.scene-event')
  const title=`餐厨 · ${sceneProposal.title}`
  const card=cluster.getByRole('article',{name:title})
  await card.getByRole('heading',{name:title}).waitFor()
  await page.evaluate(()=>document.fonts.ready)
  assert.equal(await main.locator('.ask-turn').count(),2)
  assert.doesNotMatch(await main.innerText(),/打开星图|读完本场|本场观察|已提交/)
  assert.equal(await cluster.getByRole('article').count(),1)
  assert.equal(await cluster.locator('.ask-a-acts').count(),0)
  assert.equal(await card.getByRole('heading').count(),1)
  assert.ok(!(await card.innerText()).includes(sceneProposal.overview))

  const first=card.getByRole('listitem').nth(0), second=card.getByRole('listitem').nth(1)
  const firstToggle=first.getByRole('button',{name:'杯底的光',exact:true})
  const secondToggle=second.getByRole('button',{name:'窗上的雨声',exact:true})
  assert.equal(await firstToggle.getAttribute('aria-expanded'),'false')
  assert.equal(await secondToggle.getAttribute('aria-expanded'),'true')
  assert.doesNotMatch(await firstToggle.innerText(),/稳固认知/u)
  assert.match(await second.innerText(),/GM 推演提案[\s\S]*守门后实际生效差分/u)
  assert.match(await second.getByLabel('本幕实际生效差分').innerText(),/\/graph\/satellites\//u)
  assert.match(await second.innerText(),/明天再听。[\s\S]*生成伴星[\s\S]*杯沿的亮纹/u)
  assert.match(await card.innerText(),/共 4 轮 · 2 幕/u)
  const jump=second.getByRole('button',{name:'定位到第 2–4 轮'})
  const style=()=>jump.evaluate(el=>{
    const css=getComputedStyle(el)
    return [css.borderTopWidth,css.backgroundColor,css.color,css.fontSize]
  })
  assert.deepEqual(await style(),['0px','rgba(0, 0, 0, 0)','rgb(128, 128, 128)','12px'])
  await jump.hover()
  await page.waitForFunction(()=>document.querySelector('.episode-jump:hover'))
  assert.deepEqual(await style(),['0px','rgb(40, 40, 40)','rgb(224, 224, 224)','12px'])
  const nodes=[cluster.locator('.player-message'),cluster.locator(':scope > .turn-process'),card]
  for(let i=1;i<nodes.length;i++) {
    const previous=(await nodes[i-1].boundingBox())!, current=(await nodes[i].boundingBox())!
    assert.ok(Math.abs(current.y-previous.y-previous.height-9)<1)
  }
  await page.mouse.move(500,100)
  await cluster.screenshot({path:resolve(out,'dining-archive.png')})

  await firstToggle.click()
  assert.equal(await firstToggle.getAttribute('aria-expanded'),'true')
  assert.equal(await page.getByRole('region',{name:'场景子区'}).count(),0)
  assert.match(await first.innerText(),/遮住亮纹[\s\S]*稳固认知/u)
  await card.getByRole('button',{name:'查看原始交付结构'}).click()
  const raw=JSON.parse(await card.locator('pre').innerText())
  assert.equal(raw.tool,'commit_scene_settlement')
  assert.deepEqual(raw.arguments,sceneProposal)
  assert.ok(raw.guard.auditLog.includes('focusStar · 焦点未点亮'))
  await card.getByRole('button',{name:'已核对本场结算'}).waitFor()
  await card.getByRole('button',{name:'返回复盘阅读态'}).click()
  assert.equal(await firstToggle.getAttribute('aria-expanded'),'true')
  await firstToggle.click()
  await jump.click()
  await page.getByRole('region',{name:'场景子区'}).getByText('听听看，窗上的雨和杯沿是不是一个声音？',{exact:true}).waitFor()

  const small=await browser.newPage({viewport:{width:375,height:760},reducedMotion:'reduce'})
  await small.route('**/api/history',async route=>{
    const response=await route.fetch()
    const history=await response.json() as {cards:{settlement?:{presentation:{recap?:Recap}}}[]}
    for(const {settlement} of history.cards) {
      if(!settlement) continue
      const {presentation}=settlement
      if(presentation.recap?.title!==sceneProposal.title) continue
      presentation.recap.episodes=[{...presentation.recap.episodes[1],startTurn:1}]
    }
    await route.fulfill({response,json:history})
  })
  await small.goto(url+'/?view=runtime')
  const single=small.getByRole('region',{name:'主区导演流'}).getByRole('article',{name:title})
  await single.getByText('明天再听。',{exact:true}).waitFor()
  assert.match(await single.innerText(),/共 4 轮 · 1 幕[\s\S]*生成伴星/u)
  assert.equal(await single.locator('.episode-toggle, .episode-jump').count(),0)
  assert.ok(await single.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
  console.log('已验证单张归档卡、多幕预览与单幕正文、原始交付、轮次定位',out)
} finally {await browser.close()}
