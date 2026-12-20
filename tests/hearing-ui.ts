import assert from 'node:assert/strict'
import {createServer} from 'node:net'
import {chromium} from 'playwright'
import {hearingFixture} from './hearing-fixture'
import {serveStage} from '../packages/server/src/site'

function free() {
  return new Promise<number>(resolve=>{
    const server=createServer().listen(0,'127.0.0.1',()=>{
      const {port}=server.address() as {port:number}
      server.close(()=>resolve(port))
    })
  })
}

const browser=await chromium.launch()
try {
  for (const vocabulary of [false,true]) {
    const {ledger,root,info,inspector,dispose}=await hearingFixture({vocabulary})
    const port=await free()
    const site=await serveStage(ledger,info,{root,surfaceRoot:root,port,surfacePort:await free(),inspector:true,vocabulary:inspector})
    const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'})
    page.setDefaultTimeout(8000)
    const errors:string[]=[]
    page.on('pageerror',error=>errors.push(error.message))
    page.on('response',r=>{if (!r.ok() && r.status()!==304) errors.push(r.status()+' '+r.url())})
    try {
      await page.goto('http://127.0.0.1:'+port)
      const press=(name:string)=>page.getByRole('button',{name,exact:true}).click()
      await press('临时法庭 会话')
      await press('新建观测会话')
      await press('创建并进入')
      const frame=page.frameLocator('iframe')
      const act=(name:string)=>frame.getByRole('button',{name,exact:true}).click()
      await act('开庭')
      assert.equal(await frame.locator('main').evaluate(el=>getComputedStyle(el).padding),'20px')
      await act('发问')
      await act('保存笔录')
      await frame.getByRole('button',{name:'读回笔录',disabled:false}).waitFor()
      await press('打开观测工作台')
      await page.getByText('当时你在哪里？',{exact:true}).first().waitFor()
      await page.locator('.writer-page .narrative').filter({hasText:'书记员记录在案。'}).first().waitFor()
      const meter=page.getByRole('button',{name:'GM 上下文占用'})
      await meter.hover()
      const budget=page.getByRole('tooltip').filter({hasText:'输入预算'})
      await budget.waitFor()
      assert.match(await budget.innerText(),/241,808/)
      assert.match(await budget.innerText(),/250,000/)
      await page.keyboard.press('Escape')
      await budget.waitFor({state:'hidden'})
      const compact=async(name:string)=>{
        await press('工作台选项')
        await page.getByRole('menuitem',{name,exact:true}).click()
      }
      await compact('本场结束后压缩')
      await compact('取消压缩预约')
      await compact('本场结束后压缩')
      await page.getByRole('region',{name:'场景子区'}).waitFor()
      await press('工作台选项')
      await page.getByRole('menuitem',{name:'取消压缩预约'}).waitFor()
      await page.keyboard.press('Escape')
      assert.equal(await page.getByText('已预约本场结束后压缩').count(),0)
      await press('返回主区')
      await page.getByText('已预约本场结束后压缩').waitFor()
      await press('收起工作台')
      await act('答复')
      await act('签署')
      await frame.getByText('证词已采纳').waitFor()
      await press('打开观测工作台')
      const memory=page.getByRole('button',{name:/手动压缩/})
      await memory.click()
      await press('展开全文')
      await page.getByText(/【归档落点】/).waitFor()
      assert.equal(await page.locator('.memory-memo button').count(),0)
      const citation=page.locator('.memory-memo abbr').first()
      assert.match(await citation.innerText(),/^\[\d+\]$/)
      assert.match(await citation.getAttribute('title') ?? '',/^来源 \[\d+\] · .+/)
      assert.deepEqual(await page.getByRole('tablist',{name:'压缩内容'}).getByRole('tab').allTextContents(),['记忆','用量'])
      await page.getByRole('tab',{name:'用量'}).click()
      await page.getByText('模拟 · 1 次',{exact:true}).waitFor()
      await page.getByRole('button',{name:/查看回放/}).first().click()
      await page.getByRole('region',{name:'场景子区'}).waitFor()
      assert.equal(await memory.count(),0)
      await press('收起工作台')
      await act('读回笔录')
      await frame.getByText('第 1 轮').waitFor()
      await act('答复')
      await act('签署')
      await frame.getByText('证词已采纳').waitFor()
      await press('打开观测工作台')
      await compact('压缩上下文')
      await memory.waitFor()
      assert.equal(await memory.count(),1)
      await press('工作台选项')
      await page.getByRole('menuitem',{name:/暂无新增记录/,disabled:true}).waitFor()
      if (!vocabulary) {
        const lobby='http://127.0.0.1:'+port+'/?work=0'
        await page.goto(lobby)
        await page.locator('.records-hub-row').first().click()
        await press('新建分支')
        await press('新建并进入')
        await frame.getByText('证词已采纳').waitFor()
        await page.goto(lobby)
        await page.locator('.records-hub-row').first().click()
        const branch=page.locator('.branch-map-node').filter({hasText:'分支 1'})
        await branch.waitFor()
        await press('隐藏分支')
        await press('隐藏')
        await branch.waitFor({state:'hidden'})
        await press('已隐藏 1')
        await page.getByRole('menuitem',{name:/分支 1/}).click()
        await branch.waitFor()
        assert.equal(await page.locator('.branch-map-node').count(),2)
      }
      assert.deepEqual(errors,[])
      console.log('Passed courtroom lobby, port, narrator, two turns, archive and folio restore',{vocabulary})
    } catch (error) {
      console.error(errors,(await page.locator('body').innerText()).slice(0,380))
      throw error
    } finally {
      await page.close()
      site.hostServer.close()
      site.surfaceServer?.close()
      await dispose()
    }
  }
} finally {await browser.close()}
