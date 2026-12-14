import type {FrameLocator} from 'playwright'

// Reduced motion can show and hide the whole ceremony between Playwright polls.
export async function throughSeason(frame:FrameLocator, finish:()=>Promise<void>) {
  const sequence = frame.locator('#seasonSequence')
  const element = await sequence.elementHandle()
  const owner = await element.ownerFrame()
  if (!owner) throw Error('换季画面未挂载')
  const record = await element.evaluateHandle(layer=>{
    if (!(layer instanceof HTMLElement) || !layer.hidden) throw Error('换季前遮罩应处于隐藏态')
    const changes: boolean[] = []
    const observer = new MutationObserver(()=>{
      if (!layer.hidden && layer.getClientRects().length) changes.push(true)
      if (layer.hidden && changes.length) changes.push(false)
    })
    observer.observe(layer,{attributes:true,attributeFilter:['hidden']})
    return {changes,observer}
  })
  try {
    await finish()
    await owner.waitForFunction(({changes})=>changes.includes(false),record)
  } finally {
    await record.evaluate(({observer})=>observer.disconnect())
    await record.dispose()
    await element.dispose()
  }
}
