import type { PlayerOrigin, PublicReply } from '@koma/protocol'
import {replySource} from '../../src/public-output'
import {sceneName, typedRoom, gameAction,type Job,type Point,type Review,type TurnTrigger} from './model'

export interface CallOrigin {
  kind: TurnTrigger['kind']
  playerOrigin?: PlayerOrigin
  path: string
}

export interface TraceRow {
  id: string
  name: string
  verb: string
  object: string
  stat: string
  state: 'run' | 'done'
}

export interface AgentTurn {
  id: number
  trigger: TurnTrigger
  status: 'done' | 'running' | 'failed'
  outputs: PublicReply[]
  title?:string
  readOnly?: boolean
  tools: TraceRow[]
  progress: string
  review?: Review
  processing?: Review['kind']
  time?:string
  location?:string
  failure?: { executionId: string; message: string }
  // ASK's timeline and transcript commands read the same plain-text answer.
  items: { kind: 'text'; text: string }[]
  attachments: never[]
}
export type ReadingEntry = { type: 'turn'; id: number; turn: AgentTurn } | { type: 'note'; id: number; text: string }

export const failureSample = {
  trigger: { kind: 'input', origin:typedRoom, text: '看看盘子边的光。' } as const,
  executionId: 'exec-b-04',
  message: '露缇的回应超时',
  stack: 'TimeoutError: 等待写手超时\n    at mockWriter (design fixture)',
}
const starQuery = (state: TraceRow['state']): TraceRow => ({
  id: 'stars', name: 'inspect_stars', verb: '查阅', object: '星图', state,
  stat: state === 'done' ? '光、水两颗星已点亮。' : '',
})
const writer = (state: TraceRow['state'], brief = ''): TraceRow => ({
  id: 'writer', name: 'run_writer', verb: '委派', object: '演出', state, stat: brief,
})
function sceneCheck(review?:Extract<Review,{kind:'scene'}>):TraceRow {
  return {id:'scene',name:'commit_scene_settlement',verb:'核对',object:'本场结算',
    state:review?'done':'run',stat:review?'批注已采纳：'+review.gmNote:''}
}
function seasonalTrace(stage:'season-read'|'season-submit'|'done',snapshot:string,memo?:string):TraceRow[] {
  const rows:TraceRow[]=[{id:'recall',name:'recall_snapshots',verb:'翻阅',object:'本场留影',
    state:stage==='season-read'?'run':'done',stat:stage==='season-read'?'':'查到露缇的原话：「'+snapshot+'」'}]
  if(stage!=='season-read')rows.push({id:'season',name:'advance_season',verb:'提交',object:'季度演化',
    state:stage==='done'?'done':'run',stat:memo?'备忘已采纳：'+memo:''})
  return rows
}
export function deliveredTurn(id: number, point: Point): AgentTurn {
  const review=point.review
  if(review){
    const scene=review.kind==='scene'
    return {id,trigger:point.trigger,status:'done',outputs:[],review,attachments:[],time:point.time,location:sceneName[point.scene],
      tools:scene?[sceneCheck(review)]:seasonalTrace('done',review.snapshot,review.nextSeasonMemo),
      progress:scene?'GM 已核对本场结算':'GM 已翻阅留影并提交季末记录',
      items:[{kind:'text',text:scene?review.journal+'\n留影 · '+review.snapshot:'下季备忘 · '+review.nextSeasonMemo}]}
  }
  return {
    id, title:point.label, trigger: point.trigger, status: 'done', outputs: point.outputs,
    tools: point.brief ? [starQuery('done'), writer('done', point.brief)] : [],
    progress: point.brief ? '已查阅星图 · 已委派演出' : '',
    items: point.outputs.map(reply => ({ kind: 'text', text: replySource(reply) })), attachments: [],
  }
}
export function failedTurn(id: number): AgentTurn {
  return { id, trigger: failureSample.trigger, status: 'failed', outputs: [], tools: [starQuery('done')],
    progress: '已查阅星图', failure: failureSample, items: [], attachments: [] }
}
export function activeTurn(id: number, job: Job, previous?:Review): AgentTurn {
  if(job==='season-read'||job==='season-submit'){
    return {id,trigger:{kind:'action',origin:gameAction,text:'结束本季'},status:'running',processing:'season',outputs:[],items:[],attachments:[],
      tools:seasonalTrace(job,previous?.snapshot??''),
      progress:job==='season-read'?'GM 正在翻阅本场留影':'GM 正在提交季度演化'}
  }
  const turns = {
    gm: { progress: '正在查阅星图', tools: [starQuery('run')] },
    writer: { progress: '已查阅星图 · 正在写餐厨回应', tools: [starQuery('done'), writer('run')] },
    settlement: { progress: 'GM 正在核对本场结算', tools:[sceneCheck()] },
  }
  return { id, trigger: job === 'settlement' ? {kind:'system', text:'读完餐厨末页'} : failureSample.trigger, status: 'running',
    processing:job==='settlement'?'scene':undefined, ...turns[job], outputs: [], items: [], attachments: [] }
}
