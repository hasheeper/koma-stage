import {createContext,useContext} from 'react'
import type {Branch,Point,Session} from '../model'
import {replySource} from '../../../src/public-output'
import {inheritedCount,lastPoint,recentBranch,triggerText} from '../model'
import cover from '../art/cover.webp'
export interface StageCatalog {
 sessions:Session[];session:Session;branch:Branch;map:boolean
 selectSession:(id:string)=>void;selectBranch:(id:string)=>void;resume:(s:Session)=>void
 read:(b:Branch,p:Point)=>void;fork:(b:Branch,p:Point)=>Branch;list:()=>void;create:()=>void
 duplicate:(id:string)=>Session;archive:(id:string)=>void
}
type Route={kind:string;applicationId?:string;sessionId?:string;branchId?:string;floorId?:string}
export type Pane='home'|'sessions'|'map'
export interface ViewState{
 stage:StageCatalog;pane:Pane;go:(pane:Pane)=>void;point:Point;pick:(p:Point)=>void;history:(p:Point)=>void
 role:boolean;timeline:boolean;setRole:(fn:(v:boolean)=>boolean)=>void;setTimeline:(fn:(v:boolean)=>boolean)=>void
 roleWidth:number;timelineWidth:number;setRoleWidth:(fn:(v:number)=>number)=>void;setTimelineWidth:(fn:(v:number)=>number)=>void
 drag:string|null;setDrag:(target:string|null)=>void
}
export const catalogKey=createContext<ViewState|null>(null)
export function useCatalog(){const value=useContext(catalogKey);if(!value)throw Error('Missing design catalog');return value}
export function useFrontendRoute():Route{
 const v=useCatalog()
 if(v.pane==='map')return {kind:'thread-branches',branchId:v.stage.branch.id}
 return v.pane==='home'?{kind:'home'}:{kind:'application-records',applicationId:'lutie'}
}
export function useCanonicalNavigate(){
 const v=useCatalog(),s=v.stage
 return (r:Route)=>{
  if(r.kind==='thread-floor'){const p=s.branch.points.find(cp=>cp.id===r.floorId);if(p)v.history(p);return}
  if(r.kind==='thread-chat'){s.read(s.branch,lastPoint(s.branch));return}
  if(r.kind==='thread-branches'){if(r.branchId)s.selectBranch(r.branchId);v.go('map');return}
  if(r.sessionId){s.selectSession(r.sessionId);v.go('map');return}
  v.go(r.kind==='home'||r.kind==='application-workspace'?'home':'sessions')
 }
}
export function useSessionThreadNavigate(){const v=useCatalog();return async(id:string,destination:string)=>{
 const s=v.stage.sessions.find(s=>s.id===id);if(!s)return
 if(destination==='chat'&&v.pane==='home')v.stage.resume(s);else{v.stage.selectSession(id);v.go('map')}
}}
export function useApplicationCatalog(){return {applications:[{id:'lutie',name:'光与水的孩子 · Lutie',status:'active',currentReleaseId:'0.4.0',draftRevision:4,summary:'Cycle 01 · 观察窗与餐厨',iconMediaId:'lutie',tags:[]}]}}
export const getApplicationMediaUrl=()=>cover
export const useApplicationSelection=()=>({applicationId:'lutie'})
export function useConversationCatalog(){const v=useCatalog();return {
 sessions:v.stage.sessions.map(s=>({id:s.id,title:s.title,applicationId:'lutie',applicationName:'Lutie',branchCount:s.branches.length,floorCount:recentBranch(s).points.length,updatedAt:s.updatedAt,applicationReleaseVersion:'0.4.0'})),
 activeSession:{id:v.stage.session.id,title:v.stage.session.title,applicationId:'lutie',modelSlotBindings:{writer:{modelTargetId:'Writer · Mock'}}},
 branches:v.stage.session.branches.map(b=>{
  let depth=0,parent=b.parent
  while(parent){depth++;parent=v.stage.session.branches.find(x=>x.id===parent)?.parent??null}
  const origin=b.points.findIndex(p=>p.id===b.origin)
  return {id:b.id,name:b.name,createdAt:v.stage.session.branches.indexOf(b),sourceBranchId:b.parent,sourceFloorNo:origin<0?null:origin,depth,ownFloorCount:b.points.length-inheritedCount(b),visibleFloorCount:b.points.length,headFloorId:lastPoint(b).id,latestFloorNo:b.points.length-1,currentContextRevision:b.points.length,forkAnchor:{checkpointContentHash:lastPoint(b).id,position:lastPoint(b).label}}
 })}}
export function useConversationSelection(){const v=useCatalog();return {activeSessionId:v.stage.session.id,activeBranchId:v.stage.branch.id,selectedFloorId:v.point.id,activeThread:null}}
export function useConversationTimeline(){const v=useCatalog();return {timeline:{floors:v.stage.branch.points.map((p,i)=>({id:p.id,floorNo:i,lifecycle:'committed',checkpoint:{availability:'persisted',snapshot:{terminal:true,restorable:true}},presentations:[{kind:'conversation-v1',activeMessages:[{role:'user',content:triggerText(p.trigger)},{role:'assistant',content:p.outputs.map(replySource).join('\n\n')}]}]}))}}}
export function useConversationActions(){const v=useCatalog(),s=v.stage;return {
 selectBranch:async(id:string)=>({threadId:s.session.id,branchId:id}),
 createBranch:async(id:string)=>{const p=s.branch.points.find(c=>c.id===id);if(p){const b=s.fork(s.branch,p);return {threadId:s.session.id,branchId:b.id}}},
 createSession:async()=>{s.create()},copySession:async(id:string)=>s.duplicate(id).id,
 archiveSession:async(id:string)=>{s.archive(id);return {wasActive:id===s.session.id,applicationId:'lutie',sessionId:id}}
}}
export const useConversationOperation=()=>({streaming:false,busy:false})
export function selectVisibleThreadFloors<T>(floors:T[]){return floors}
export function selectRecentConversationFloors<T>(floors:T[]){return floors.map((item,index)=>({item,index}))}
export const useConversationViewPreferences=()=>[{recentFloorCount:32}]
export function projectFloorMessageUnits(){return {mode:'invalid'}}
export function useConversationScroll(){return {activeFloorId:null}}
export const useOutletContext=()=>({applicationInspectorResizing:false})
export function useWorkspaceLayout(){const v=useCatalog();return {roleVisible:v.role,timelineVisible:v.timeline,setRoleVisible:v.setRole,setTimelineVisible:v.setTimeline,roleWidth:v.roleWidth,timelineWidth:v.timelineWidth,setRoleWidth:v.setRoleWidth,setTimelineWidth:v.setTimelineWidth,resizeTarget:v.drag,setResizeTarget:v.setDrag}}
