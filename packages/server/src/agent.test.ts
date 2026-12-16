import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { it, expect, afterEach } from 'vitest'
import { z, executionEvent, surfaceActivity, type ExecutionEvent } from '@koma/protocol'
import { api } from './http'
import { loadApp } from './app-package'
import { database } from './database'
import { Ledger } from './ledger'
import { mockModels, response } from './model-fixture.test-support'

const pack = resolve(process.env.LUTIE_ROOT ?? '../project-lutie', 'dist-koma/lutie.koma-app')
const cleanup: (() => void)[] = []
afterEach(() => {
  while (cleanup.length) cleanup.pop()!()
})
const sentence = '那道光也能落到我手里吗？'
const raw =
  '<beat speaker="inner"><text>我把手放在杯边。</text></beat>' +
  '<beat speaker="lutie"><text>它在抖。</text><cue expr="curious" body="peek" glass="true"/></beat>' +
  '<choices>[{"label":"再等一会","hint":"看水停下"}]</choices>'
async function fixture(write: () => Promise<string>, options: {
  text?: string
  zoneId?: string
  toolTransport?: 'text_compat' | 'native'
  publicSteps?: boolean
  gm?: (args: Parameters<Parameters<typeof mockModels>[0]>[0], calls: number) => ReturnType<typeof response>
} = {}) {
  const text = options.text ?? sentence
  const { extension, info } = await loadApp(pack)
  const dir = mkdtempSync(join(tmpdir(), 'stage-agent-')),
    file = join(dir, 'state.sqlite')
  const db = database(file)
  cleanup.push(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const reader = new DatabaseSync(file, { readOnly: true })
  cleanup.push(() => reader.close())
  let gmCalls = 0,
    writerCalls = 0
  const models = mockModels(
    async (args) => {
      gmCalls++
      if (options.gm) return options.gm(args, gmCalls)
      expect(args.tools?.map((t) => t.name).sort()).toEqual([
        'activate_lore_entry', 'add_zone_note', 'advance_season', 'commit_scene_settlement',
        'curate_scene_context', 'inspect_stars', 'inspect_state', 'read_episode', 'read_record',
        'recall_snapshots',
        'run_writer',
        'trace_links',
      ])
      const prompt = JSON.stringify(args.prompt)
      expect(prompt).toContain(sentence)
      expect(prompt).toContain('叙事调度与状态协调原则')
      expect(prompt).toContain('Lutie 导演运行手册')
      if (gmCalls === 1) {
        return response([
          { type: 'reasoning', text: '先查杯边的光。' },
          {
            type: 'tool-call',
            toolCallId: 'look',
            toolName: 'inspect_stars',
            input: JSON.stringify({ names: ['光'] }),
          },
        ])
      }
      expect(gmCalls).toBe(2)
      const result = args.prompt.find((m) => m.role === 'tool')
      expect(JSON.stringify(result)).toContain('光')
      return response([
        {
          type: 'tool-call',
          toolCallId: 'write',
          toolName: 'run_writer',
          input: JSON.stringify({
            presetId: 'continue',
            mode: 'continue',
            decision: 'continue',
            brief: null,
          }),
        },
      ])
    },
    async (args) => {
      writerCalls++
      expect(args.tools?.length ?? 0).toBe(0)
      expect(args.stopSequences).toBeUndefined()
      expect(JSON.stringify(args.prompt)).toContain(text)
      expect(JSON.stringify(args.prompt)).not.toMatch(/叙事调度与状态协调原则|Lutie 导演运行手册|tool-result|先查杯边的光|<tool_call|<tool_result/)
      return response([{ type: 'text', text: await write() }])
    },
    options.toolTransport,
  )
  const work = options.publicSteps === undefined ? extension : {
    ...extension,
    publicActivity: options.publicSteps ? {
      actions: ['respondScene'], agent: 'plan', tools: { inspect_stars: 'lookup', run_writer: 'perform' },
    } : undefined,
  }
  const ledger = new Ledger(db, work, info.release, models)
  // Seed an actual room choice checkpoint through the deterministic game API.
  const entered = extension.apply(extension.initial(), 'enterScene', { room: 'dining' }, options.zoneId).state
  const opened = extension.apply(entered, 'openScene', {}, undefined, {
    brief: { focus: '光', relatedStars: ['光'], direction: '看看杯子', tone: '轻声' },
    beats: [
      {
        speaker: 'lutie',
        text: '光到了。',
        expression: 'calm',
        choices: [{ label: '看杯子', hint: '等一等' }],
      },
    ],
  }).state
  const view = ledger.mount('test', 'surface', opened)
  const cmd = {
    ...view,
    action: 'respondScene',
    clientRequestId: 'player-response',
    expectedCheckpointId: view.checkpointId,
    payload: { pick: { kind: 'custom', text } },
  }
  const host = api(ledger, info, '/surface', 'test', options.publicSteps === undefined)
  const submit = async () =>
    host.request('/api/command', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(cmd),
    })
  return { view, ledger, reader, host, cmd, submit, calls: () => [gmCalls, writerCalls] }
}

const textWriter = '<tool_call name="run_writer">{"presetId":"continue","mode":"continue","decision":"continue","brief":null}'
const textLookup = '<tool_call name="inspect_stars">{"names":["光"]}</tool_call>'
const textReply = (text: string) => response([{ type: 'text', text }])

async function playStream(host: ReturnType<typeof api>) {
  const reader = (await host.request('/api/events')).body!.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  return {
    async next() {
      while (!buffer.includes('\n\n')) {
        const chunk = await reader.read()
        if (chunk.done) throw Error('SSE closed early')
        buffer += chunk.value
      }
      const end = buffer.indexOf('\n\n')
      const lines = buffer.slice(0, end).split('\n')
      buffer = buffer.slice(end + 2)
      const event = lines.find(line => line.startsWith('event: '))!.slice(7)
      const data = JSON.parse(lines.find(line => line.startsWith('data: '))!.slice(6))
      if (event === 'view') return 'view'
      expect(event).toBe('activity')
      const step = surfaceActivity.parse(data)
      expect(step.clientRequestId).toBe('player-response')
      return step.key + '/' + step.phase
    },
    close: () => reader.cancel(),
  }
}

it.each(['native', 'text_compat'] as const)('play SSE follows %s tools across reconnects without changing commits', async toolTransport => {
  const transport = toolTransport === 'native' ? { toolTransport } : {
    toolTransport, gm: (_args: unknown, n: number) => textReply(n === 1 ? textLookup : textWriter),
  }
  for (const publicSteps of [false, true]) {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const f = await fixture(async () => { await gate; return raw }, { ...transport, publicSteps })
    let stream = await playStream(f.host)
    try {
      expect(await stream.next()).toBe('view')
      const submitted = f.submit()
      if (publicSteps) {
        for (const step of ['plan/start','plan/complete','lookup/start','lookup/complete','perform/start'])
          expect(await stream.next()).toBe(step)
        await stream.close()
        stream = await playStream(f.host)
        expect(await stream.next()).toBe('view')
      }
      release()
      expect((await submitted).status).toBe(200)
      if (publicSteps) {
        expect(await stream.next()).toBe('perform/response')
        expect(await stream.next()).toBe('perform/complete')
      }
      expect(await stream.next()).toBe('view')
      expect((await (await f.submit()).json()).receipt.replayed).toBe(true)
      expect(f.calls()).toEqual([2, 1])
      expect(f.reader.prepare('SELECT count(*) n FROM checkpoints').get()?.n).toBe(2)
      expect(f.ledger.history('test')).toHaveLength(1)
    } finally {
      release()
      await stream.close()
    }
  }
})

it('文本工具隔离思考块，只执行和回写第一项，吞尾闭合后委派一次 Writer', async () => {
  const lookup = '<tool_call name="inspect_stars">```json\n{"names":["光",],}\n```</tool_call>'
  const original = '<think>' + textLookup + '</think><thinking>' + textWriter + '</tool_call></thinking>'
    + lookup + textLookup + '忽略这一段'
  const f = await fixture(async () => raw, {
    toolTransport: 'text_compat',
    gm(args, n) {
      expect(args.tools).toBeUndefined()
      expect(args.toolChoice).toBeUndefined()
      expect(args.stopSequences).toEqual(['</tool_call>'])
      expect(args.prompt[0].content).toContain('"name":"inspect_stars"')
      expect(args.prompt[0].content).toContain('"required":["names"]')
      if (n === 1) return textReply(original)
      expect(args.prompt.map(m => m.role)).toEqual(['system','user','user','assistant','user'])
      expect(args.prompt[3].content).toMatchObject([{type:'text', text:lookup}])
      expect(args.prompt[4].content).toMatchObject([{type:'text', text:expect.stringMatching(/^<tool_result name="inspect_stars">.*光.*<\/tool_result>$/s)}])
      return textReply(textWriter)
    },
  })
  const { receipt } = await f.ledger.execute(f.cmd)
  expect(f.calls()).toEqual([2, 1])
  const events = f.ledger.journal.events(receipt.executionId)
  expect(events.find(e => e.kind === 'model_response')?.data).toMatchObject({
    toolTransport: 'text_compat', content: [{type:'text', text: original}],
  })
  expect(events.filter(e => e.kind === 'tool_call').map(e => e.data)).toMatchObject([
    { name: 'inspect_stars', input: {names:['光']}, assistantText: lookup },
    { name: 'run_writer', assistantText: textWriter + '</tool_call>' },
  ])
  expect((await f.ledger.execute(f.cmd)).receipt.replayed).toBe(true)
  expect(f.calls()).toEqual([2, 1])
  expect(f.ledger.history('test')).toHaveLength(1)
})

it.each([
  ['JSON 截断', '<tool_call name="run_writer">{"mode":"continu'],
  ['数组缺值', '<tool_call name="inspect_stars">{"names":[,]}</tool_call>'],
  ['Zod 错误', '<tool_call name="run_writer">{"mode":"bad"}</tool_call>'],
  ['未获准工具', '<tool_call name="advance_season">{}</tool_call>'],
  ['未闭合思考', '<think>' + textWriter + '</tool_call>'],
  ['空回', ''],
])('文本工具遇到%s在同一轮内回灌一次后成功', async (_, invalid) => {
  const f = await fixture(async () => raw, {
    toolTransport: 'text_compat',
    gm(args,n) {
      if (n === 1) return textReply(invalid)
      expect(args.prompt.at(-1)?.role).toBe('user')
      expect(args.prompt.at(-1)?.content).toMatchObject([{text:expect.stringContaining('error="true"')}])
      expect(JSON.stringify(args.prompt)).not.toContain('<think>')
      return textReply(textWriter + '</tool_call>')
    },
  })
  const { receipt } = await f.ledger.execute(f.cmd)
  const events = f.ledger.journal.events(receipt.executionId)
  expect(events.filter(e => e.kind === 'format_error')).toHaveLength(1)
  expect(events.filter(e => e.kind === 'tool_call')).toHaveLength(1)
  expect(f.calls()).toEqual([2, 1])
})

it('文本工具自修失败即退出，截断或非法参数不执行也不推进检查点', async () => {
  const f = await fixture(async () => raw, {
    toolTransport: 'text_compat',
    gm: () => ({ ...textReply(textWriter), finishReason: {unified:'length',raw:'length'} }),
  })
  await expect(f.ledger.execute(f.cmd)).rejects.toThrow('截断')
  expect(f.calls()).toEqual([2, 0])
  expect(f.ledger.view('test').checkpointId).toBe(f.view.checkpointId)
  expect(f.ledger.history('test')).toHaveLength(0)
})

it('吞尾的场记只写一次，后续参数自修保留已执行历史并在最后一步交付', async () => {
  const note = '杯子里有“光,}”。'
  const add = '<tool_call name="add_zone_note">' + JSON.stringify({ text: note })
  const f = await fixture(async () => raw, {
    zoneId: 'scene', toolTransport: 'text_compat',
    gm(args, n) {
      if (n === 1) return textReply(add)
      expect(args.prompt[3].content).toMatchObject([{ text: add + '</tool_call>' }])
      if (n === 2) return textReply(textLookup)
      if (n === 3) return textReply('<tool_call name="run_writer">{}</tool_call>' + add + '</tool_call>')
      expect(args.prompt.at(-1)?.content).toMatchObject([{ text: expect.stringMatching(/error="true".*立即调用 run_writer/s) }])
      return textReply(textWriter)
    },
  })
  const { receipt } = await f.ledger.execute(f.cmd)
  const events = f.ledger.journal.events(receipt.executionId)
  expect(events.filter(e => e.kind === 'tool_call').map(e => e.data)).toMatchObject([
    { name: 'add_zone_note' }, { name: 'inspect_stars' }, { name: 'run_writer' },
  ])
  expect(f.ledger.readCheckpoint(receipt.checkpointId)).toMatchObject({
    zone: { injections: [{ turn: 2, text: note }] },
  })
  expect(f.calls()).toEqual([4, 1])
})

it('停止文本工具回合后忽略迟到的交付，撤销未落盘的场记', async () => {
  const f = await fixture(async () => raw, {
    zoneId: 'scene', toolTransport: 'text_compat',
    gm(_args, n) {
      if (n === 1) return textReply('<tool_call name="add_zone_note">{"text":"光"}')
      const [execution] = f.ledger.executions('test', f.view.branchId)
      expect(f.ledger.cancel(f.view, execution.id)).toBe(true)
      return textReply(textWriter)
    },
  })
  await expect(f.ledger.execute(f.cmd)).rejects.toThrow()
  expect(f.calls()).toEqual([2, 0])
  expect(f.ledger.view('test').checkpointId).toBe(f.view.checkpointId)
  expect(f.ledger.readCheckpoint(f.view.checkpointId)).toMatchObject({ zone: { injections: [] } })
  expect(f.ledger.executions('test', f.view.branchId)[0].status).toBe('cancelled')
})

it('最后一步以用户尾锚限制终止工具，忽略限制时不能再执行查询', async () => {
  const f = await fixture(async () => raw, {
    toolTransport: 'text_compat',
    gm(args,n) {
      if (n === 4) expect(args.prompt.at(-1)?.content).toMatchObject([{text:expect.stringContaining('立即调用 run_writer')}])
      return textReply(textLookup)
    },
  })
  await expect(f.ledger.execute(f.cmd)).rejects.toThrow('最后一步必须调用 run_writer')
  expect(f.calls()).toEqual([4, 0])
  const [execution] = f.ledger.executions('test', f.view.branchId)
  expect(execution.events.filter(e => e.kind === 'tool_call')).toHaveLength(3)
})

it('文本模式已执行的 Writer 失败交由异常恢复，禁止当成格式错误重放', async () => {
  const f = await fixture(async () => { throw Error('writer failed') }, {
    toolTransport: 'text_compat', gm: () => textReply(textWriter),
  })
  await expect(f.ledger.execute(f.cmd)).rejects.toThrow('writer failed')
  expect(f.calls()).toEqual([1, 1])
  expect(f.ledger.view('test').checkpointId).toBe(f.view.checkpointId)
})

it('自由回应由 GM 自选查星并委派纯 Writer，整轮多幕与同一检查点在刹车处提交', async () => {
  const f = await fixture(async () => raw)
  const res = await f.submit()
  expect(res.status).toBe(200)
  const { receipt } = await res.json()
  const floor = f.ledger.history('test')[0]
  expect(floor.presentation.display).toMatchObject({text:sentence,playerOrigin:{method:'free_text',channel:{id:'scene',label:'房间对话'}}})
  expect(floor.presentation.outputs).toEqual([{scope:'scene',json:(floor.presentation.turns![0] as {value:unknown}).value}])
  const turns = z
    .array(
      z.object({
        value: z.object({
          beats: z.array(
            z.object({ text: z.string(), expression: z.string(), glassTouch: z.boolean().optional() }),
          ),
        }),
      }),
    )
    .parse(floor.presentation.turns)
  expect(turns[0].value.beats.map((b) => b.text)).toEqual(['我把手放在杯边。', '它在抖。'])
  expect(turns[0].value.beats[1]).toMatchObject({ expression: 'curious', glassTouch: false })
  const checkpoint = z
    .object({
      game: z.object({
        run: z.object({
          turn: z.object({
            beat: z.number(),
            script: z.object({ beats: z.array(z.object({ text: z.string() })) }),
          }),
        }),
      }),
    })
    .parse(f.ledger.readCheckpoint(receipt.checkpointId))
  expect(checkpoint.game.run.turn.beat).toBe(2)
  expect(checkpoint.game.run.turn.script.beats.slice(1).map((b) => b.text)).toEqual(
    turns[0].value.beats.map((b) => b.text),
  )
  const events = f.ledger.journal.events(receipt.executionId)
  expect(events.map((e) => e.kind)).toEqual([
    'running',
    'dispatch',
    'model_start',
    'model_response',
    'tool_call',
    'tool_result',
    'model_start',
    'model_response',
    'tool_call',
    'writer_request',
    'model_start',
    'model_response',
    'writer_response',
    'writer_result',
    'tool_result',
    'done',
  ])
  expect(events.filter((e) => e.kind === 'tool_call').map((e) => e.data)).toMatchObject([
    { name: 'inspect_stars' },
    { name: 'run_writer' },
  ])
  expect(
    f.reader.prepare('SELECT status FROM executions WHERE id=?').get(receipt.executionId)?.status,
  ).toBe('done')
  expect(f.reader.prepare('SELECT count(*) n FROM checkpoints').get()?.n).toBe(2)
  expect(f.reader.prepare('SELECT count(*) n FROM floors').get()?.n).toBe(1)
  expect((await (await f.submit()).json()).receipt).toEqual({ ...receipt, replayed: true })
  expect(f.calls()).toEqual([2, 1])
})
it('自由输入明确离场时，GM 空回后只补发一次必选工具，原位交付收束稿', async () => {
  const close = '<beat speaker="lutie">下次见。</beat><snapshot>下次见。</snapshot><journal>她放下杯子。</journal>'
  const f = await fixture(async () => close, {
    text: '结束这一幕',
    gm(args, calls) {
      expect(JSON.stringify(args.prompt)).toContain('明确要求结束本场')
      if (calls === 1) return response([])
      expect(calls).toBe(2)
      expect(args.toolChoice).toEqual({type:'tool',toolName:'run_writer'})
      expect(args.tools?.map(t=>t.name)).toContain('run_writer')
      return response([{type:'tool-call',toolCallId:'close',toolName:'run_writer',input:JSON.stringify({
        mode:'close',decision:'close',presetId:'close',brief:null,
      })}])
    },
  })
  const res = await f.submit()
  expect(res.status).toBe(200)
  expect(f.calls()).toEqual([2,1])
  const [floor] = f.ledger.history('test')
  expect(floor.presentation.display).toMatchObject({text:'结束这一幕',playerOrigin:{method:'free_text'}})
  expect(floor.presentation.turns?.[0]).toMatchObject({mode:'close'})
})

it('强制提醒后仍漏调时，记录明确原因与当次末次模型回包位置', async () => {
  const f = await fixture(async () => raw, {
    gm: (_args,calls) => response([{type:'text',text:`第 ${calls} 次没有交付。`}]),
  })
  const res = await f.submit()
  expect(res.status).toBe(500)
  const {executionId} = await res.json()
  const events = f.ledger.journal.events(executionId)
  expect(f.calls()).toEqual([2,0])
  expect(events.at(-1)?.data).toMatchObject({
    error:{message:'导演未调用 Writer 交付本轮演出，可以重试本轮。'},
    modelResponseSeq:events.findLast(e=>e.kind==='model_response')?.seq,
  })
  expect(f.ledger.view('test').checkpointId).toBe(f.view.checkpointId)
})

it('Writer 抛错前 SQLite 与 SSE 已可见查星结果，失败栈可重读且游戏无提交', async () => {
  let entered!: () => void, fail!: () => void
  const reached = new Promise<void>((r) => {
      entered = r
    }),
    gate = new Promise<void>((r) => {
      fail = r
    })
  const fault = new Error('Writer fixture: cup-light failed')
  const f = await fixture(async () => {
    entered()
    await gate
    throw fault
  })
  const stream = (await f.host.request('/api/events')).body!.getReader()
  const decoder = new TextDecoder(),
    live: ExecutionEvent[] = []
  const readUntil = async (kind: string) => {
    let frame = ''
    while (!live.some((e) => e.kind === kind)) {
      const chunk = await stream.read()
      if (chunk.done) throw Error('SSE closed early')
      frame += decoder.decode(chunk.value, { stream: true })
      const parts = frame.split('\n\n')
      frame = parts.pop()!
      for (const part of parts)
        if (part.includes('event: execution')) {
          const line = part.split('\n').find((s) => s.startsWith('data: '))!
          live.push(executionEvent.parse(JSON.parse(line.slice(6))))
        }
    }
  }
  const result = f.submit()
  try {
    await Promise.race([
      reached,
      result.then((r) => {
        throw Error('Writer was not reached, HTTP ' + r.status)
      }),
    ])
    await readUntil('tool_result')
    const row = f.reader
      .prepare('SELECT id,status FROM executions WHERE clientRequestId=?')
      .get(f.cmd.clientRequestId)!
    expect(row.status).toBe('running')
    expect(
      f.reader
        .prepare("SELECT data FROM execution_events WHERE executionId=? AND kind='tool_result'")
        .get(row.id)?.data,
    ).toContain('inspect_stars')
    expect(f.ledger.view('test').checkpointId).toBe(f.view.checkpointId)
    fail()
    const res = await result
    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ code: 'UNAVAILABLE', executionId: row.id })
    await readUntil('failed')
    const events = f.ledger.journal.events(String(row.id))
    expect(live).toEqual(events)
    expect(events[0].data).toMatchObject({player:{text:sentence,playerOrigin:{method:'free_text',channel:{id:'scene'}}}})
    expect(events.at(-1)?.data).toMatchObject({ error: { message: fault.message, stack: fault.stack } })
    const request=events.find(e=>e.kind==='writer_request')!
    expect(request.data).toHaveProperty('loreBooks')
    expect(JSON.stringify(request.data)).not.toContain('诺瓦外海有一片')
    expect(events.map((e) => e.kind)).toContain('tool_error')
    const audit = await (await f.host.request('/api/executions')).json()
    expect(audit[0]).toMatchObject({ id: row.id, status: 'failed', events })
    expect(f.reader.prepare('SELECT status FROM executions WHERE id=?').get(row.id)?.status).toBe(
      'failed',
    )
    expect(f.reader.prepare('SELECT count(*) n FROM floors').get()?.n).toBe(0)
    expect(f.reader.prepare('SELECT count(*) n FROM checkpoints').get()?.n).toBe(1)
    expect(f.ledger.view('test').checkpointId).toBe(f.view.checkpointId)
  } finally {
    fail()
    await result
    await stream.cancel()
  }
})

it('freezes the selected option from its input checkpoint even when the Writer fails', async () => {
  const f = await fixture(async()=>{throw Error('failed writer')})
  await expect(f.ledger.execute({...f.cmd,payload:{pick:0}})).rejects.toThrow()
  const row=f.ledger.executions('test', f.view.branchId)[0]
  expect(row.events[0].data).toMatchObject({player:{text:'看杯子',playerOrigin:{method:'option',channel:{id:'scene',label:'房间对话'}}}})
  expect(f.ledger.history('test')).toEqual([])
})
