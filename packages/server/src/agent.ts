import { randomUUID } from 'node:crypto'
import { ToolChoiceViolationError, ToolLoopAgent, generateText, stepCountIs, tool, type ToolSet } from 'ai'
import {
  compileWriterPreset, restoreWriterText, type AssemblyEntry, type ModelMessage,
  writerCall,
  publicReply,
  writerPage,
  type PublicReply,
  type DispatchPolicy,
  type KomaApp,
  type Json,
  type Mutation,
  type Outcome,
  type TaskEvent,
  type ToolOutput,
  type WriterCall,
} from '@koma/protocol'
import {loreLibrary,snapshotLore} from './lore-library'
import {applyPresetRules} from './preset-rules'
import { errorDetail, wire, type Emit, type ModelAccess } from './models'
import { GM_CONSTITUTION } from './gm-constitution'

export interface Staged<S> {
  mutations: Mutation[]
  presentations: Json[]
  publicReplies: PublicReply[]
  outcome: Outcome<S>
  floorId: string
}
export function reduceMutation<S>(
  app: KomaApp<S>,
  state: S,
  m: Mutation,
  event: TaskEvent,
  floor: string,
) {
  const next = app.apply(
    state,
    m.action,
    m.payload,
    app.floorActions?.includes(m.action) ? floor : undefined,
    m.prepared,
    event.clientRequestId,
  )
  if (next.kind && next.kind !== 'commit') throw Error('状态工具只能提交作品状态')
  return next
}

function hasMappedSystem(entries:AssemblyEntry[]) {
  let leading=true
  for(const entry of entries) for(const message of entry.items ?? [entry]) {
    if(message.role!=='system') leading=false
    else if(!leading) return true
  }
  return false
}

export async function runAgent<S>(
  app: KomaApp<S>,
  initial: S,
  event: TaskEvent,
  policy: Exclude<DispatchPolicy, { lane: 'reducer' }>,
  models: ModelAccess | undefined,
  signal: AbortSignal,
  emit: Emit,
): Promise<Staged<S>> {
  const extension = app.agent!
  const catalog=app.readLoreCatalog?.() ?? []
  const floorId = randomUUID()
  const mutations: Mutation[] = [],
    presentations: Json[] = [],
    publicReplies: PublicReply[] = []
  let outcome: Outcome<S> = { state: initial, result: null, kind: 'read' }
  let stopped = false
  const stage = (output: ToolOutput) => {
    signal.throwIfAborted()
    if (output.mutation) {
      outcome = reduceMutation(app, outcome.state, output.mutation, event, floorId)
      mutations.push(output.mutation)
    }
    return output.value
  }
  async function writer(call: WriterCall, toolCallId: string, writerSignal: AbortSignal) {
    const preset = extension.projectWriter(outcome.state, event, call, catalog)
    const budget = { left: 3 }
    const spec=preset.preset
    const historyTexts=await applyPresetRules(preset.history.map(h=>h.content),spec.rules,'Prompt-Only',writerSignal)
    const history=preset.history.map((h,i)=>({...h,content:historyTexts[i]}))
    const profile=spec.generationProfileRef ?? call.presetId
    const first=models?.('writer',profile,writerSignal,emit,budget,toolCallId)
    const compiled=compileWriterPreset({...preset,history},first?.protocol)
    const lore=snapshotLore(preset.loreBooks,compiled.entries,catalog)
    const policy=spec.mergePolicy ?? 'none'
    const mapped=first?.protocol==='google' && (policy==='none'||policy==='merge_adjacent_role') && hasMappedSystem(compiled.entries)
    let messages:ModelMessage[]=compiled.messages, original:string|undefined, contextSeq:number|undefined
    const repairSeqs:number[]=[]
    for (;;) {
      writerSignal.throwIfAborted()
      const role=original===undefined ? 'writer' : 'repair'
      const prefill=role==='writer' && spec.assistantPrefill ? spec.assistantPrefill : ''
      const settings=role==='writer' ? first : models?.('repair',profile,writerSignal,emit,budget,toolCallId)
      const seq=emit('writer_request',wire({role,toolCallId,presetId:spec.presetId,codecRef:spec.codecRef,protocol:settings?.protocol,mergePolicy:role==='writer'?policy:'none',
        prefill,messages,...(role==='writer' && {entries:compiled.entries,...lore}),
        ...(role==='writer' && mapped && {roleMapping:'Google · 后置 system 按原位转为 user，相邻 user 合并'})}))
      if(typeof seq==='number') {
        if(role==='writer') contextSeq=seq
        else repairSeqs.push(seq)
      }
      let text:string
      if(settings) {
        const {protocol:_,...options}=settings
        text=(await generateText({...options,messages,allowSystemInMessages:true})).text
      } else {
        if(preset.demoRaw===undefined) throw Error('此预设缺少演示样本')
        text=preset.demoRaw
        budget.left=0
        emit('model_start',wire({source:'demo',role,toolCallId,messages}))
        emit('model_response',wire({source:'demo',role,toolCallId,content:[{type:'text',text}]}))
      }
      writerSignal.throwIfAborted()
      const fullRaw=restoreWriterText(text,prefill)
      emit('writer_response',wire({role,toolCallId,requestSeq:seq,prefill,returnedText:text,fullRaw}))
      let output:ToolOutput
      try { output=preset.decode(fullRaw) }
      catch(error) {
        emit('format_error',wire({toolCallId,error:errorDetail(error)}))
        if(budget.left===0) throw error
        original ??= fullRaw
        messages=[
          {role:'system',content:'仅修复以下原文的格式，保存原句。'+preset.format},
          {role:'user',content:JSON.stringify({original:fullRaw,issue:errorDetail(error).message})},
        ]
        continue
      }
      const reading=preset.publication?.scope==='scene' ? extension.displayReading?.(call.presetId,output.value) : undefined
      const display=reading && await applyPresetRules(reading.map(b=>b.text),spec.rules,'Display-Only',writerSignal)
      if (preset.publication)
        publicReply.parse({scope: preset.publication.scope, [preset.publication.format]: output.value})
      const presentation = wire({
        publication: preset.publication ?? null,
        toolCallId,
        presetId: call.presetId,
        uiDensity:spec.uiDensity,
        mode: call.mode,
        decision: call.decision,
        value: output.value,
        ...(reading && display && {
          page:writerPage.parse({toolCallId,blocks:reading.map((b,i)=>({...b,text:display[i]})),
            ...lore,entries:compiled.entries,rawText:text,fullRaw,draft:original,contextSeq,repairSeqs}),
        }),
      })
      presentations.push(presentation)
      emit('writer_result', presentation)
      return stage(output)
    }
  }
  async function invoke(
    name: string,
    input: Record<string, unknown>,
    id: string,
    activeSignal = signal,
  ) {
    activeSignal.throwIfAborted()
    emit('tool_call', wire({ name, toolCallId: id, input }))
    try {
      const value =
        name === 'run_writer'
          ? await writer(writerCall.parse(input), id, activeSignal)
          : stage(extension.tools[name].execute(outcome.state, input, event, catalog))
      emit('tool_result', wire({ name, toolCallId: id, value }))
      if (policy.lane === 'agent' && policy.stopAfter === name) stopped = true
      return value
    } catch (error) {
      emit('tool_error', wire({ name, toolCallId: id, error: errorDetail(error) }))
      throw error
    }
  }
  if (policy.lane === 'direct_writer') {
    await invoke('run_writer', policy.writer, randomUUID())
  } else {
    if (
      !Number.isSafeInteger(policy.maxSteps) ||
      policy.maxSteps < 1 ||
      (policy.stopAfter && !policy.tools.includes(policy.stopAfter))
    )
      throw Error('无效的宿主调度策略')
    const tools: ToolSet = Object.create(null)
    let tail = Promise.resolve()
    let failure: { error: unknown } | undefined
    for (const name of policy.tools) {
      const spec =
        name === 'run_writer'
          ? {
              description: '委派无工具的文笔子代理。提交本轮预设、阶段、公开简报与导演决定。',
              schema: extension.writerSchema ?? writerCall,
            }
          : Object.hasOwn(extension.tools, name)
            ? extension.tools[name]
            : undefined
      if (!spec) throw Error('未注册工具 ' + name)
      tools[name] = tool({
        description: spec.description,
        inputSchema: spec.schema,
        execute: (input, { toolCallId, abortSignal }) => {
          // Providers may return parallel calls. Never run siblings beyond the brake or after a failure.
          const pending = tail.then(async () => {
            if (failure) throw failure.error
            if (stopped) return { skipped: 'host_stop' }
            return invoke(
              name,
              input,
              toolCallId,
              abortSignal ? AbortSignal.any([signal, abortSignal]) : signal,
            )
          })
          tail = pending.then(
            () => {},
            (error) => {
              failure ??= { error }
            },
          )
          return pending
        },
      })
    }
    if (!models) throw Error('导演需要模型绑定')
    const {protocol:_,...settings} = models('gm', event.action, signal, emit, { left: policy.maxSteps * 3 })
    const prompt = (state: S) => JSON.stringify({ event, context: extension.projectContext(state, event),
      ...(policy.tools.includes('activate_lore_entry') && {loreCandidates:loreLibrary(catalog).candidates}) })
    const instructions = [GM_CONSTITUTION, extension.skill, policy.task].filter(Boolean).join('\n\n')
    const missingDelivery = () => Error(policy.stopAfter === 'run_writer'
      ? '导演未调用 Writer 交付本轮演出，可以重试本轮。'
      : '导演未使用 ' + policy.stopAfter + ' 提交本轮结果。')
    const finish = <T>(pending: Promise<T>) => pending.finally(async () => {
      await tail
      if (failure) throw failure.error
    }).catch(error => {
      if (policy.stopAfter && ToolChoiceViolationError.isInstance(error)) throw missingDelivery()
      throw error
    })
    const agent = new ToolLoopAgent({
      ...settings,
      tools,
      instructions,
      prepareStep: ({ stepNumber }) =>
        policy.stopAfter && stepNumber === policy.maxSteps - 1
          ? { activeTools: [policy.stopAfter], toolChoice: { type: 'tool', toolName: policy.stopAfter } }
          : {},
      stopWhen: [() => stopped || !!failure, stepCountIs(policy.maxSteps)],
    })
    let reply = await finish(agent.generate({ prompt: prompt(initial), abortSignal: settings.abortSignal }))
    if (policy.stopAfter === 'run_writer' && !stopped && reply.steps.length < policy.maxSteps) {
      // A plain-text or empty reply can stop the SDK loop before its final required-tool step.
      reply = await finish(generateText({
        ...settings,
        tools,
        activeTools: ['run_writer'],
        toolChoice: 'required',
        system: instructions + '\n上一条回复没有交付演出。现在按本轮任务调用 run_writer，完成交付。',
        prompt: prompt(outcome.state),
      }))
    }
    if (policy.stopAfter && !stopped) throw missingDelivery()
    if (policy.publishFinal && reply.finishReason === 'stop' && reply.text.length) {
      const format = policy.publishFinal === true ? 'text' : policy.publishFinal
      publicReplies.push(publicReply.parse({scope: 'agent', [format]: format === 'json' ? JSON.parse(reply.text) : reply.text}))
    }
    if (!mutations.length) outcome = { ...outcome, result: reply.text }
  }
  signal.throwIfAborted()
  return { floorId, mutations, presentations, publicReplies, outcome }
}
