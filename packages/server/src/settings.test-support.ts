import { afterEach } from 'vitest'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ProviderInput, SettingsInput } from './settings-contract'

const cleanup: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn()
})
const emptySamples = { gm: {}, writer: {} }
function folder() {
  const dir = mkdtempSync(join(tmpdir(), 'stage-models-'))
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
async function endpoint(
  handler: (req: IncomingMessage, res: ServerResponse, body: string) => Promise<void> | void,
) {
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    res.setHeader('content-type', 'application/json')
    await handler(req, res, body)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  cleanup.push(
    () =>
      new Promise<void>((r) => {
        server.close(() => r())
        server.closeAllConnections()
      }),
  )
  return 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/v1'
}
const token = 'local-test-key-123456'
const provider = (id: string, baseUrl: string): ProviderInput => ({
  id,
  name: id,
  baseUrl,
  apiKey: token,
  protocol: 'openai-compatible',
  models: ['gm', 'writer', 'fast'],
})
const select = (id: string, modelId: string) => ({ providerId: id, modelId })
const edit = (p: ProviderInput): SettingsInput => ({
  expectedRevision: 0,
  mode: 'live',
  providers: [p],
  slots: { gm: select(p.id, 'gm'), writer: select(p.id, 'writer'), fast: null },
})

export { cleanup, emptySamples, folder, endpoint, token, provider, select, edit }
