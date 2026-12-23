import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { loadApp } from '../packages/server/src/app-package'
import { database } from '../packages/server/src/database'
import { Ledger } from '../packages/server/src/ledger'
import { ModelKeys } from '../packages/server/src/model-keys'
import { ModelSettings } from '../packages/server/src/model-settings'
import { serveStage } from '../packages/server/src/site'

async function freePort() {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = (server.address() as AddressInfo).port
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return port
}

const lutie = resolve(process.env.LUTIE_ROOT ?? '../project-lutie')
const root = join(lutie, 'dist-koma/lutie.koma-app')
const data = await mkdtemp(join(tmpdir(), 'stage-drawer-'))
const key = 'browser-fixture-234567'
const requests: string[] = []
const gmProbes: string[] = []
const upstream = createServer(async (req, res) => {
  requests.push(req.method + ' ' + req.url)
  res.setHeader('Content-Type', 'application/json')
  if (req.headers.authorization !== 'Bearer ' + key) {
    res.writeHead(401).end()
    return
  }
  if (req.url === '/v1/models')
    res.end(JSON.stringify({ data: ['gm', 'writer', 'flash'].map((id) => ({ id })) }))
  else if (req.url === '/v1/chat/completions') {
    let body = ''
    for await (const chunk of req) body += chunk
    const input = JSON.parse(body)
    let message: Record<string, unknown> = { role: 'assistant', content: 'OK' }
    if (input.model === 'gm') {
      const args = '{"value":"ok"}'
      if (input.tools?.[0]?.function.name === 'probe_connection') {
        gmProbes.push('native')
        message = { role: 'assistant', content: null, tool_calls: [
          { id: 'probe', type: 'function', function: { name: 'probe_connection', arguments: args } },
        ] }
      } else if (input.stop?.[0] === '</tool_call>' && !input.tools && !input.tool_choice) {
        gmProbes.push('text_compat')
        message.content = '<tool_call name="probe_connection">' + args
      }
    }
    res.end(
      JSON.stringify({
        id: 'probe',
        model: input.model,
        choices: [
          { index: 0, message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' },
        ],
      }),
    )
  } else res.writeHead(404).end('{}')
}).listen(0, '127.0.0.1')
await once(upstream, 'listening')
const upstreamOrigin = 'http://127.0.0.1:' + (upstream.address() as AddressInfo).port
const port = Number(process.env.STAGE_TEST_PORT) || (await freePort())
const surfacePort = await freePort()
const origin = 'http://127.0.0.1:' + port
const { info, extension, inspector, samples } = await loadApp(root)
const db = database(join(data, 'stage.sqlite'))
const settings = new ModelSettings(data, samples, undefined, new ModelKeys(() => randomBytes(32)))
const ledger = new Ledger(db, extension, info.release, undefined, false, settings)
const { hostServer, surfaceServer } = await serveStage(ledger, info, {
  root,
  surfaceRoot: lutie,
  port,
  surfacePort,
  inspector: true,
  vocabulary: inspector,
})
try {
  const browser = await chromium.launch({
    channel: process.env.STAGE_BROWSER_CHANNEL || undefined,
    headless: !process.env.STAGE_HEADED,
  })
  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      reducedMotion: 'reduce',
    })
    page.setDefaultTimeout(9000)
    const errors: string[] = [],
      direct: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (req) => {
      if (req.url().startsWith(upstreamOrigin + '/')) direct.push(req.url())
    })
    // Monitor the game frame only. Keys typed into the host editor must never touch game storage.
    await page.addInitScript({
      content: `(() => {
      if (window === window.parent) return
      for (const op of ['getItem', 'setItem', 'removeItem']) {
        const original = Storage.prototype[op]
        Object.defineProperty(Storage.prototype, op, {
          value: function (...args) {
            if (args[0].startsWith('lutie.llm')) console.error('game used standalone model storage')
            return Reflect.apply(original, this, args)
          },
        })
      }
    })()`,
    })
    page.on('console', (m) => {
      if (m.text() === 'game used standalone model storage') errors.push(m.text())
    })
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const openSettings = async () => {
      await button('工作台选项').click()
      await page.getByRole('menuitem', { name: '模型与供应商' }).click()
    }
    const save = async () => {
      await button('保存设置').click()
      await button('模型快速切换').waitFor()
    }
    const probeGM = async () => {
      await button('测试 GM 工具调用').click()
      await page.getByRole('status').filter({ hasText: 'GM 工具调用成功' }).waitFor()
    }
    await page.goto(origin + '/?inspector=open')
    await button('工作台选项').waitFor()
    const before = ledger.view('local')
    const frame = page.frames().find((f) => f.url().includes('hosted=1'))!
    const loadedAt = await frame.evaluate(() => performance.timeOrigin)
    await openSettings()
    await button('添加供应商').click()
    const transport = button('GM 工具传输')
    assert.equal(await transport.getAttribute('aria-description'), '文本兼容')
    await page.getByLabel('名称', { exact: true }).fill('本机测试')
    await page.getByLabel('Base URL').fill(upstreamOrigin + '/missing')
    await page.getByLabel('API Key').fill(key)
    await button('获取模型列表').click()
    await page.getByRole('alert').filter({ hasText: '可手动添加' }).waitFor()
    await page.getByPlaceholder('手动输入模型 ID').fill('manual')
    await button('添加').click()
    await button('移除模型 manual').waitFor()
    await page.getByLabel('Base URL').fill(upstreamOrigin + '/v1')
    await button('获取模型列表').click()
    const candidates = page.locator('[aria-label="候选模型"]')
    for (const name of ['gm', 'writer', 'flash'])
      await candidates.getByRole('button', { name, exact: true }).click()
    await button('角色绑定').click()
    for (const [role, model] of [
      ['GM', 'gm'],
      ['Writer', 'writer'],
      ['Fast', 'flash'],
    ]) {
      await button(role).click()
      await page.getByRole('menuitemradio',{name:'本机测试 / '+model,exact:true}).click()
    }
    await button('Live').click()
    await probeGM()
    await page.locator('.edit-connection').first().click()
    await page.getByRole('radio', { name: 'writer', exact: true }).check()
    await button('测试连接').click()
    await page.getByRole('status').filter({ hasText: '连接成功' }).waitFor()
    await save()
    assert.equal(settings.read().mode, 'live')
    assert.equal(settings.read().providers[0].toolTransport, 'text_compat')
    assert.equal(settings.read().providers[0].keySuffix, '4567')
    assert.ok(!JSON.stringify(settings.read()).includes(key))
    await openSettings()
    await page.locator('.edit-connection').first().click()
    assert.equal(await page.getByLabel('API Key').inputValue(), '')
    await page.getByLabel('名称', { exact: true }).fill('本机重命名')
    await transport.click()
    await page.getByRole('menuitemradio', { name: '原生调用' }).click()
    await button('角色绑定').click()
    await probeGM()
    assert.deepEqual(gmProbes, ['text_compat', 'native'])
    await save()
    assert.equal(settings.read().providers[0].hasApiKey, true)
    assert.equal(settings.read().providers[0].toolTransport, 'native')
    await button('模型快速切换').click()
    await page.getByRole('menuitem', { name: /^Fast/ }).click()
    await page.getByRole('menuitemradio', { name: '跟随 Writer' }).click()
    await page.getByRole('menu', { name: '模型快速切换' }).waitFor({ state: 'hidden' })
    assert.equal(settings.read().slots.fast, null)
    await button('模型快速切换').click()
    await page.getByRole('menuitemradio', { name: 'Mock · 调试替身' }).click()
    await page.getByRole('menu', { name: '模型快速切换' }).waitFor({ state: 'hidden' })
    assert.equal(settings.read().mode, 'mock')
    assert.deepEqual(ledger.view('local'), before)
    assert.equal(await frame.evaluate(() => performance.timeOrigin), loadedAt)
    const issue = (action: string, payload: Record<string, string> = {}) => {
      const v = ledger.view('local')
      return ledger.execute({
        ...v,
        action,
        payload,
        expectedCheckpointId: v.checkpointId,
        clientRequestId: crypto.randomUUID(),
      })
    }
    await frame.locator('[data-title-action="enter"]').click()
    await frame.locator('#openingSkip').press('Enter')
    await frame.locator('#stage:not([data-opening])').waitFor()
    await issue('whisper', { input: '有水吗？' })
    await issue('enterScene',{room:'dining'})
    await issue('openScene')
    const scene = page.getByRole('region', { name: '场景子区' })
    const enter = button('回到现场 · 餐厨')
    await scene.or(enter).first().waitFor()
    if (!await scene.isVisible()) await enter.click()
    const opening = ledger.history('local').find(floor => floor.action === 'openScene')!
    await scene.locator('.writer-page').waitFor()
    assert.deepEqual(await scene.locator('.writer-page .line').allTextContents(),
      opening.presentation.pages.flatMap(p => p.blocks.map(b => b.text)))
    assert.deepEqual(requests, [
      'GET /missing/models',
      'GET /v1/models',
      'POST /v1/chat/completions',
      'POST /v1/chat/completions',
      'POST /v1/chat/completions',
    ])
    await openSettings()
    await page.locator('.edit-connection').first().click()
    assert.equal(await transport.getAttribute('aria-description'), '原生调用')
    await button('移除供应商').click()
    await save()
    assert.equal(settings.read().providers.length, 0)
    assert.deepEqual(settings.read().slots, { gm: null, writer: null, fast: null })
    assert.deepEqual(direct, [])
    assert.deepEqual(errors, [])
    console.log(
      '抽屉验收通过 · 发现与手填 / GM 文本与原生探测 / 留空保留密钥 / 快切与热更新 / 游戏挂载和 head 隔离 / Mock 低语及餐厨',
    )
  } finally {
    await browser.close()
  }
} finally {
  hostServer.close()
  surfaceServer?.close()
  upstream.closeAllConnections()
  upstream.close()
  db.close()
  await rm(data, { recursive: true, force: true })
}
