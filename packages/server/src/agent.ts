import {estimateTokens, verification, verificationInstruction, writerQuestion} from '@koma/protocol/state-vfs'
import {writerMemory} from './writer-memory'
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
import {checkProviderText, ModelFailure} from './model-failure'
import { canonical } from './database'
import { gmCatalog, gmSystem } from './gm-catalog'
import { contextDelta, directoryDelta, replay, type Line, type GMTurn } from './timeline'
import { GM_CONSTITUTION } from './gm-constitution'
import type { WorkingMemory } from './working-memory'
import { runTextTools, type ToolSpec } from './text-tools'
import {checkProgress, progressHash, type AgentRecovery, type WriterProgress} from './recovery'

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
  recovery?:AgentRecovery,
  catalog=app.readLoreCatalog?.() ?? [],
): Promise<Staged<S>> {
  const extension = app.agent!
  const tools = {...extension.tools,...memory?.tools}
  const evidence=memory?.search(initial,catalog).slice(0,2) ?? []
  const floorId = recovery?.point.floorId ?? randomUUID()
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
  async function writer(call: WriterCall, progress:WriterProgress, writerSignal: AbortSignal) {
    const toolCallId=progress.id
    const recall = memory?.recall(outcome.state,call)
    const base = extension.projectWriter(outcome.state, event, call, catalog, recall?.episodes,memory?.coveredScenePaths)
    const visible=outcome.state===initial ? evidence : memory?.search(outcome.state,catalog) ?? []
    const shared=evidence.filter(row=>visible.some(v=>v.id===row.id && v.text===row.text))
    let preset=writerMemory(base,shared)
    const presetHash=progressHash(preset)
    checkProgress(!progress.presetHash || progress.presetHash===presetHash)
    progress.presetHash=presetHash
    const historyRecall = recall && {
      tokens:recall.tokens, episodes:recall.episodes.map(({episodeId,reasons})=>({episodeId,reasons})),
    }
    const budget = { left: 3 }
    const spec=preset.preset
    const historyTexts=await applyPresetRules(preset.history.map(h=>h.content),spec.rules,'Prompt-Only',writerSignal)
    const history=preset.history.map((h,i)=>({...h,content:historyTexts[i]}))
    const profile=spec.generationProfileRef ?? call.presetId
    const query=preset.askGM && {mode:preset.askGM,prefill:spec.assistantPrefill ?? ''}
    const first=models?.('writer',profile,writerSignal,emit,budget,toolCallId,query)
    if (first) {
      checkProgress(!progress.questionSeq || progress.protocol===first.protocol)
      progress.protocol=first.protocol
    }
    let compiled=compileWriterPreset({...preset,history},progress.protocol)
    const lore=snapshotLore(preset.loreBooks,compiled.entries,catalog)
    const mergePolicy=spec.mergePolicy ?? 'none'
    const mapped=first?.protocol==='google' && (mergePolicy==='none'||mergePolicy==='merge_adjacent_role') && hasMappedSystem(compiled.entries)
    const repairMessages=(fullRaw:string,issue:string):ModelMessage[]=>[
      {role:'system',content:'仅修复以下原文的格式，保存原句。'+preset.format},
      {role:'user',content:JSON.stringify({original:fullRaw,issue})},
    ]
    // Only validated GM work survives a failed attempt. Never feed an old
    // draft, diagnostic or repair response back into a new Writer request.
    let original:string|undefined
    let source:readonly string[]|undefined
    let contextSeq:number|undefined
    const repairSeqs:number[]=[]
    let messages=compiled.messages
    async function verify(question:string) {
      if (!models) throw Error('查证需要绑定 GM')
      const hits=memory?.search(outcome.state,catalog,question) ?? []
      // A more precise question can locate a different turn in the same episode.
      const bySource=new Map(hits.map(item=>[item.id,item]))
      for (const item of shared) {
        if (!bySource.has(item.id)) bySource.set(item.id,item)
      }
      const candidates=[...bySource.values()]
      const candidatesHash=progressHash(candidates)
      let checked=progress.verificationSeq ? recovery?.verification(progress.verificationSeq) : undefined
      if (!checked) {
        const {protocol:_,toolTransport:__,...options}=models('gm','verify_memory',writerSignal,emit,{left:3},toolCallId)
        const request=JSON.stringify({
          question,event,origin:app.describePlayer?.(initial,event)?.playerOrigin,call,
          lens:extension.sceneLens?.(outcome.state,event),writerView:compiled.messages,
          candidates:candidates.map(({text,blurred,startTurn,endTurn},i)=>({number:i+1,text,blurred,startTurn,endTurn})),
        })
        const result=await generateText({...options,system:verificationInstruction,prompt:request})
        writerSignal.throwIfAborted()
        let verdict
        try { verdict=verification(result.text,candidates.length) }
        catch(error) { throw new ModelFailure('tool_format',errorDetail(error).message) }
        const {note,sources}=verdict
        checked={note,ids:sources.map(n=>candidates[n-1].id),candidatesHash}
        const data=wire({...checked,role:'verification',toolCallId,questionSeq:progress.questionSeq,usage:result.usage})
        if (recovery) recovery.save('writer_response',data,seq=>{
          progress.verificationSeq=seq
          recovery.point.phase='writer'
        })
        else emit('writer_response',data)
      }
      checkProgress(checked.candidatesHash===candidatesHash)
      const selected=checked.ids.map(id=>candidates.find(row=>row.id===id)!)
      preset=writerMemory(base,selected,checked.note)
      compiled=compileWriterPreset({...preset,history},progress.protocol)
      messages=compiled.messages
      const rewriteHash=progressHash(messages)
      checkProgress(!progress.rewriteHash || progress.rewriteHash===rewriteHash)
      progress.rewriteHash=rewriteHash
      budget.left=3
    }
    if (progress.questionSeq && recovery) {
      const question=writerQuestion(recovery.response(progress.questionSeq).fullRaw,preset.askGM)
      checkProgress(question)
      await verify(question)
    }
    for (;;) {
      writerSignal.throwIfAborted()
      const role=original===undefined ? 'writer' : 'repair'
      const prefill=role==='writer' && spec.assistantPrefill ? spec.assistantPrefill : ''
      const settings=role==='writer' && !progress.rewriteHash ? first : models?.(role,profile,writerSignal,emit,budget,toolCallId)
      const request=wire({role,toolCallId,presetId:spec.presetId,codecRef:spec.codecRef,protocol:settings?.protocol,mergePolicy:role==='writer'?mergePolicy:'none',
        prefill,messages,...(role==='writer' && {entries:compiled.entries,...lore,historyRecall,memoryUsage:preset.memoryUsage,
          memorySources:preset.sources,verificationSeq:progress.verificationSeq}),
        ...(role==='writer' && mapped && {roleMapping:'Google · 后置 system 按原位转为 user，相邻 user 合并'})})
      const seq=recovery && role==='writer' && (policy.lane==='agent' || progress.questionSeq)
        ? recovery.save('writer_request',request,()=>{
            recovery.point.writer=progress
            recovery.point.phase='writer'
          })
        : emit('writer_request',request)
      if (typeof seq==='number') {
        if (role==='writer') contextSeq=seq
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
      if (!text.trim() && (preset.publication || role==='repair')) throw new ModelFailure('generation')
      const fullRaw=restoreWriterText(text,prefill)
      let question
      try { question=writerQuestion(fullRaw,role==='writer' && !progress.rewriteHash ? preset.askGM : undefined) }
      catch(error) { throw new ModelFailure('format',errorDetail(error).message) }
      const response=wire({role,toolCallId,requestSeq:seq,prefill,returnedText:text,fullRaw,question})
      if (question) {
        if (recovery) recovery.save('writer_response',response,seq=>{
          progress.questionSeq=seq
          recovery.point.writer=progress
          recovery.point.phase='gm'
        })
        else emit('writer_response',response)
        await verify(question)
        continue
      }
      emit('writer_response',response)
      let output:ToolOutput
      try { output=preset.decode(fullRaw) }
      catch(error) {
        const detail=errorDetail(error)
        if (role==='writer') {
          source=preset.repairSource?.(fullRaw)
          if (!text.trim() || source?.length===0) throw new ModelFailure('generation',detail.message)
          source?.forEach(checkProviderText)
        }
        emit('format_error',wire({role,toolCallId,error:detail}))
        if (role==='repair' || budget.left===0) throw new ModelFailure('format',detail.message)
        original=fullRaw
        messages=repairMessages(fullRaw,detail.message)
        continue
      }
      const reading=preset.publication?.scope==='scene' ? extension.displayReading?.(call.presetId,output.value) : undefined
      const lines=reading?.map(block=>block.text) ?? preset.repairSource?.(fullRaw)
      lines?.forEach(checkProviderText)
      if (source && (lines?.length!==source.length || source.some((line,i)=>line!==lines[i]))) {
        const error=new ModelFailure('format','修复稿改变了原文，已放弃本次交付。')
        emit('format_error',wire({role,toolCallId,error:errorDetail(error)}))
        throw error
      }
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
      const presentationSeq=emit('writer_result', presentation)
      return {output,presentationSeq:typeof presentationSeq==='number' ? presentationSeq : undefined}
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
    const inputHash=progressHash([name,input])
    const previous=recovery?.takeTool(id,inputHash)
    const terminal=policy.lane==='direct_writer' || policy.stopAfter===name
    const call=wire({ name, toolCallId: id, input, assistantText })
    const progress:WriterProgress=recovery?.point.writer ?? {id,inputHash}
    if (!previous) {
      checkProgress(progress.id===id && progress.inputHash===inputHash)
      if (recovery && name==='run_writer' && policy.lane==='agent') {
        recovery.save('tool_call',call,()=>{
          recovery.point.writer=progress
          recovery.point.phase=progress.questionSeq && !progress.verificationSeq ? 'gm' : 'writer'
        })
      } else emit('tool_call',call)
    }
    try {
      let value:Json
      if (previous) {
        if (previous.presentation) presentations.push(previous.presentation)
        value=stage({value:previous.value,mutation:previous.tool.mutation},terminal && name!=='run_writer')
        checkProgress(progressHash(outcome.state)===previous.tool.stateHash)
      } else {
        const {output,presentationSeq}=name==='run_writer'
          ? await writer(input as WriterCall, progress, activeSignal)
          : {output:tools[name].execute(outcome.state,input,event,catalog),presentationSeq:undefined}
        value=stage(output,terminal && name!=='run_writer')
        const result=wire({name,toolCallId:id,value})
        if (recovery) recovery.completed(result,{id,inputHash,presentationSeq,mutation:output.mutation,
          stateHash:progressHash(outcome.state)},terminal)
        else emit('tool_result',result)
      }
      if (gmTurn) {
        const performed = name==='run_writer' && extension.projectPerformance
        gmTurn.calls.push({name,id,input,assistant:assistantText,
          value:performed ? {performance:performed(value)} : extension.projectReceipt?.(name,value) ?? value})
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
    await invoke('run_writer', schema.parse(policy.writer), recovery?.nextId ?? randomUUID())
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
    const {protocol:_, toolTransport:currentTransport='native', ...settings} = models('gm', presetId, signal, recovery?.gmEvents(emit) ?? emit, { left: policy.maxSteps * 3 })
    // A new Writer binding can accompany a transport change. Decode the saved GM
    // delegation in its original format, then check compatibility before a live GM step.
    const toolTransport=recovery?.point.transport ?? currentTransport
    if (recovery) {
      recovery.point.transport=toolTransport
      settings.model=recovery.gmModel(settings.model,currentTransport)
    }
    const history=line ? replay(line,toolTransport==='text_compat') : []
    const recall = memory?.recall(initial)
    const projected = extension.projectContext(initial,event,catalog,recall?.episodes,memory?.coveredScenePaths,!!line)
    const assemble=(line?:Line)=>{
      const delta=line && contextDelta(line,projected)
      const directory=directoryDelta(line)
      const index=memory && policy.tools.includes('inspect_state') ? memory.index(initial,catalog) : undefined
      const prompt = JSON.stringify({
        event, context:delta?.context ?? projected,
        ...(evidence.length && {evidence}),
        ...(delta?.contextRemoved.length && {contextRemoved:delta.contextRemoved}),
        ...(line && {task:policy.task,allowed,required:policy.stopAfter,taskSchemas,
          origin:app.describePlayer?.(initial,event)?.playerOrigin,records:memory?.since(line)}),
        ...(index && {memory:{
          ...index,
          paths:directory.send('paths',index.paths),
          books:directory.send('books',index.books),
          episodes:recall?.episodes.map(({episodeId,reasons})=>({episodeId,reasons})),
        }}),
        ...(policy.tools.includes('activate_lore_entry') && {loreCandidates:directory.send('loreCandidates',loreLibrary(catalog).candidates,event.action)}),
        ...(Object.keys(directory.removed).length && {directoryRemoved:directory.removed}),
      })
      if (delta) gmTurn={prompt,directories:directory.baseline,calls:gmTurn?.calls ?? [],contextHashes:delta.contextHashes}
      return prompt
    }
    const prompt=assemble(line)
    const instructions = line ? gmSystem(extension.skill) : [GM_CONSTITUTION, extension.skill, policy.task].filter(Boolean).join('\n\n')
    // Replace the committed prefix once. Keep this task's tool pairs, corrections and remaining steps.
    const {emergencyThreshold}=gmBudget(models.gmCapacity)
    const overhead=line ? estimateTokens(instructions)+toolTokens(declared,toolTransport==='text_compat') : 0
    let replacement:AIMessage[]|undefined
    let attempted=false
    async function prepareMessages(messages:AIMessage[]) {
      if (!line || !emergency || recovery?.replaying) return messages
      if (!attempted && overhead+estimateTokens(JSON.stringify(messages))>=emergencyThreshold) {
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
    const missingDelivery = () => new ModelFailure('tool_format',policy.stopAfter === 'run_writer'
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
              if (!admitted) throw new ModelFailure('tool_format','本次任务未准入工具 ' + name)
              const validated=admitted===spec ? undefined : admitted.schema.safeParse(input)
              if (validated && !validated.success) throw new ModelFailure('tool_format',errorDetail(validated.error).message)
              return invoke(
                name,
                validated?.data ?? input,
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
          execute: (name, input, assistant) => invoke(name, input, recovery?.nextId ?? randomUUID(), settings.abortSignal, assistant),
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
