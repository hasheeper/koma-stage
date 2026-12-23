import { expect, it } from 'vitest'
import { resolve } from 'node:path'
import { randomBytes, randomUUID } from 'node:crypto'
import type { Json } from '@koma/protocol'
import { ModelKeys } from './model-keys'
import { ModelSettings } from './model-settings'
import { loadApp } from './app-package'
import { Ledger } from './ledger'
import { database } from './database'

import { cleanup, folder, endpoint, token, provider, select, edit } from './settings.test-support'
const pack = resolve(process.env.LUTIE_ROOT ?? '../project-lutie', 'dist-koma/lutie.koma-app')

it('freezes bindings at acceptance through GM, Writer and repair, then uses the next revision', async () => {
  const calls: string[] = []
  let release!: () => void, entered!: () => void
  const blocked = new Promise<void>((r) => {
      release = r
    }),
    gmStarted = new Promise<void>((r) => {
      entered = r
    })
  let gmRound = 0,
    broken = false
  const { extension, info, samples } = await loadApp(pack)
  let echo = false
  const base = await endpoint(async (req, res, raw) => {
    const body = JSON.parse(raw),
      id = req.url!.split('/')[1],
      name = body.model
    calls.push(id + '/' + name)
    let message
    if (name === 'gm') {
      gmRound++
      if (gmRound === 1) {
        entered()
        await blocked
      }
      const selected = samples.gm[gmRound === 1 ? 'openScene' : 'respondScene']
      message = id === 'b' ? {
        role: 'assistant',
        content: '<tool_call name="' + selected.tool + '">' + JSON.stringify(selected.input),
      } : {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: randomUUID(),
            type: 'function',
            function: { name: selected.tool, arguments: JSON.stringify(selected.input) },
          },
        ],
      }
    } else {
      let value = samples.writer[gmRound === 0 ? 'whisper' : gmRound === 1 ? 'opening' : 'continue']
      if (gmRound === 1 && !broken) {
        broken = true
        value = value.replace('</beat>','')
      }
      if (echo) value = token
      message = { role: 'assistant', content: value }
    }
    res.end(
      JSON.stringify({
        id: randomUUID(),
        created: 0,
        model: name,
        choices: [{ message, finish_reason: name === 'gm' && id === 'a' ? 'tool_calls' : 'stop' }],
      }),
    )
  })
  const s = new ModelSettings(folder(), samples, undefined, new ModelKeys(() => randomBytes(32))),
    a = provider('a', base.replace('/v1', '/a')),
    b = provider('b', base.replace('/v1', '/b'))
  a.toolTransport = 'native'
  const first = edit(a)
  s.save(first)
  const db = database(':memory:')
  cleanup.push(() => db.close())
  const ledger = new Ledger(db, extension, info.release, undefined, false, s)
  ledger.mount('local', 'tab')
  const issue = (action: string, payload: Json = {}) => {
    const v = ledger.view('local')
    return ledger.execute({
      ...v,
      action,
      payload,
      expectedCheckpointId: v.checkpointId,
      clientRequestId: randomUUID(),
    })
  }
  await issue('whisper', { input: '在吗？' })
  s.save({ ...first, expectedRevision: 1, slots: { ...first.slots, fast: select('a', 'fast') } })
  await issue('whisper', { input: '还在吗？' })
  await issue('enterScene', { room: 'dining' })
  const opening = issue('openScene')
  await gmStarted
  try {
    s.save({ ...edit(b), expectedRevision: 2 })
  } finally {
    release()
  }
  const receipt = (await opening).receipt
  const next = await issue('respondScene', { pick: { kind: 'custom', text: '杯子里有什么？' } })
  const gm = ledger.journal.events(next.receipt.executionId).find(e => e.kind === 'model_start')
  expect(gm?.data).toMatchObject({ providerId: 'b', toolTransport: 'text_compat', stopSequences: ['</tool_call>'] })
  // The work binds both whispers to Writer. The repair still uses the accepted fast slot.
  expect(calls).toEqual(['a/writer', 'a/writer', 'a/gm', 'a/writer', 'a/fast', 'b/gm', 'b/writer'])
  const events = ledger.journal.events(receipt.executionId)
  expect(events[0].data).toMatchObject({ modelSettings: { mode: 'live', revision: 2 } })
  expect(events.filter((e) => e.kind === 'model_start').map((e) => e.data)).toEqual([
    expect.objectContaining({ providerId: 'a', modelId: 'gm', toolTransport: 'native' }),
    expect.objectContaining({ providerId: 'a', modelId: 'writer' }),
    expect.objectContaining({ providerId: 'a', modelId: 'fast', role: 'repair' }),
  ])
  expect(JSON.stringify(events)).not.toContain(token)
  echo = true
  const head = ledger.view('local').checkpointId
  await expect(
    issue('respondScene', { pick: { kind: 'custom', text: '再看看。' } }),
  ).rejects.toThrow()
  expect(ledger.view('local').checkpointId).toBe(head)
  for (const table of ['checkpoints', 'floors', 'executions', 'execution_events']) {
    expect(JSON.stringify(db.prepare('SELECT * FROM ' + table).all())).not.toContain(token)
  }
}, 10000)
