import { z } from 'zod'
import type { EpisodeMemory, EpisodeStep, MutationSource, StateNode } from './state-vfs'
export type { EpisodeMemory, EpisodeStep, MutationSource } from './state-vfs'
import { assemblyEntry, type WriterAssembly } from './preset'
import {loreBook,loreRef,type LoreCatalog} from './lorebook'
export * from './lorebook'
export * from './lore-project'
export * from './preset'
import {recap} from './recap'
export * from './recap'
export { z }
const jsonSchema = z.json()
// Preserve all own JSON keys, including numeric strings, for command fingerprints.
export const wireJson = z.custom<Json>((value) => jsonSchema.safeParse(value).success)
const id = z.string().min(1)
export const zoneRef = z.object({ zoneId: id, title: id, zoneTurn: z.int().nonnegative() })
export type ZoneRef = z.infer<typeof zoneRef>
export const zoneInjection = z.object({ turn: z.int().positive(), text: id })
export const lensEntry = z.strictObject({
  target: z.enum(['path','episode','book']),
  id,
  mode: z.enum(['select','emphasize','de_emphasize','suppress']),
  hint: z.string().trim().min(1).max(100).optional(),
})
export type LensEntry = z.infer<typeof lensEntry>
export const zoneState = zoneRef.extend({
  injections: zoneInjection.array(),
  activeLore:loreRef.extend({turn:z.int().positive()}).array().optional(),
  lens: lensEntry.array().optional(),
})
export type ZoneState = z.infer<typeof zoneState>
const role = z.enum(['system', 'user', 'assistant'])
export const stageDeck = z.object({
  layers: z.array(z.object({id, label: id, role, placement: id, template: z.string(), enabled: z.boolean()})),
  lore: z.array(z.object({id, label: id, text: z.string()})),
  injections: zoneInjection.array(),
})
export type StageDeck = z.infer<typeof stageDeck>
export const readingBlock = z.object({speaker: id.optional(), role:z.enum(['narrator','character']).optional(), text: z.string(), cues: z.record(id, z.string())})
export type ReadingBlock = z.infer<typeof readingBlock>
export const writerPage = z.object({
  toolCallId: id, blocks: readingBlock.array().min(1), deck: stageDeck.optional(),
  loreBooks:loreBook.array().optional(), loreRevision:z.string().optional(),
  entries: assemblyEntry.array().optional(), fullRaw: z.string().optional(),
  rawText: z.string().optional(), draft: z.string().optional(),
  contextSeq: z.int().positive().optional(), repairSeqs: z.array(z.int().positive()).optional(),
})
export type WriterPage = z.infer<typeof writerPage>
export const identity = z.object({
  mountId: id,
  sessionId: id,
  branchId: id,
  mountEpoch: z.int().positive(),
})
export type Identity = z.infer<typeof identity>
export const capabilities = z.object({
  inspector: z.boolean(),
  manualSaves: z.boolean(),
  aiSettings: z.boolean(),
  activity: z.boolean().optional(),
})
// Only keys from this static, app-owned vocabulary may reach a player surface.
const activityKey = z.string().regex(/^[a-zA-Z][\w.-]*$/)
export const publicActivitySpec = z.strictObject({
  actions: z.array(id).readonly(),
  agent: activityKey.optional(),
  tools: z.record(id, activityKey).readonly().optional(),
})
export type PublicActivitySpec = z.infer<typeof publicActivitySpec>
export const surfaceActivity = z.strictObject({
  ...identity.shape,
  type: z.literal('ui.surface.activity'),
  clientRequestId: id,
  executionId: id,
  seq: z.int().positive(),
  stepId: z.int().positive(),
  key: activityKey,
  phase: z.enum(['start', 'response', 'complete']),
})
export type SurfaceActivity = z.infer<typeof surfaceActivity>
export const snapshot = identity.extend({
  revision: z.int().nonnegative(),
  checkpointId: id,
  viewSchemaVersion: z.literal(1),
  view: wireJson,
  activeZone: zoneRef.nullable().optional(),
  branches: z.array(z.object({ id, name: id })),
  // Older hosts sent the whole directory here. New snapshots carry only the head.
  checkpoints: z.array(z.object({ id, label: id })),
  checkpointCount: z.int().positive().optional(),
  runStart: id.optional(),
})
export type Snapshot = z.infer<typeof snapshot>
export const hello = z.object({ type: z.literal('hello'), versions: z.array(z.int()), mountId: id })
export const saveSummary = z.object({
  label: id,
  excerpt: z.string().optional(),
  meta: wireJson.optional(),
})
export type SaveSummary = z.infer<typeof saveSummary>
export const saveSlot = z.object({
  id, branchId:id, checkpointId:id, branchName:id, savedAt:z.int(), version:id,
  note:z.string(), atHead:z.boolean(), summary:saveSummary,
})
export const folio = z.object({
  auto:saveSummary, savedAt:z.int().nullable(), slots:saveSlot.array(),
})
export type Folio = z.infer<typeof folio>
export const folioRequest = identity.extend({
  type:z.literal('ui.folio'), requestId:id, expectedCheckpointId:id,
  operation:z.enum(['list','save','load','note','delete']),
  slot:id.optional(), version:id.nullable().optional(), note:z.string().optional(),
  fork:z.boolean().optional(),
})
export type FolioRequest = z.infer<typeof folioRequest>
export const init = snapshot.extend({
  entryIntent:z.enum(['title','resume']).optional(),
  type: z.literal('init'),
  version: z.literal(1),
  appId: id,
  release: id,
  resourceRoot: id,
  capabilities,
})
export const recoveryPoint = z.object({
  executionId: id,
  clientRequestId: id,
  attempt: z.int().positive(),
  phase: z.enum(['gm','writer','repair','delivery']),
})
export type RecoveryPoint = z.infer<typeof recoveryPoint>
export const command = identity.extend({
  recovery: recoveryPoint.pick({executionId:true,attempt:true}).extend({mode:z.enum(['resume','retry'])}).optional(),
  clientRequestId: id,
  expectedCheckpointId: id,
  action: id,
  payload: wireJson,
})
export type Command = z.infer<typeof command>
const scope = z.enum(['agent', 'scene'])
export const publicReply = z.union([
  z.strictObject({ scope, json: wireJson }),
  z.strictObject({ scope, text: z.string() }),
  z.strictObject({ scope, markdown: z.string() }),
])
export type PublicReply = z.infer<typeof publicReply>
export type ReplyFormat = 'json' | 'text' | 'markdown'
export const playerOrigin = z.strictObject({
  method: z.enum(['free_text', 'option', 'action', 'gesture']).optional(),
  channel: z.strictObject({ id, label: id }).optional(),
}).refine(origin => !!(origin.method || origin.channel))
export type PlayerOrigin = z.infer<typeof playerOrigin>
export const playerMessage = z.strictObject({ text: z.string(), playerOrigin })
export type PlayerMessage = z.infer<typeof playerMessage>
/** Committed facts are independent of the work's presentation and result payload. */
export const sceneFacts = z.strictObject({
  zone: zoneRef.extend({phase:z.enum(['enter','turn','leave'])}).optional(),
  closes: id.optional(),
  settlement: z.strictObject({
    decisionId:id, side:z.enum(['submit','confirm','local']), pending:z.boolean(),
    sourceFloorId:id.optional(),
  }).optional(),
  eventOrigin:id.optional(),
  recap:recap.optional(),
})
export type SceneFacts = z.infer<typeof sceneFacts>
export const receipt = z.object({
  facts:sceneFacts.optional(),
  replacesCheckpointId: id.optional(),
  clientRequestId: id,
  executionId: id,
  checkpointId: id,
  floorId: id.nullable(),
  replayed: z.boolean(),
  result: wireJson,
  publicReplies: publicReply.array().optional(),
})
export type Receipt = z.infer<typeof receipt>
export const errorCode = z.enum([
  'VERSION',
  'MOUNT_STALE',
  'HEAD_STALE',
  'REQUEST_CONFLICT',
  'SNAPSHOT_INVALID',
  'INVALID_ACTION',
  'CANCELLED',
  'UNAVAILABLE',
])
// Public failure details are bounded. Provider responses and stacks stay in the journal.
export const failureKind = z.enum([
  'rate_limit', 'network', 'provider', 'capacity', 'truncated', 'generation', 'format', 'tool_format',
])
export type FailureKind = z.infer<typeof failureKind>
export const failureMessages: Record<FailureKind, string> = {
  rate_limit: '模型请求受限（429），请稍后重试。',
  network: '模型连接中断或超时，请重试。',
  provider: '模型服务请求失败，请检查服务或模型设置。',
  capacity: '本轮输入超出模型上下文窗口，请检查容量设置。',
  truncated: '生成达到输出上限，内容已截断。请检查最大输出设置。',
  generation: '生成失败，未收到可用正文。请重试。',
  format: '演出格式异常，未能保留原文完成修复。请重试。',
  tool_format: 'GM 工具调用格式异常，请重试。',
}
export const failure = z.object({ recovery: recoveryPoint.optional(), code: errorCode, kind: failureKind.optional(),
  retryable: z.boolean(), checkpointId: id.optional(), executionId: id.optional() })
const surfaceRetry = identity.extend({
  type: z.literal('ui.surface.retry'), executionId: id, requestId: id, action: id,
  phase: z.enum(['start','end']), outcome: z.object({receipt:receipt.optional(),error:failure.optional()}).optional(),
})
export const push = snapshot.extend({
  type: z.enum(['commit', 'replace']),
  completed: receipt.optional(),
})
export const down = z.discriminatedUnion('type', [
  push,
  surfaceActivity,
  identity.extend({ type: z.literal('receipt'), receipt }),
  identity.extend({ type: z.literal('error'), clientRequestId: id, error: failure }),
  identity.extend({ type: z.literal('ui.surface.restoreFocus') }),
  identity.extend({ type: z.literal('ui.inspector.configured'), requestId: id }),
  surfaceRetry,
  identity.extend({type:z.literal('ui.replay.result'), requestId:id, replay:wireJson.optional()}),
  identity.extend({type:z.literal('ui.folio.result'), requestId:id, folio:folio.optional(), error:z.string().optional()}),
])
export const replayRequest = identity.extend({
  type:z.literal('ui.replay'), requestId:id, expectedCheckpointId:id, replayId:id,
})
export type ReplayRequest = z.infer<typeof replayRequest>
export const up = z.discriminatedUnion('type', [
  command.extend({ type: z.literal('command') }),
  folioRequest, replayRequest,
  identity.extend({ type:z.literal('ui.launcher') }),
  identity.extend({ type: z.literal('ready'), activity: z.literal(true).optional(), title:z.boolean().optional() }),
  identity.extend({ type: z.literal('ui.surface.title'), visible:z.boolean() }),
  identity.extend({ type: z.literal('ui.inspector.toggle') }),
  identity.extend({ type: z.literal('ui.inspector.configure'), requestId: id }),
])
export function sameMount(a: Identity, b: Identity) {
  return (
    a.mountId === b.mountId &&
    a.sessionId === b.sessionId &&
    a.branchId === b.branchId &&
    a.mountEpoch === b.mountEpoch
  )
}
export function inspectorKey(e: KeyboardEvent, mac: boolean) {
  return (
    e.code === 'Backslash' &&
    (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) &&
    !e.altKey &&
    !e.shiftKey &&
    !e.repeat &&
    !e.isComposing &&
    e.keyCode !== 229 &&
    !e.defaultPrevented &&
    !e
      .composedPath()
      .some(
        (t) => t instanceof HTMLElement && (t.isContentEditable || t.matches('input,textarea,select')),
      )
  )
}
export const manifest = z.object({
  appId: id,
  release: id,
  saveLine: id.optional(),
  minStageVersion: z.string().min(1).optional(),
  catalog:z.object({title:id,cover:id.optional()}).optional(),
  protocolVersion: z.literal(1),
  viewSchemaVersion: z.literal(1),
  entries: z.object({
    surface: id,
    /** Package-relative directories exposed by the surface server. */
    publicDirs: z.array(z.string().regex(/^[^./\\][^/\\]*(?:\/[^./\\][^/\\]*)*$/)).optional(),
    lorebooks:id.optional(),
    shared: z.record(id, z.string().regex(/^[0-9a-f]{64}$/)).optional(),
    server: z.object({ path: id, sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
  }),
})
export type Manifest = z.infer<typeof manifest>
export type Json = z.core.util.JSONType
export type Outcome<S> = {
  state: S
  facts?: SceneFacts
  result: Json
  source?: Exclude<MutationSource, 'episode'>
  episodes?: readonly EpisodeStep<S>[]
  /** True only on the commit that finalizes both sides of a scene. */
  sceneJoined?: boolean
  kind?: 'read' | 'commit' | 'reset'
  runStart?: boolean
  display?: { label: string; text?: string; response?: string; zone?: ZoneRef; eventOrigin?: string }
}

export const writerCall = z.strictObject({
  presetId: id, mode: id, brief: z.json(), decision: id,
})
export type WriterCall = z.infer<typeof writerCall>
export type TaskEvent = Pick<Command, 'action' | 'payload' | 'clientRequestId'>
export type DispatchPolicy =
  | { lane: 'reducer' }
  | { lane: 'direct_writer'; writer: WriterCall }
  | { lane: 'agent'; task: string; tools: readonly string[]; stopAfter?: string; maxSteps: number; publishFinal?: true | ReplyFormat
      /** Optional offline GM sample for a distinct task sharing the same action. */
      sampleId?: string }
export type Mutation = { action: string; payload: Json; prepared?: Json }
export type ToolOutput = { value: Json; mutation?: Mutation }
export interface GameTool<S> {
  description: string
  schema: z.ZodObject
  taskSchema?(state: S): z.ZodObject | undefined
  execute(state: S, input: Record<string, unknown>, event: TaskEvent, catalog?:LoreCatalog): ToolOutput
}
/** Reachable sources only. Work-local replay paths come from this very scene commit. */
export type ArchiveEpisode = EpisodeMemory & {
  checkpointId:string
  title:string
  summary:string
  startTurn:number
  endTurn:number
  scenePaths:string[]
  paths:string[]
}
export type MemoryEvidence = {
  id:string
  episodeId?:string
  checkpointId?:string
  path?:string
  startTurn?:number
  endTurn?:number
  reasons:string[]
  text:string
  blurred?:boolean
}
export interface WriterPreset extends WriterAssembly {
  /** Opt-in alternative to normal delivery, never a Writer tool. */
  askGM?:'direct'|'planning'
  memoryUsage?: {directory:number; scene:number; history:number}
  /** Authored response for an explicitly launched network-free demo. */
  demoRaw?: string
  publication?: { scope: PublicReply['scope']; format: ReplyFormat }
  /** Extract authored lines even from damaged markup. Empty means there is no draft to repair. */
  repairSource?(raw: string): readonly string[]
  decode(raw: string): ToolOutput
}
export interface AgentExtension<S> {
  skill: string
  dispatch(state: S, event: TaskEvent): DispatchPolicy
  stateVfs?(state: S, event?: TaskEvent, call?: WriterCall): Iterable<StateNode>
  sceneLens?(state: S, event: TaskEvent): readonly LensEntry[] | undefined
  prepareLens?(lens: LensEntry[]): Mutation
  /** Anchor fields use the same keys as projectContext, frozen at the checkpoint. */
  projectAnchor?(state: S, catalog: LoreCatalog): Json
  /** Project only the performed material, excluding unchosen suggestions. */
  projectPerformance?(value: Json): Json
  projectReceipt?(name:string, value:Json): Json
  searchMemory?(state:S, event:TaskEvent, archive:readonly ArchiveEpisode[], catalog:LoreCatalog, question?:string): MemoryEvidence[]
  projectContext(state: S, event: TaskEvent, catalog?: LoreCatalog, recent?: readonly EpisodeMemory[], coveredScenePaths?: ReadonlySet<string>, incremental?: boolean): Json
  projectWriter(state: S, event: TaskEvent, call: WriterCall, catalog?:LoreCatalog, recent?: readonly EpisodeMemory[], coveredScenePaths?: ReadonlySet<string>): WriterPreset
  displayReading?(presetId: string, value: Json): ReadingBlock[]
  writerSchema?: z.ZodObject & z.ZodType<WriterCall>
  tools: Record<string, GameTool<S>>
  pending?(state: S): {action: string; decisionId: string; payload?: Json} | undefined
  decision?(state: S): string | undefined
  joinedActions?: readonly string[]
}
export const executionEventKind = z.enum([
  'running', 'dispatch', 'writer_request', 'writer_response', 'model_start', 'model_response', 'model_error', 'format_error',
  'tool_call', 'tool_result', 'tool_error', 'writer_result', 'compaction', 'done', 'failed', 'cancelled',
])
export type EventKind = z.infer<typeof executionEventKind>
export const executionEvent = identity.extend({
  executionId: id, clientRequestId: id, seq: z.int().positive(), at: z.number(),
  kind: executionEventKind, data: wireJson,
})
export type ExecutionEvent = z.infer<typeof executionEvent>
export interface KomaApp<S> {
  readLoreCatalog?():LoreCatalog
  publicActivity?: PublicActivitySpec
  appId: string
  initial(): S
  state: z.ZodType<S>
  projectView(state: S): unknown
  /** Resolve a public replay on the currently mounted checkpoint only. */
  projectReplay?(state:S, replayId:string): unknown
  projectSaveSummary?(state: S): SaveSummary
  saveSlots?: readonly string[]
  activeZone?(state: S): ZoneRef | null
  /** Require structured facts on zone transitions and settlement commands, even on the first turn. */
  sceneFactsVersion?: 1
  /** Successful actions in this list always materialize a floor in the calling transaction. */
  floorActions?: readonly string[]
  /** Commit a checkpoint without a narrative floor. All other commits create a floor. */
  stateOnlyActions?: readonly string[]
  /** Pair the two receipts by decisionId on the current lineage. */
  settlement?: {submit: string; confirm: string; localSubmit?: string; legacyQuotePrefix?: string}
  /** Custom wire format for the two halves of a settlement. */
  settlementKey?(action:string, payload:Json): string | undefined
  actionPolicies?: Record<string, {reroll?: boolean; entryAction?: string; recapTool?: string}>
  /** Only server-side callers may submit these actions. */
  internalActions?: readonly string[]
  /** These actions require an active model runner, including any entry that spends resources. */
  requiresModels?: readonly string[]
  /** Resolve only the original player command. Automated continuations return undefined. */
  describePlayer?(state: S, event: TaskEvent): PlayerMessage | undefined
  agent?: AgentExtension<S>
  apply(state: S, action: string, payload: Json, floorId?: string, prepared?: Json, requestId?: string): Outcome<S>
}
export function defineKomaApp<S>(app: KomaApp<S>) {
  return app
}
