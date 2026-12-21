// Local visual fixture. Only the provider responses are scripted; every floor and event comes from the host.
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as pause } from 'node:timers/promises'
import { z, type Json } from '../packages/protocol/src/index'
import { loadApp } from '../packages/server/src/app-package'
import { database } from '../packages/server/src/database'
import { Ledger } from '../packages/server/src/ledger'
import { currentTask, mockModels, response } from '../packages/server/src/model-fixture.test-support'
import { serveStage } from '../packages/server/src/site'

const surfaceRoot = resolve(process.env.LUTIE_ROOT ?? '../project-lutie'),
  root = join(surfaceRoot, 'dist-koma/lutie.koma-app')
const { extension, info, inspector, samples } = await loadApp(root)
let seed = true
const failingLine = '露缇，能再让我看看杯底那圈光吗？'
const ask = (name: string, input: unknown) =>
  response([
    { type: 'tool-call', toolCallId: crypto.randomUUID(), toolName: name, input: JSON.stringify(input) },
  ])
const models = mockModels(
  async (args) => {
    if (!seed) await pause(800, undefined, { signal: args.abortSignal })
    const {event}=currentTask(args)
    if (event.action==='finishSceneSeason')
      return ask('advance_season', { nextSeasonMemo: '那只浅杯还放在餐桌边。' })
    if (event.action==='commit_scene_settlement')
      return ask('commit_scene_settlement', { focusStar:'光', title:'杯底的亮纹', gmNote:'露缇用手护住了杯底的亮纹。',
        episodes:[{id:'cup',title:'餐桌旁',startTurn:1,endTurn:2,summary:'露缇用手护住了杯底的亮纹。',deltas:[]}] })
    if (args.prompt.at(-1)?.role==='user') return ask('inspect_stars', { names: ['光', '水'] })
    const mode =
      event?.action === 'openScene'
        ? 'opening'
        : JSON.stringify(event?.payload).includes('回去休息')
          ? 'close'
          : 'continue'
    const sampleBrief = (samples.gm.openScene.input as { brief: Record<string, unknown> }).brief
    return ask('run_writer', {
      presetId: mode,
      mode,
      decision: mode,
      brief: mode === 'opening' ? {
        ...sampleBrief,
        focus: '光',
        relatedStars: ['光', '水'],
        direction: '从浅杯底的一圈亮纹起笔，让露缇先用手试一试。',
        tone: '轻轻的，好像怕惊动什么。',
      } : null,
    })
  },
  async (args) => {
    if (!seed) await pause(2000, undefined, { signal: args.abortSignal })
    const prompt = JSON.stringify(args.prompt)
    if (seed && prompt.includes(failingLine)) throw Error('模拟 Writer 超时：杯底的下一幕未能返回。')
    const raw = prompt.includes('本轮指定 whisper')
      ? '<lutie>还亮着。你把手放上来，我这边就多了一点影子。</lutie><cue>{"expr":"curious","body":"peek"}</cue>'
      : prompt.includes('本轮指定 close')
        ? '<beat speaker="lutie">那我把杯子留在这里。明天你还找得到。</beat><snapshot>明天你还找得到。</snapshot><journal>她把浅杯推回了光里。</journal>'
        : '<beat speaker="inner"><text>我把浅杯推到光里。杯底那圈琥珀色的亮纹，慢慢爬上桌沿。</text></beat>' +
          '<beat speaker="lutie"><text>咦，它也会走路？</text><cue expr="curious" body="peek"/></beat>' +
          '<beat speaker="inner"><text>她伸出两根手指，在亮纹前面搭了一扇小门。</text></beat>' +
          '<choices>[{"label":"让光走过去","hint":"把杯子再挪一点"}]</choices>'
    return response([{ type: 'text', text: raw }])
  },
)
const ledger = new Ledger(database(':memory:'), extension, info.release, models)
const state = z
  .object({ game: z.object({ run: z.object({ slice: z.number() }).passthrough() }).passthrough() })
  .passthrough()
  .parse(extension.initial())
const { drawOutingItem } = await import(
  pathToFileURL(join(root, 'prototype/js/runtime/game/outings.js')).href
)
const item = drawOutingItem('street', 'solo', { slice: state.game.run.slice, heldItems: [] })
ledger.mount('local', 'seed', {
  ...state,
  prologueSeen: true,
  game: { ...state.game, run: { ...state.game.run, items: [item], proactiveGreetSlots: { slice: state.game.run.slice, outing: true } } },
})
async function issue(action: string, payload: Json) {
  const s = ledger.view('local')
  return ledger.execute({
    ...s,
    action,
    payload,
    expectedCheckpointId: s.checkpointId,
    clientRequestId: crypto.randomUUID(),
  })
}
await issue('whisper', { input: '观察窗的另一面，也亮着吗？' })
await issue('enterScene', { room:'dining', itemId: item.id })
await issue('openScene', {})
try {
  await issue('respondScene', { pick: { kind: 'custom', text: failingLine } })
} catch (error) {
  if (!(error instanceof Error) || !error.message.includes('模拟 Writer 超时')) throw error
}
seed = false
const port = Number(process.env.STAGE_PREVIEW_PORT ?? 4320)
await serveStage(ledger, info, {
  root,
  surfaceRoot,
  port,
  surfacePort: port + 1,
  inspector: true,
  vocabulary: inspector,
  modelLabels: ['GM · Mock', 'Writer · Mock'],
  resumeSurface: true,
})
console.log('ASK 工作台预览 http://127.0.0.1:' + port + '/?inspector=open')
