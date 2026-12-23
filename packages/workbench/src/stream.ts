import { failureKind, failureMessages, recoveryPoint, type RecoveryPoint, executionEvent, playerMessage, publicReply, type PublicReply, type PlayerOrigin, type ExecutionEvent, type Snapshot, type WriterPage, type ZoneRef } from '@koma/protocol'
import type { Bootstrap, History } from './surface'

export type Vocabulary = Bootstrap['vocabulary']
export const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const errorText = (v: unknown) => str(v).trim().replace(/^(?:\[\s*\]|\{\s*\})$/, '')
export const pretty = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2))
// Episode turns contain Writer outputs. A projected GM record can contain arrays of lines.
export function outputLines(outputs:unknown):string[] {
  if (!Array.isArray(outputs)) return []
  return outputs.flat().flatMap(output=>{
    const {beats,text}=object(output)
    if (Array.isArray(beats)) return beats.map(b=>object(b).text).filter(t=>typeof t==='string')
    if (typeof text==='string') return [text]
    return typeof output==='string' ? [output] : []
  })
}

type Floor = History[number]
export type RecapSource = NonNullable<Floor['presentation']['recapSource']>
export type AppliedChanges = NonNullable<Floor['presentation']['appliedChanges']>
type Status = 'running' | 'done' | 'failed' | 'cancelled'
export type ToolRow = {
  id: string
  name: string
  verb: string
  state: 'run' | 'done' | 'error' | 'stopped'
  input: unknown
  result?: unknown
}
export type Turn = {
  id: string
  branch: string
  action: string
  label: string
  question: string
  status: Status
  lane: string
  tools: ToolRow[]
  origin?: PlayerOrigin
  outputs: PublicReply[]
  events: ExecutionEvent[]
  error?: string
  stack?: string
  failureLabel?: string
  priorFailures?: {id:string; label:string; events:ExecutionEvent[]}[]
  canRetry?: boolean
  canRegenerate?: boolean
  recovery?: RecoveryPoint
  canReroll?: boolean
  time: number
  floor?: Floor
  entry?: Turn
  canFork: boolean
  featured: boolean
  compact?: string
  settlementFor?: string
  closes?: string
  summary?: string[]
  stage: string
  zone?: ZoneRef
  pages: WriterPage[]
}
function executionStage(role: unknown, tool?: ToolRow) {
  if (role === 'repair') return '正在修复格式'
  if (role === 'writer' || tool?.name === 'run_writer') return '正在生成回复'
  if (tool) return '正在' + tool.verb
  if (role === 'gm') return '正在思考'
  return '正在处理'
}

export function makeTurns(
  history: History,
  records: Map<string, ExecutionEvent[]>,
  s: Snapshot,
  v: Vocabulary,
): Turn[] {
  const byId = new Map(records),
    floors = new Map<string, Floor>()
  for (const f of [...history].reverse()) {
    floors.set(f.receipt.executionId, f)
    const row=f.reading
    const detail=byId.get(f.receipt.executionId)
    if (row && !f.evidence) {
      const base={sessionId:s.sessionId,mountId:s.mountId,mountEpoch:s.mountEpoch,branchId:row.branchId ?? s.branchId,
        executionId:row.executionId,clientRequestId:row.executionId,at:row.at}
      byId.set(row.executionId,[
        {...base,seq:1,kind:'running',data:{action:row.action,expectedCheckpointId:row.parent ?? '',payload:null}},
        ...(row.steps ?? []).map(step=>({...base,...step})),
      ])
    } else if (!detail) {
      const parsed = executionEvent.array().safeParse(f.evidence)
      byId.set(f.receipt.executionId, parsed.success ? parsed.data : [])
    }
  }
  const turns: Turn[] = []
  const checkpoints = new Map(history.map(f => [f.checkpointId, f.presentation.display.zone]))
  const visibleCheckpoints = new Set(s.checkpoints.map(cp=>cp.id))
  for (const [id, trace] of byId) {
    const events=trace.filter(e=>e.kind!=='compaction' || visibleCheckpoints.has(String(object(e.data).coveredThroughCheckpointId)))
    const f = floors.get(id),
      start = events.find((e) => e.kind === 'running'),
      input = object(start?.data)
    const action = f?.action ?? str(input.action),
      spec = v.actions[action]
    if (v.stream && !v.stream.actions.includes(action)) continue
    const last = events.findLast(e=>e.kind!=='compaction')
    const status: Status =
      last?.kind === 'failed' || last?.kind === 'cancelled' || last?.kind === 'done'
        ? last.kind
        : f
          ? 'done'
          : 'running'
    const terminal = object(last?.data)
    const published = publicReply.array().safeParse(f?.receipt.publicReplies ?? (status === 'done' ? terminal.publicReplies : undefined))
    const publicReplies = published.success ? published.data : []
    // Control receipts and reads have no deliverable. A newly committed floor can arrive after its trace.
    if (
      !f &&
      (['switch', 'fork', 'resetRun', 'returnBeforeEntry', 'continue'].includes(action) ||
        (status === 'done' && !terminal.floorId && !publicReplies.length))
    )
      continue
    const policy = object(events.findLast((e) => e.kind === 'dispatch')?.data)
    const calls = new Map<string, ToolRow>()
    for (const e of events) {
      const d = object(e.data),
        key = str(d.toolCallId),
        name = str(d.name)
      if (e.kind === 'tool_call')
        calls.set(key, { id: key, name, verb: v.tools[name] ?? name, state: 'run', input: d.input })
      const row = calls.get(key)
      if (row && (e.kind === 'tool_error' || e.kind === 'tool_result')) {
        row.state = e.kind === 'tool_error' ? 'error' : 'done'
        row.result = d.value ?? d.error
      }
    }
    if (status === 'failed' || status === 'cancelled')
      for (const row of calls.values()) if (row.state === 'run') row.state = 'stopped'
    const p = f?.presentation
    const label = p?.display.label ?? spec?.label ?? action
    const frozen = playerMessage.safeParse(input.player)
    const origin = p?.display.playerOrigin ?? (frozen.success ? frozen.data.playerOrigin : undefined)
    const question = frozen.success ? frozen.data.text : origin ? p?.display.text ?? '' : ''
    const values = (p?.turns ?? []).map(object)
    const writerRow = [...calls.values()].findLast((c) => c.name === 'run_writer')
    const presetId = str(
      values[0]?.presetId ?? f?.reading?.preset ?? object(writerRow?.input).presetId ?? object(policy.writer).presetId,
    )
    const outputs = [...publicReplies, ...(p?.outputs ?? [])]
    const tools = [...calls.values()],
      active = tools.findLast((r) => r.state === 'run')
    const modelEvent = events.findLast(
      (e) => e.kind === 'model_start' || e.kind === 'model_response' || e.kind === 'model_error',
    )
    const runningRole = modelEvent?.kind === 'model_start' ? object(modelEvent.data).role : undefined
    const err = object(object(last?.data).error)
    const message = errorText(err.message)
    const providerStatus = object(modelEvent?.data).status
    const settlement = v.execution.settlement
    const isSettlement = action===settlement?.submit || action===settlement?.localSubmit
    let kind=failureKind.safeParse(terminal.kind).data
    // Older journals can end in a parser error after the relay returned a
    // rate-limit notice as the original Writer text. Inspect this attempt only.
    if (!kind && status==='failed' && err.name==='SyntaxError') {
      const attempt=events.findLast(e=>e.kind==='running')?.seq ?? 0
      const draft=events.findLast(e=>e.seq>attempt && e.kind==='writer_response' && object(e.data).role==='writer')
      if (/^\s*(?:Error|HTTP)\s+429\b/i.test(str(object(draft?.data).returnedText))) kind='rate_limit'
    }
    const failureLabel = terminal.recoveryMismatch ? '旧版中断记录已失效，请从已保存的进度重新执行本轮。'
      : terminal.code==='HEAD_STALE' ? '观测进度已经更新，请返回当前画面。'
      : providerStatus === 429 || /no_keys|rate.limit/i.test(message)
      ? `请求受限${typeof providerStatus==='number' ? ' ('+providerStatus+')' : ''}，请稍后重试`
      : /function tools with reasoning_effort are not supported/i.test(message)
        ? '参数不兼容 (400)，当前模型不支持同时开启推理和工具调用'
        : kind ? failureMessages[kind]
        : providerStatus === 503 ? '供应商暂不可用 (503)，请稍后重试'
        : err.name==='SyntaxError' ? failureMessages.format : '这轮未能完成'
    const source = start?.branchId ?? s.branchId
    const compact =
      (f?.reading?.compact || (values[0]?.uiDensity ?? v.presets[presetId]?.uiDensity) === 'compact') && status === 'done' ? presetId : undefined
    turns.push({
      id,
      branch: source,
      action,
      label,
      question,
      status,
      lane: str(policy.lane),
      tools,
      origin, outputs,
      settlementFor:p?.settlementFor ?? str(input.settlementFor),
      closes:p?.closes,
      pages: p?.pages ?? [],
      zone: p?.display.zone ?? (!f && !spec?.summary && !isSettlement ? checkpoints.get(str(input.expectedCheckpointId)) : undefined),
      events,
      error: message || (status === 'failed' && writerRow?.state === 'error' ? '本轮演出委派未通过校验。' : undefined),
      stack: errorText(err.stack),
      ...(status==='failed' && {failureLabel}),
      recovery:recoveryPoint.safeParse(terminal.recovery).data,
      canRegenerate:!!v.execution.policies[action]?.reroll && !!v.execution.policies[action]?.entryAction,
      canRetry:(status==='failed' || status==='cancelled') && source===s.branchId && !v.execution.stateOnlyActions.includes(action) &&
        (input.expectedCheckpointId===s.checkpointId || action===settlement?.submit),
      canReroll:!!v.execution.policies[action]?.reroll && status==='done' && f?.checkpointId===s.checkpointId,
      time: start?.at ?? 0,
      floor: f,
      canFork: !!f?.canFork,
      featured: f?.presentation.display.featured ?? !!spec?.featured,
      compact,
      summary: p?.display.summary ?? (f && spec?.summary ? [] : undefined),
      stage: runningRole==='gm' && object(modelEvent?.data).presetId==='verify_memory'
        ? '正在查证旧事' : executionStage(runningRole, active),
    })
  }
  turns.sort((a, b) => a.time - b.time)
  const positions = new Map<string,Turn[]>()
  const superseded = new Set<Turn>()
  for (const turn of turns) {
    const input = object(turn.events.find(e=>e.kind==='running')?.data)
    if (typeof input.expectedCheckpointId!=='string' || input.payload===undefined) continue
    const base=turn.status==='done' ? input.rerollFrom ?? input.expectedCheckpointId : input.expectedCheckpointId
    const key = JSON.stringify(turn.settlementFor ? [turn.branch,turn.settlementFor] : [turn.branch,turn.action,base])
    const group = positions.get(key) ?? []
    group.push(turn)
    positions.set(key,group)
  }
  const failed = (turn:Turn) => turn.status==='failed' || turn.status==='cancelled'
  for (const group of positions.values()) {
    const committed=group.findLast(turn=>turn.status==='done')
    const recent=committed ?? group.findLast(turn=>turn.status==='running') ?? group.at(-1)!
    for (const turn of group) {
      if (turn===recent || (!failed(turn) && !(committed && turn.status==='running'))) continue
      if (failed(turn)) (recent.priorFailures ??= []).push({id:turn.id,label:turn.failureLabel ?? '已停止',events:turn.events})
      superseded.add(turn)
    }
  }
  const visible: Turn[] = []
  for (const t of turns) {
    if (superseded.has(t)) continue
    const previous = visible.at(-1)
    const entryAction = v.execution.policies[t.action]?.entryAction
    const input=object(t.events.find(e=>e.kind==='running')?.data)
    if (
      previous?.floor &&
      entryAction === previous.action &&
      previous.status === 'done' &&
      (input.rerollFrom ?? input.expectedCheckpointId) === previous.floor.checkpointId
    ) {
      t.entry = visible.pop()
      t.question = previous.question || t.question
      t.origin = previous.origin
    }
    visible.push(t)
  }
  return visible
}
export function compactGroups(turns: Turn[], breaks?:ReadonlySet<string>) {
  const groups: { id: string; items: Turn[] }[] = []
  for (const t of turns) {
    const prev = groups.at(-1)
    const first = prev?.items[0]
    // A work can reuse a compact preset for both an unsolicited event and a player's reply.
    if (first && t.compact && first.compact === t.compact && first.branch === t.branch &&
        first.action === t.action && first.origin?.method === t.origin?.method && !breaks?.has(t.id))
      prev.items.push(t)
    else groups.push({ id: t.id, items: [t] })
  }
  return groups
}

export function actorName(block:WriterPage['blocks'][number], speakers:Record<string,string>) {
  const name = block.speaker && (speakers[block.speaker] ?? block.speaker)
  // Legacy Writer pages stored only the display label.
  if (block.role==='narrator' || (!block.role && name==='旁白')) return undefined
  return name
}
