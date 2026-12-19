import {randomUUID} from 'node:crypto'
import {wrapLanguageModel} from 'ai'
import type {EventKind, Json, Mutation, RecoveryPoint} from '@koma/protocol'
import {hash} from './database'
import type {Emit, Model} from './models'

type CompletedTool = {
  id:string
  inputHash:string
  resultSeq:number
  mutation?:Mutation
  stateHash:string
  presentationSeq?:number
}
export type WriterProgress = {
  id:string
  inputHash:string
  presetHash?:string
  protocol?:string
  contextSeq?:number
  questionSeq?:number
  verificationSeq?:number
  rewriteHash?:string
  repairSeqs:number[]
  originalSeq?:number
  responseSeq?:number
  issue?:string
}
// Only the private ledger stores prepared mutations. Large replies already live in the journal.
export type Progress = {
  version:1
  head:string
  signature:string
  transport?:'native'|'text_compat'
  floorId:string
  phase:RecoveryPoint['phase']
  gm:number[]
  tools:CompletedTool[]
  writer?:WriterProgress
}
type Reply = Awaited<ReturnType<Model['doGenerate']>>
type Save = (kind:EventKind,data:Json,update:(seq:number)=>void)=>number

export const packageRevisions=new WeakMap<object,string>()
export class RecoveryMismatch extends Error {}
export function checkProgress(condition:unknown):asserts condition {
  if (!condition) throw new RecoveryMismatch('已保存的步骤与当前任务不一致，请重新执行本轮。')
}

export function startProgress(head:string,signature:string):Progress {
  return {version:1,head,signature,floorId:randomUUID(),phase:'gm',gm:[],tools:[]}
}

export class AgentRecovery {
  private readonly previousGm:number[]
  private readonly previousTools:CompletedTool[]
  constructor(readonly point:Progress, readonly save:Save,
    private readonly read:(seq:number,kind:EventKind)=>Json) {
    this.previousGm=point.gm.slice()
    this.previousTools=point.tools.slice()
  }

  get replaying() {return this.previousGm.length>0}
  get nextId() {return this.previousTools[0]?.id ?? this.point.writer?.id}

  // Rebuild the SDK's original tool groups, corrections and step budget locally.
  // Bypass provider middleware for recorded responses: no calls, usage or activity events.
  gmModel(model:Model,transport:Progress['transport']) {
    if (!this.replaying) return model
    return wrapLanguageModel({model,middleware:{
      specificationVersion:'v3',
      wrapGenerate:async ({doGenerate})=>{
        const seq=this.previousGm.shift()
        if (!seq) {
          checkProgress(!this.previousTools.length && !this.point.writer && this.point.transport===transport)
          return doGenerate()
        }
        const reply=this.read(seq,'model_response') as Pick<Reply,'content'|'finishReason'|'usage'>
        return {content:reply.content,finishReason:reply.finishReason,usage:reply.usage,warnings:[]}
      },
    }})
  }
  gmEvents(emit:Emit):Emit {
    return (kind,data)=>{
      const seq=emit(kind,data)
      // Become durable only together with an accepted tool or delegation.
      if (kind==='model_response' && typeof seq==='number') this.point.gm.push(seq)
      return seq
    }
  }
  takeTool(id:string,inputHash:string) {
    const tool=this.previousTools.shift()
    if (!tool) return
    checkProgress(tool.id===id && tool.inputHash===inputHash)
    const {value}=this.read(tool.resultSeq,'tool_result') as {value:Json}
    const presentation=tool.presentationSeq && this.read(tool.presentationSeq,'writer_result')
    return {tool,value,presentation}
  }
  verification(seq:number) {
    return this.read(seq,'writer_response') as {note:string;ids:string[];candidatesHash:string}
  }
  response(seq:number) {
    return this.read(seq,'writer_response') as {returnedText:string;fullRaw:string}
  }
  completed(data:Json,tool:Omit<CompletedTool,'resultSeq'>,terminal:boolean) {
    this.save('tool_result',data,seq=>{
      this.point.tools.push({...tool,resultSeq:seq})
      this.point.writer=undefined
      this.point.phase=terminal ? 'delivery' : 'gm'
    })
  }
}

export const progressHash=(value:unknown)=>hash(JSON.stringify(value))
