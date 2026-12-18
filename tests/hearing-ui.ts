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
      await press('收起工作台')
      await act('答复')
      await act('签署')
      await frame.getByText('证词已采纳').waitFor()
      await act('读回笔录')
      await frame.getByText('第 1 轮').waitFor()
      await act('答复')
      await act('签署')
      await frame.getByText('证词已采纳').waitFor()
      assert.deepEqual(errors,[])
      console.log('Passed courtroom lobby, port, narrator, two turns, archive and folio fork',{vocabulary})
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
