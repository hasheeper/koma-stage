import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { chromium, type Browser, type Frame, type Page } from 'playwright'
import { database } from '../packages/server/src/database'
import { loadApp } from '../packages/server/src/app-package'
import { Ledger } from '../packages/server/src/ledger'
const lutie = resolve(process.env.LUTIE_ROOT ?? '../project-lutie')
const app = join(lutie, 'dist-koma/lutie.koma-app')
const out = resolve('test-results/step1')
await mkdir(out, { recursive: true })
async function freePort() {
  const s = createServer()
  s.listen(0, '127.0.0.1')
  await once(s, 'listening')
  const address = s.address()
  assert(address && typeof address !== 'string')
  await new Promise<void>((r) => s.close(() => r()))
  return address.port
}
async function until<T>(read: () => T | Promise<T>, condition: (x: T) => boolean) {
  const end = Date.now() + 20000
  let value: T
  do {
    value = await read()
    if (condition(value)) return value
    await new Promise((r) => setTimeout(r, 65))
  } while (Date.now() < end)
  throw Error('Timed out: ' + String(JSON.stringify(value)).slice(0, 300))
}
async function scenario(browser: Browser, mode: 'regular' | 'sealed' | 'pure' | 'vite') {
  const data = await mkdtemp(join(tmpdir(), 'koma-observe-'))
  const port = await freePort(),
    sp = await freePort(),
    origin = 'http://127.0.0.1:' + port,
    surface = 'http://127.0.0.1:' + sp
  if (mode === 'sealed') {
    const { extension, info } = await loadApp(app)
    const { playSample } = await import(
      pathToFileURL(join(lutie, 'prototype/js/v3-play-samples.js')).href
    )
    const ledger = new Ledger(database(join(data, 'stage.sqlite')), extension, info.release)
    ledger.mount('local', 'seed', { game: playSample('cradle').initial, prologueSeen: false })
    ledger.db.close()
  }
  const vp = mode === 'vite' ? await freePort() : null
  const vite = vp
    ? spawn(
        process.execPath,
        [
          join(lutie, 'node_modules/vite/bin/vite.js'),
          '--host',
          '127.0.0.1',
          '--port',
          String(vp),
          '--strictPort',
        ],
        { cwd: lutie, stdio: 'ignore' },
      )
    : null
  const devUrl = vp ? 'http://127.0.0.1:' + vp + '/prototype/index.html' : null
  const server = spawn(
    process.execPath,
    [
      'packages/server/dist/main.js',
      '--demo', '--app',
      app,
      '--surface',
      lutie,
      '--port',
      String(port),
      '--surface-port',
      String(sp),
      '--data',
      data,
      ...(devUrl ? ['--surface-url', devUrl] : []),
      ...(mode === 'pure' ? ['--play'] : []),
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  )
  let logs = ''
  server.stderr.on('data', (b) => (logs += b))
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
  })
  const errors: string[] = [],
    model: string[] = [],
    accesses: string[] = []
  const page = await ctx.newPage()
  page.setDefaultTimeout(13000)
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error('PAGE', e.stack)
  })
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('resource')) {
      console.error('BROWSER', m.text().slice(0, 300))
      if (/TypeError|ReferenceError/.test(m.text())) errors.push(m.text())
    }
  })
  const desktop = mode === 'sealed' ? 'Win32' : 'MacIntel'
  await ctx.addInitScript({
    content: `(()=>{const platform=${JSON.stringify(desktop)};
   Object.defineProperty(navigator,'platform',{get:()=>platform})
   for(const name of ['getItem','setItem','removeItem']){
     const original=Storage.prototype[name]
     Object.defineProperty(Storage.prototype,name,{value(...args){
       if(/^lutie[.](game|llm|prologue)/.test(args[0]))console.info('STORAGE',name,args[0])
       return Reflect.apply(original,this,args)
     }})
   }
 if(parent!==window && location.protocol==='http:')localStorage.setItem('lutie.settings.v1','{"reducedMotion":true,"parallax":0}');})()`,
  })
  page.on('console', (m) => {
    if (m.text().startsWith('STORAGE')) accesses.push(m.text())
  })
  page.on('request', (r) => {
    if (/generateContent|chat\/completions|\/v1\/messages|\/v1\/responses/.test(r.url()))
      model.push(r.url())
  })
  // Exercise Hosted precedence over the old preview and sample dispatchers.
  await page.route('**/api/bootstrap', async (r) => {
    const response = await r.fetch()
    const b = await response.json()
    b.surface += '&preview=agent-scene&slice=42&demo=1'
    await r.fulfill({ response, json: b })
  })
  const view = async () => (await fetch(origin + '/api/view')).json()
  const counts = () => {
    const db = new DatabaseSync(join(data, 'stage.sqlite'), { readOnly: true })
    try {
      return ['executions', 'checkpoints', 'floors'].map(
        (t) => db.prepare('SELECT count(*) n FROM ' + t).get()!.n,
      )
    } finally {
      db.close()
    }
  }
  const state = () => {
    const db = new DatabaseSync(join(data, 'stage.sqlite'), { readOnly: true })
    try {
      return JSON.parse(
        String(
          db
            .prepare(
              'SELECT stateJson FROM sessions s JOIN branches b ON b.id=s.branchId JOIN checkpoints c ON c.id=b.head',
            )
            .get()!.stateJson,
        ),
      )
    } finally {
      db.close()
    }
  }
  try {
    await until(
      () =>
        fetch(origin + '/api/bootstrap')
          .then((r) => r.ok)
          .catch(() => false),
      Boolean,
    )
    if (devUrl)
      await until(
        () =>
          fetch(devUrl)
            .then((r) => r.ok)
            .catch(() => false),
        Boolean,
      )
    await page.goto(origin+'/?view=play', { waitUntil: 'domcontentloaded' })
    const f = (await until(
      () => page.frames().find((f) => f.url().startsWith(devUrl ?? surface)),
      Boolean,
    )) as Frame
    const enter = f.locator('[data-title-action="enter"]')
    await enter.waitFor()
    assert.equal(await f.locator('[data-title-action="load"]').count(), 1)
    assert.equal(await f.locator('html').getAttribute('data-presence-preview'), null)
    const capsule = page.getByRole('button', { name: '打开观测工作台' })
    if (mode === 'vite') {
      await capsule.waitFor()
      const first = await view()
      await f.evaluate(() => location.reload())
      const remounted = await until(view, (v) => v.mountEpoch > first.mountEpoch)
      assert.equal(remounted.checkpointId, first.checkpointId)
      await enter.waitFor()
      assert.equal(accesses.length, 0)
      assert.equal(errors.length, 0)
      return
    }
    if (mode === 'pure') {
      assert.equal(await capsule.count(), 0)
      await enter.focus()
      await page.keyboard.press('Meta+Backslash')
      assert.equal(await page.locator('dialog[open]').count(), 0)
      assert.equal(accesses.length, 0)
      return
    }
    await capsule.waitFor()
    const measure = await f.evaluateHandle(() =>
      () =>
        ['#stage', '#sysEntry', '#mapEntry'].map((s) => {
          const el = document.querySelector(s)!
          const { x, y, width, height } = el.getBoundingClientRect()
          const hud = el as HTMLElement
          return s === '#stage'
            ? [innerWidth, innerHeight, x, y, width, height, getComputedStyle(el).transform]
            : [hud.offsetLeft, hud.offsetTop, hud.offsetWidth, hud.offsetHeight]
        }),
    )
    const geometry = () => measure.evaluate((read) => read())
    const modal = page.getByRole('dialog', { name: '观测工作台' })
    const before = counts(),
      rect = await geometry()
    const iframe = page.locator('iframe')
    assert.deepEqual(await iframe.boundingBox(), { x: 0, y: 0, width: 1440, height: 900 })
    const ear = await capsule.boundingBox()
    assert(ear && Math.abs(ear.y + ear.height / 2 - 900 * 0.68) < 1)
    await enter.focus()
    for (const flags of [{ repeat: true }, { isComposing: true }, { shiftKey: true }]) {
      await enter.evaluate(
        (el, flags) =>
          el.dispatchEvent(
            new KeyboardEvent('keydown', { bubbles: true, code: 'Backslash', metaKey: true, ...flags }),
          ),
        flags,
      )
    }
    assert.equal(await modal.count(), 0)
    const hotkey = desktop === 'Win32' ? 'Control+Backslash' : 'Meta+Backslash'
    await page.keyboard.press(hotkey)
    await modal.waitFor()
    assert.equal((await modal.boundingBox())?.width, 448)
    assert.equal(await modal.locator('textarea').count(), 0)
    assert.deepEqual(await geometry(), rect)
    await page.keyboard.press('Escape')
    await until(() => enter.evaluate((e) => document.activeElement === e), Boolean)
    assert.deepEqual(counts(), before)
    await enter.click()
    if (mode === 'sealed') {
      const previous = state().game.run.runIndex
      await f.getByRole('button', { name: '重温尾声' }).click()
      await f.waitForFunction(() => document.querySelector('#stage')?.hasAttribute('data-memory-replay'))
      const replayPage = await f.locator('#memoryReplayPage').innerText()
      await page.keyboard.press('s')
      assert.equal(await f.locator('#saveFolio').getAttribute('aria-hidden'), 'true')
      const sealed = await view()
      const committed = await fetch(origin + '/api/command', {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify({
          ...sealed,
          action: 'prologueSeen',
          expectedCheckpointId: sealed.checkpointId,
          clientRequestId: crypto.randomUUID(),
          payload: {},
        }),
      })
      assert(committed.ok)
      assert.equal((await committed.json()).receipt.floorId,null)
      await capsule.click()
      await modal.waitFor()
      assert.equal(await modal.locator('.ask-turn').count(),0)
      assert.equal(await f.locator('#memoryReplayPage').innerText(), replayPage)
      assert(await f.locator('#stage').evaluate((el) => el.hasAttribute('data-memory-replay')))
      await page.getByRole('button', { name: '当前分支' }).click()
      await page.getByRole('menuitem', { name: '从当前处分叉' }).click()
      await until(view, (v) => v.branchId !== sealed.branchId)
      await f.waitForFunction(
        () => !document.querySelector('#stage')?.hasAttribute('data-memory-replay'),
      )
      await page.getByRole('button', { name: '收起工作台' }).click()
      await f.getByRole('button', { name: '开启下一次观察' }).click()
      const core = f.locator('[data-core]').first()
      const id = await core.getAttribute('data-core')
      await core.click()
      await f.locator('[data-slot="0"]').click()
      await f.getByRole('button', { name: '开始观察', exact: true }).click()
      await until(
        () => state().game.run.runIndex,
        (n) => n === previous + 1,
      )
      assert.equal(state().game.run.cradle[0].coreId, id)
      assert.equal(accesses.length, 0)
      assert.equal(model.length, 0)
      assert.equal(errors.length, 0)
      return
    }
    await f.locator('#openingSkip').click()
    await until(() => state().prologueSeen, Boolean)
    await f.waitForFunction(() => !document.querySelector('#stage')?.hasAttribute('data-routing'))
    await f.locator('#mapEntry').focus()
    await page.keyboard.press(hotkey)
    await modal.waitFor()
    await page.keyboard.press(hotkey)
    await until(() => f.locator('#mapEntry').evaluate((e) => document.activeElement === e), Boolean)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await f.locator('.lutie--live .koma-canvas-stack canvas').first().waitFor({ state: 'attached' })
    const probe = await measure.evaluateHandle((read) => {
      const initial = JSON.stringify(read())
      const rig = document.querySelector('.koma-canvas-stack')!
      let frames = 0, layoutChanges = 0, resizes = 0, bufferChanges = 0, rigRemovals = 0
      const monitor = {
        resize() { resizes++ },
        sample() {
          frames++
          if (JSON.stringify(read()) !== initial) layoutChanges++
          raf = requestAnimationFrame(monitor.sample)
        },
      }
      window.addEventListener('resize', monitor.resize)
      const observer = new MutationObserver((records) => {
        for (const change of records) {
          if (change.type === 'attributes' && change.target instanceof HTMLCanvasElement &&
              change.target.getAttribute(change.attributeName!) !== change.oldValue) bufferChanges++
          for (const node of change.removedNodes) if (node.contains(rig)) rigRemovals++
        }
      })
      observer.observe(document.body, {
        attributes: true, attributeOldValue: true, attributeFilter: ['width', 'height'],
        childList: true, subtree: true,
      })
      let raf = requestAnimationFrame(monitor.sample)
      return () => {
        cancelAnimationFrame(raf)
        observer.disconnect()
        window.removeEventListener('resize', monitor.resize)
        return { frames, layoutChanges, resizes, bufferChanges, rigRemovals }
      }
    })
    await capsule.click()
    await modal.waitFor()
    await page.waitForTimeout(220)
    await page.screenshot({ path: join(out, 'observation-drawer.png') })
    await page.getByRole('button', { name: '收起工作台' }).click()
    await capsule.waitFor()
    await page.screenshot({ path: join(out, 'observation.png') })
    const { frames, ...changes } = await probe.evaluate((finish) => finish())
    assert(frames > 2)
    assert.deepEqual(changes, { layoutChanges: 0, resizes: 0, bufferChanges: 0, rigRemovals: 0 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await capsule.click()
    await page.getByRole('button', { name: '工作台选项' }).click()
    await page.getByRole('menuitem', { name: '隐藏边缘入口' }).click()
    await page.getByRole('button', { name: '工作台选项' }).click()
    await page.keyboard.press('Escape')
    assert(await modal.isVisible())
    await page.keyboard.press('Escape')
    await modal.waitFor({ state: 'hidden' })
    assert.equal(await capsule.count(), 0)
    await f.locator('#mapEntry').focus()
    await page.keyboard.press(hotkey)
    await page.getByRole('button', { name: '工作台选项' }).click()
    await page.getByRole('menuitem', { name: '显示边缘入口' }).click()
    await page.keyboard.press('Escape')
    await capsule.waitFor()
    const a = await view(),
      coreA = state().game
    await capsule.click()
    await page.getByRole('button', { name: '当前分支' }).click()
    await page.getByRole('menuitem', { name: '从当前处分叉' }).click()
    const b = await until(view, (v) => v.branchId !== a.branchId)
    assert.equal(a.checkpointId, b.checkpointId)
    assert.deepEqual(coreA, state().game)
    await page.getByRole('button', { name: '收起工作台' }).click()
    await f.locator('#mapEntry').focus()
    await page.keyboard.press('t')
    const field = f.locator('#whisperInput')
    await field.fill('这是 B 的一条低语')
    await page.keyboard.press(hotkey)
    assert.equal(await modal.count(), 0)
    let releaseResponse!: () => void, sawCommit!: () => void
    const holdResponse = new Promise<void>((r) => {
        releaseResponse = r
      }),
      committed = new Promise<void>((r) => {
        sawCommit = r
      })
    await page.route('**/api/command', async (route) => {
      if (route.request().postDataJSON().action !== 'whisper') {
        await route.continue()
        return
      }
      const result = await route.fetch()
      sawCommit()
      await holdResponse
      await route.fulfill({ response: result })
    })
    await field.press('Enter')
    await committed
    await f.locator('#dialog[data-whisper="responding"]').waitFor()
    await until(
      () => state().game.run.whispersThisSlice?.length,
      (n) => n === 1,
    )
    assert.equal(state().game.run.whispersThisSlice[0].input, '这是 B 的一条低语')
    await capsule.click()
    await page.getByRole('button', { name: '当前分支' }).click()
    await page.getByRole('menuitemradio', { name: '开局 1', exact: true }).click()
    const back = await until(view, (v) => v.branchId === a.branchId)
    assert.equal(back.mountEpoch, b.mountEpoch + 1)
    assert.deepEqual(state().game, coreA)
    await f.locator('#dialog[data-whisper="idle"]').waitFor()
    releaseResponse()
    await page.unrouteAll({ behavior: 'wait' })
    const stale = await fetch(origin + '/api/command', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({
        ...a,
        clientRequestId: crypto.randomUUID(),
        action: 'whisper',
        expectedCheckpointId: a.checkpointId,
        payload: { input: '过期挂载' },
      }),
    })
    assert.equal((await stale.json()).code, 'MOUNT_STALE')
    assert.deepEqual(state().game, coreA)
    await page.getByRole('button', { name: '收起工作台' }).click()
    await f.locator('#sysEntry').click()
    await f.getByRole('tab', { name: '音频 AUDIO' }).waitFor()
    await f.getByRole('tabpanel', { name: '音频' }).waitFor()
    assert.equal(await f.getByRole('tabpanel', { name: 'AI 接入', includeHidden: true }).count(), 0)
    assert.equal(await f.locator('#folioEntry').getAttribute('hidden'), null)
    assert.equal(accesses.length, 0)
    assert.equal(model.length, 0)
    assert.equal(errors.length, 0)
    await page.keyboard.press('Escape')
    await capsule.click()
    await page.getByRole('button', { name: '当前分支' }).click()
    await page.getByRole('menuitem', { name: '从本轮起点分叉' }).click()
    const reset = await until(view, (v) => v.branchId !== a.branchId)
    assert.equal(reset.checkpointId, a.checkpoints.at(-1).id)
    assert.equal(state().prologueSeen, false)
    assert.deepEqual(state().game, coreA)
    await page.reload({ waitUntil: 'domcontentloaded' })
    const reloaded = (await until(
      () => page.frames().find((x) => x.url().startsWith(surface)),
      Boolean,
    )) as Frame
    await reloaded.locator('[data-title-action="new"]').click()
    await reloaded.locator('#actionConfirm [data-answer="accept"]').click()
    await reloaded.locator('#openingSkip').waitFor()
    assert.notEqual((await view()).branchId, reset.branchId)
    assert.deepEqual(state().game, coreA)
    await reloaded.locator('#openingSkip').click()
    await until(() => state().prologueSeen, Boolean)
    assert.equal(accesses.length, 0)
    await page.setViewportSize({ width: 480, height: 760 })
    await capsule.click()
    await modal.waitFor()
    assert.equal(await modal.evaluate((el) => el.matches(':modal')), true)
    await page.keyboard.press('Tab')
    assert(await modal.evaluate((el) => el.contains(document.activeElement)))
    await page.keyboard.press('Escape')
    await capsule.waitFor()
    await page.goto(surface + '/prototype/index.html', { waitUntil: 'domcontentloaded' })
    await page.locator('[data-title-action="load"]').waitFor()
    await page.locator('[data-title-action="enter"]').click()
    await page.locator('#openingSkip').click()
    await until(
      () => page.locator('#stage').getAttribute('data-route'),
      (v) => v === 'play',
    )
    await page.locator('#mapEntry').focus()
    await page.keyboard.press('t')
    await page.locator('#whisperInput').fill('单机低语')
    await page.locator('#whisperInput').press('Enter')
    await page.locator('#dialog[data-whisper="responding"]').waitFor()
    assert(accesses.some((k) => k.includes('lutie.game.core.v3')))
    assert.equal(model.length, 0)
    assert.equal(errors.length, 0)
    console.log('verified', mode, 'WAL view and real observation controls')
  } catch (e) {
    console.error(logs.slice(-1500))
    console.error(
      'body',
      (
        await page
          .locator('body')
          .innerText({ timeout: 1000 })
          .catch(() => '')
      ).slice(0, 400),
    )
    throw e
  } finally {
    if (vite && vite.exitCode === null) {
      const exited = once(vite, 'exit')
      vite.kill()
      await exited
    }
    await ctx.close()
    if (server.exitCode === null) {
      const exited = once(server, 'exit')
      server.kill()
      await exited
    }
    await rm(data, { recursive: true, force: true })
  }
}
const browser = await chromium.launch()
try {
  for (const mode of ['regular', 'sealed', 'pure', 'vite'] as const) {
    await scenario(browser, mode)
    console.log('passed', mode)
  }
} finally {
  await browser.close()
}
