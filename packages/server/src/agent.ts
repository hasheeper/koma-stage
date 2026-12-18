import {estimateTokens} from '@koma/protocol/state-vfs'
import {gmBudget, toolTokens} from './gm-budget'
import { randomUUID } from 'node:crypto'
import { ToolChoiceViolationError, ToolLoopAgent, generateText, stepCountIs, tool, type ToolSet, type ModelMessage as AIMessage } from 'ai'
import {
  z, compileWriterPreset, restoreWriterText, type AssemblyEntry, type ModelMessage,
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
import { canonical } from './database'
import { gmCatalog, gmSystem } from './gm-catalog'
import { contextDelta, replay, type Line, type GMTurn } from './timeline'
import { GM_CONSTITUTION } from './gm-constitution'
import type { WorkingMemory } from './working-memory'
import { runTextTools, type ToolSpec } from './text-tools'

export interface Staged<S> {
  mutations: Mutation[]
  presentations: Json[]
  publicReplies: PublicReply[]
  outcome: Outcome<S>
  floorId: string
  deferred?: boolean
  gmTurn?: GMTurn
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
  memory?: WorkingMemory<S>,
  line?: Line,
  emergency?:()=>Promise<Line>,
): Promise<Staged<S>> {
  const extension = app.agent!
  const catalog=app.readLoreCatalog?.() ?? []
  const tools = {...extension.tools,...memory?.tools}
  const floorId = randomUUID()
  const mutations: Mutation[] = [],
    presentations: Json[] = [],
    publicReplies: PublicReply[] = []
  let outcome: Outcome<S> = { state: initial, result: null, kind: 'read' }
  let gmTurn: GMTurn | undefined
  let stopped = false
  let deferred = false
  const stage = (output: ToolOutput, terminal = false) => {
    signal.throwIfAborted()
    if (output.mutation) {
      // A joined close must see the latest player receipt inside the commit transaction.
      deferred = terminal && extension.joinedActions?.includes(event.action) === true
      if (!deferred) outcome = reduceMutation(app, outcome.state, output.mutation, event, floorId)
      mutations.push(output.mutation)
    }
    return output.value
  }
  async function writer(call: WriterCall, toolCallId: string, writerSignal: AbortSignal) {
    const recall = memory?.recall(outcome.state,call)
    const preset = extension.projectWriter(outcome.state, event, call, catalog, recall?.episodes,memory?.coveredScenePaths)
    const historyRecall = recall && {
      tokens:recall.tokens, episodes:recall.episodes.map(({episodeId,reasons})=>({episodeId,reasons})),
    }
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
        prefill,messages,...(role==='writer' && {entries:compiled.entries,...lore,historyRecall,memoryUsage:preset.memoryUsage}),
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
    assistantText?: string,
  ) {
    activeSignal.throwIfAborted()
    emit('tool_call', wire({ name, toolCallId: id, input, assistantText }))
    try {
      const value =
        name === 'run_writer'
          // Native and text tools already validated the work's schema, including its extensions.
          ? await writer(input as WriterCall, id, activeSignal)
          : stage(tools[name].execute(outcome.state, input, event, catalog),
              policy.lane === 'agent' && policy.stopAfter === name)
      emit('tool_result', wire({ name, toolCallId: id, value }))
      if (gmTurn) {
        const performed = name==='run_writer' && extension.projectPerformance
        gmTurn.calls.push({name,id,input,assistant:assistantText,
          value:performed ? {performance:performed(value)} : value})
      }
      if (policy.lane === 'agent' && policy.stopAfter === name) stopped = true
      return value
    } catch (error) {
      emit('tool_error', wire({ name, toolCallId: id, error: errorDetail(error) }))
      throw error
    }
  }
  if (policy.lane === 'direct_writer') {
    // Direct calls can also use the base envelope for work-private modes.
    const schema = extension.writerSchema?.or(writerCall) ?? writerCall
    await invoke('run_writer', schema.parse(policy.writer), randomUUID())
  } else {
    if (
      !Number.isSafeInteger(policy.maxSteps) ||
      policy.maxSteps < 1 ||
      (policy.stopAfter && !policy.tools.includes(policy.stopAfter))
    )
      throw Error('无效的宿主调度策略')
    const catalogTools = gmCatalog(extension,tools)
    const specs = new Map<string, ToolSpec>()
    const allowed = [...policy.tools]
    const taskSchemas:Record<string,unknown> = {}
    for (const name of allowed) {
      const spec = catalogTools.get(name)
      if (!spec) throw Error('未注册工具 ' + name)
      const schema = tools[name]?.taskSchema?.(initial)
      if (schema) {
        const {required,...current}=z.toJSONSchema(schema,{io:'input'})
        const {required:_,...common}=z.toJSONSchema(spec.schema,{io:'input'})
        taskSchemas[name]=canonical(current)===canonical(common) ? {required} : {...current,required}
      }
      specs.set(name,schema ? {...spec,schema} : spec)
    }
    const declared=line ? catalogTools : specs
    if (!models) throw Error('导演需要模型绑定')
    const presetId = models.mock && policy.sampleId ? policy.sampleId : event.action
    const {protocol:_, toolTransport, ...settings} = models('gm', presetId, signal, emit, { left: policy.maxSteps * 3 })
    const history=line ? replay(line,toolTransport==='text_compat') : []
    const recall = memory?.recall(initial)
    const projected = extension.projectContext(initial,event,catalog,recall?.episodes,memory?.coveredScenePaths,!!line)
    const assemble=(line?:Line)=>{
      const delta=line && contextDelta(line,projected)
      const prompt = JSON.stringify({
        event, context:delta?.context ?? projected,
        ...(line && {task:policy.task,allowed,required:policy.stopAfter,taskSchemas,
          origin:app.describePlayer?.(initial,event)?.playerOrigin,records:memory?.since(line)}),
        ...(memory && policy.tools.includes('inspect_state') && {memory:{
          ...memory.index(initial,catalog),
          episodes:recall?.episodes.map(({episodeId,reasons})=>({episodeId,reasons})),
        }}),
        ...(policy.tools.includes('activate_lore_entry') && {loreCandidates:loreLibrary(catalog).candidates}),
      })
      if (delta) gmTurn={prompt,calls:gmTurn?.calls ?? [],contextHashes:delta.contextHashes}
      return prompt
    }
    const prompt=assemble(line)
    const instructions = line ? gmSystem(extension.skill) : [GM_CONSTITUTION, extension.skill, policy.task].filter(Boolean).join('\n\n')
    // Replace the committed prefix once. Keep this task's tool pairs, corrections and remaining steps.
    const {limit}=gmBudget(models.gmCapacity)
    const overhead=line ? estimateTokens(instructions)+toolTokens(declared,toolTransport==='text_compat') : 0
    let replacement:AIMessage[]|undefined
    let attempted=false
    async function prepareMessages(messages:AIMessage[]) {
      if (!line || !emergency) return messages
      if (!attempted && overhead+estimateTokens(JSON.stringify(messages))>=limit*0.9) {
        attempted=true
        const refreshed=await emergency()
        if (refreshed.anchor!==line.anchor) {
          const task=messages[history.length]
          const suffix=typeof task?.content==='string' ? task.content.slice(prompt.length) : ''
          replacement=[...replay(refreshed,toolTransport==='text_compat'),{role:'user',content:assemble(refreshed)+suffix}]
        }
      }
      return replacement ? [...replacement,...messages.slice(history.length+1)] : messages
    }
    const missingDelivery = () => Error(policy.stopAfter === 'run_writer'
      ? '导演未调用 Writer 交付本轮演出，可以重试本轮。'
      : '导演未使用 ' + policy.stopAfter + ' 提交本轮结果。')

    const runNative = async () => {
      const tools: ToolSet = Object.create(null)
      let tail = Promise.resolve()
      let failure: { error: unknown } | undefined
      for (const [name, spec] of declared) {
        tools[name] = tool({
          description: spec.description,
          inputSchema: spec.schema,
          execute: (input, { toolCallId, abortSignal }) => {
            // Providers may return parallel calls. Never run siblings beyond the brake or after a failure.
            const pending = tail.then(async () => {
              if (failure) throw failure.error
              if (stopped) return { skipped: 'host_stop' }
              const admitted = specs.get(name)
              if (!admitted) throw Error('本次任务未准入工具 ' + name)
              return invoke(
                name,
                admitted===spec ? input : admitted.schema.parse(input),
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
        prepareStep: async ({stepNumber,messages}) => ({
          messages:await prepareMessages(messages),
          ...(policy.stopAfter && stepNumber===policy.maxSteps-1 && {
            ...(!line && {activeTools:[policy.stopAfter]}),
            toolChoice:{type:'tool' as const,toolName:policy.stopAfter},
          }),
        }),
        stopWhen: [() => stopped || !!failure, stepCountIs(policy.maxSteps)],
      })
      const messages = [...history,{role:'user' as const, content:prompt}]
      let reply = await finish(agent.generate({ messages, abortSignal: settings.abortSignal }))
      const rememberText = (steps:typeof reply.steps) => {
        for (const step of steps) {
          const call=gmTurn?.calls.find(c=>c.id===step.toolCalls[0]?.toolCallId)
          if (call && step.text) call.text=step.text
        }
      }
      rememberText(reply.steps)
      if (policy.stopAfter === 'run_writer' && !stopped && reply.steps.length < policy.maxSteps) {
        // A plain-text or empty reply can stop the SDK loop before its final required-tool step.
        reply = await finish(generateText({
          ...settings,
          tools,
          ...(!line && {activeTools:['run_writer']}),
          toolChoice: line ? {type:'tool',toolName:'run_writer'} : 'required',
          system: instructions,
          messages:await prepareMessages([...messages,...reply.response.messages,
            {role:'user',content:'上一条回复没有交付演出。现在按本轮任务调用 run_writer，完成交付。'}]),
        }))
        rememberText(reply.steps)
      }
      return reply
    }
    const reply = toolTransport === 'text_compat' && specs.size
      ? await runTextTools({
          settings, instructions, prompt, history, prepareMessages, declarations:declared, tools:specs, emit,
          maxSteps: policy.maxSteps, stopAfter: policy.stopAfter,
          execute: (name, input, assistant) => invoke(name, input, randomUUID(), settings.abortSignal, assistant),
        })
      : await runNative()
    if (policy.stopAfter && !stopped) throw missingDelivery()
    if (gmTurn && reply.finishReason==='stop' && !stopped) gmTurn.text=reply.text
    if (policy.publishFinal && reply.finishReason === 'stop' && reply.text.length) {
      const format = policy.publishFinal === true ? 'text' : policy.publishFinal
      publicReplies.push(publicReply.parse({scope: 'agent', [format]: format === 'json' ? JSON.parse(reply.text) : reply.text}))
    }
    if (!mutations.length) outcome = { ...outcome, result: reply.text }
  }
  signal.throwIfAborted()
  return { floorId, mutations, presentations, publicReplies, outcome, deferred, gmTurn }
}
