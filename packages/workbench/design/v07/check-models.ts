import {strict as assert} from 'node:assert'
import {join} from 'node:path'
import type {Page} from 'playwright'

// Measured on the pinned RP ProviderCenter at 1440 × 900 with one selected
// connection and one model. Verify page composition and actual editor actions.
export async function verifyModels(page:Page,output?:string) {
  await page.goto('http://127.0.0.1:4337/')
  await page.getByTitle('模型与供应商',{exact:true}).click()
  const close=page.getByTitle('Close Model Providers')
  await close.waitFor()
  await page.locator('.provider-row').filter({hasText:'OpenAI'}).click()
  await page.mouse.move(2,2)
  await page.evaluate(()=>document.fonts.ready)
  const measures=await page.evaluate(selectors=>selectors.map(sel=>{
    const el=document.querySelector(sel)!, box=el.getBoundingClientRect(), style=getComputedStyle(el)
    return {box:[box.x,box.y,box.width,box.height].map(Math.round),minHeight:style.minHeight,pad:style.padding,gap:style.gap,font:style.fontSize}
  }),['.provider-sidebar','.provider-row','.provider-detail-icon','.provider-field input','.provider-model-card',
      '.provider-workbench','.provider-pane-head','.provider-editor-head h3'])
  assert.deepEqual(measures[1].box.slice(0,3),[54,184,272]);assert.equal(measures[1].minHeight,'48px')
  assert(Math.abs(measures[1].box[3]-49)<=1) // native text metrics in headed and headless Edge
  assert.deepEqual([measures[0].box,...measures.slice(2,5).map(m=>m.box)],[
    [48,99,284,801],[357,117,40,40],[357,237,1059,26],[357,518,1059,96]])
  assert.deepEqual([measures[5].pad,measures[1].gap,measures[6].gap,measures[7].font],['14px 24px 48px','8px','12px','17px'])
  if(output)await page.screenshot({path:join(output,'model-providers.png'),animations:'disabled'})
  const key=page.getByLabel('API Key',{exact:true}), save=page.getByRole('button',{name:'Save Provider',exact:true})
  await key.fill('sample-for-preview-only')
  await save.click();await page.waitForFunction(()=>document.querySelector<HTMLInputElement>('input[type=password]')?.value==='')
  await page.getByRole('button',{name:'Fetch Models',exact:true}).click()
  await page.getByText('discovered-preview',{exact:true}).first().waitFor()
  await page.getByRole('button',{name:'Add Model',exact:true}).click()
  await page.getByLabel('Remote Model ID').fill('smoke-writer')
  await page.getByRole('button',{name:'Add Model Target',exact:true}).click()
  await page.locator('.provider-model-name').filter({hasText:'smoke-writer'}).waitFor()
  await page.getByRole('button',{name:'Rename provider'}).click()
  await page.getByRole('textbox',{name:'Provider Name',exact:true}).fill('OpenAI Preview')
  await page.getByRole('button',{name:'Save provider name',exact:true}).click()
  await page.locator('.provider-title-line').getByText('OpenAI Preview',{exact:true}).waitFor()
  await page.getByTitle('模型槽位',{exact:true}).click()
  await page.getByLabel('Writer',{exact:true}).selectOption({label:'OpenAI Preview / smoke-writer'})
  await page.getByTitle('Close 模型槽位').click()
  await page.locator('.home-command-field').waitFor()
  await page.locator('.home-application-row').first().click()
  await page.getByRole('button',{name:'继续 窗边的浅杯',exact:true}).click()
  const picker=page.locator('.ask-model')
  assert.match(await picker.innerText(),/smoke-writer/)
  await picker.click();await page.getByRole('menuitem',{name:'管理模型',exact:true}).click()
  await close.waitFor();await close.click();await picker.waitFor()
  assert(await picker.evaluate(el=>el===document.activeElement))

  await page.setViewportSize({width:390,height:700});await picker.click()
  await page.getByRole('menuitem',{name:'管理模型',exact:true}).click()
  await page.locator('.provider-row').filter({hasText:'DeepSeek'}).click()
  const editor=page.getByLabel('Base URL',{exact:true})
  await editor.scrollIntoViewIfNeeded()
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390)
  assert(await editor.evaluate(el=>{const b=el.getBoundingClientRect();return b.x>=0&&b.right<=innerWidth}))
  await close.click();await page.setViewportSize({width:1440,height:900})
}
