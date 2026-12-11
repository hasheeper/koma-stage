import { publicReply, type PlayerOrigin, type PublicReply } from '@koma/protocol'
import parsed from './lutie-fixtures.json'

const sceneChannel = {id:'scene', label:'房间对话'}
export const typedRoom = {method:'free_text', channel:sceneChannel} as const
export const gameAction = {method:'action'} as const
const chosenOption = {method:'option', channel:sceneChannel} as const
const whisperOrigin = {method:'free_text', channel:{id:'whisper', label:'观察窗低语'}} as const
const guidanceOrigin = {method:'free_text', channel:{id:'guidance', label:'场外指导'}} as const
const sceneReply = (json: (typeof parsed)[keyof typeof parsed]): PublicReply => publicReply.parse({scope:'scene', json})

export type Scene = 'dining' | 'observation' | 'title'
export type Job = 'gm' | 'writer' | 'settlement' | 'season-read' | 'season-submit'
export type Sample = 'complete' | 'replay' | 'failure' | 'formats'
export type Review = { kind:'scene'; journal:string; snapshot:string; gmNote:string }
  | { kind:'season'; nextSeasonMemo:string; snapshot:string }
export type TurnTrigger =
  | { kind: 'input'; text: string; origin: PlayerOrigin }
  | { kind: 'action'; text: string; detail?: string; origin: PlayerOrigin }
  | { kind: 'system'; text: string; origin?: undefined }
export const triggerLabels = {input: '玩家输入', action: '玩家行动', system: '系统记录'} as const
export const triggerIcons = {input: 'i-chat', action: 'i-select-cursor', system: 'i-file'} as const
export function triggerText(trigger: TurnTrigger): string {
  return trigger.kind === 'action' && trigger.detail ? trigger.text + ' · ' + trigger.detail : trigger.text
}
export interface Point {
  id: string
  label: string
  scene: Scene
  time: string
  trigger: TurnTrigger
  outputs: PublicReply[]
  readReply?: { trigger: TurnTrigger; output: PublicReply }
  brief?: string
  retryOf?: string
  review?: Review
}
export interface Branch {
  id: string
  name: string
  parent: string | null
  origin: string | null
  points: Point[]
  failed: boolean
  pendingSettlement: string | null
}
export interface Session {
  id: string
  title: string
  lastBranch: string
  updatedAt: number
  branches: Branch[]
}
export const sceneName: Record<Scene,string> = { dining: '餐厨', observation: '观察窗', title: '标题页' }
export const lastPoint = (branch: Branch) => branch.points[branch.points.length - 1]
export const recentBranch = (session: Session) => session.branches.find(b => b.id === session.lastBranch)!
export function clockTime() {
  return new Intl.DateTimeFormat('zh-CN', {hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date())
}

const whisper: Point = {
  id:'window',label:'观察窗低语',scene:'observation',time:'14:06',trigger:{kind:'input',origin:whisperOrigin,text:'观察窗的另一面，也亮着吗？'},
  outputs:[sceneReply(parsed.whisper)],
}
const opening: Point = {
  id:'opening',label:'餐厨开场',scene:'dining',time:'14:12',trigger:{kind:'action',origin:gameAction,text:'前往餐厨',detail:'携带法叶街的焦糖布丁'},
  brief:'从浅杯底的一圈亮纹起笔，让露缇先用手试一试。',
  outputs:[sceneReply(parsed.opening)],
}
const reflection: Point = {
  id:'reflection',label:'杯底的倒影',scene:'dining',time:'14:18',trigger:{kind:'input',origin:typedRoom,text:'把杯子再挪一点。'},brief:'接着上一幕的小门，写杯子轻移以后，光在哪儿停下。语气放轻。',
  outputs:[sceneReply(parsed.reflection)],
}
// The closing beat, snapshot, journal and proposals follow Lutie’s model-samples.ts.
const closeQuote='明天再来看它，好吗？'
const closing:Point={
  id:'dining-close',label:'餐厨告别',scene:'dining',time:'14:19',
  trigger:{kind:'action',origin:chosenOption,text:'道别，合上手记'},outputs:[sceneReply(parsed.closing)],
}
export function beginClosing(branch:Branch): void {
  if(branch.pendingSettlement || lastPoint(branch).review || lastPoint(branch).scene!=='dining') return
  if(lastPoint(branch).id!==closing.id)branch.points.push({...closing,time:clockTime()})
  branch.pendingSettlement=crypto.randomUUID()
}
function commitScene(branch:Branch,time:string) {
  if(!branch.pendingSettlement)return
  branch.points.push({
    id:branch.pendingSettlement,scene:'dining',label:'本场小结',time,
    trigger:{kind:'system',text:'读完餐厨末页'},outputs:[],
    review:{kind:'scene',journal:'她把杯子留在原处。',snapshot:closeQuote,gmNote:'她注意到了杯里的光。'},
  })
  branch.pendingSettlement=null
}
function commitSeason(branch:Branch,id:string,time:string) {
  const source=lastPoint(branch).review
  if(source?.kind!=='scene')return
  branch.points.push({
    id,scene:'observation',label:'季末总结',time,trigger:{kind:'action',origin:gameAction,text:'结束本季'},outputs:[],
    review:{kind:'season',nextSeasonMemo:'浅杯仍在餐桌上。',snapshot:source.snapshot},
  })
}
export function sampleSessions(sample:Sample='complete'): Session[] {
  const dining:Branch={id:'b',name:'杯底的倒影',parent:'a',origin:'opening',
    points:[whisper,opening,reflection],failed:sample==='failure',pendingSettlement:null}
  if (sample==='formats') {
    const same = reflection.trigger.text
    dining.points = [
      {...whisper, trigger:{kind:'input',origin:whisperOrigin,text:same}},
      opening, reflection,
      {...reflection, id:'option', trigger:{kind:'action', origin:chosenOption, text:same}, brief:undefined,
        readReply:{trigger:{kind:'input',origin:guidanceOrigin,text:'保留原文给我。'},output:{scope:'agent',text:'**下一幕**\n\n让露缇先开口。'}}},
      {...closing, id:'mixed', trigger:{kind:'input',origin:guidanceOrigin,text:'先给我提纲，再让她开口。'},
        outputs:[{scope:'agent',markdown:'**下一幕**\n\n让露缇先开口。'},sceneReply(parsed.closing)]},
    ]
  } else if(sample!=='failure'){
    dining.points.push(closing)
    dining.pendingSettlement='scene-b'
    if(sample==='complete'){commitScene(dining,'14:20');commitSeason(dining,'season-b','14:22')}
  }
  return [{id:'s1',title:'窗边的浅杯',lastBranch:'b',updatedAt:Date.parse('2026-12-10T'+lastPoint(dining).time+':00+08:00'),branches:[
    {id:'a',name:'主分支',parent:null,origin:null,points:[whisper,opening],failed:false,pendingSettlement:null},
    dining,
    {id:'c',name:'留在观察窗',parent:'a',origin:'window',points:[whisper],failed:false,pendingSettlement:null},
  ]},{id:'s2',title:'第一次观测',lastBranch:'first',updatedAt:Date.parse('2026-12-09T19:42:00+08:00'),branches:[
    {id:'first',name:'主分支',parent:null,origin:null,points:[whisper],failed:false,pendingSettlement:null},
  ]}]
}
export function forkAt(session: Session, branch: Branch, point: Point): Branch {
  const index=branch.points.findIndex(p=>p.id===point.id)
  if(index<0) throw Error('检查点不在本支谱系中')
  const fork:Branch={id:crypto.randomUUID(),name:'分支 '+(session.branches.length+1),parent:branch.id,origin:point.id,
    points:branch.points.slice(0,index+1),failed:false,pendingSettlement:null}
  session.branches.push(fork)
  return fork
}
export function createSession(number: number): Session {
  const time = clockTime()
  return {id:crypto.randomUUID(), title:'新观测 '+number, lastBranch:'main', updatedAt:Date.now(),
    branches:[{id:'main',name:'主分支',parent:null,origin:null,failed:false,pendingSettlement:null,
      points:[{id:'title',label:'初始检查点',scene:'title',time,trigger:{kind:'action',origin:gameAction,text:'新建观测'},outputs:[]}]}]}
}
export function enterObservation(branch: Branch) {
  if (lastPoint(branch).scene === 'title') branch.points.push({
    id:'enter-window', label:'进入观察窗', scene:'observation', time:clockTime(),
    trigger:{kind:'action',origin:gameAction,text:'开始观测'}, outputs:[],
  })
}
export function inheritedCount(branch: Branch) {
  return branch.origin ? branch.points.findIndex(p => p.id === branch.origin) + 1 : 0
}
export function finishJob(branch:Branch, job:Job, turnKey:string, trigger:TurnTrigger, retryOf?:string) {
  const time=clockTime()
  if(job==='settlement')commitScene(branch,time)
  else if(job==='season-submit')commitSeason(branch,turnKey,time)
  else if(job==='writer' || job==='gm'){
    branch.points.push({id:turnKey,time,trigger,retryOf,label:'盘边的光',scene:'dining',
      brief:'接着杯底的倒影，留意盘沿被照亮的地方。',
      outputs:[sceneReply(parsed.retry)]})
  }
}
