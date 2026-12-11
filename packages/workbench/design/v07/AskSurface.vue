<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,onMounted,provide,ref,shallowRef,watch} from 'vue'
import AgentStream from './AgentStream.vue'
import { activeTurn, deliveredTurn, failedTurn, failureSample, type ReadingEntry, type CallOrigin } from './agent-turn'
import AskMore from 'ask-src/ask/AskMore.vue'
import AskMark from 'ask-src/ask/AskMark.vue'
import AskConversations from 'ask-src/ask/AskConversations.vue'
import AskModelPicker from 'ask-src/ask/AskModelPicker.vue'
import StageCallAudit from './StageCallAudit.vue'
import Icons from 'ask-src/shared/IconSymbols.vue'
import Icon from 'ask-src/shared/AppIcon.vue'
import {bindRole,getSnapshot,modelName,subscribe} from './reference/provider-fixture'
import {askKey} from 'ask-src/app/ask.ts'
import {annotationsKey} from 'ask-src/app/annotations.ts'
import {uiKey,createUi} from 'ask-src/app/ui.ts'
import {createCallLog, type CallInfo, type CallLogView} from 'ask-src/ask/debug.ts'
import originals from 'ask:globals'
import chrome from 'ask:chrome'
import {inheritedCount,lastPoint,triggerText,type TurnTrigger,type Branch,type Job,type Point,type Session} from './model'

const p=defineProps<{session:Session;branch:Branch;job:Job|null;turnKey:string;retryOf?:string;shown:boolean;blocked:boolean;covered:boolean}>()
const emit=defineEmits<{select:[branch:Branch];fork:[point:Point,text?:string];stop:[];retry:[];hide:[];settings:[]}>()
const bindingSnapshot=shallowRef(getSnapshot())
const stopBindings=subscribe(()=>{bindingSnapshot.value=getSnapshot()})
onBeforeUnmount(stopBindings)
const choices=computed(()=>bindingSnapshot.value.catalog.modelTargets.filter(t=>t.status==='active').map(target=>{
 const group=bindingSnapshot.value.catalog.providerGroups.find(g=>g.providerIds.includes(target.providerId??''))
 return {id:target.id,label:(group?.name??'')+' / '+target.remoteModelId}
}))
const model=computed(()=>choices.value.find(c=>c.id===bindingSnapshot.value.bindings.writer)?.label??'—')
const debug=ref(false),favorites=ref(new Set<string>()),ui=createUi(),layers:(()=>boolean)[]=[]
const ids=new Map<string,number>();let sequence=0
function id(key:string){if(!ids.has(key))ids.set(key,++sequence);return ids.get(key)!}
const failed='failed:'+p.branch.id
const auditTurn=ref<number>()
let auditTrigger:HTMLElement|null=null
function inspectTurn(turn?:number){
 auditTrigger=document.activeElement instanceof HTMLElement ? document.activeElement : null
 auditTurn.value=turn;debug.value=true
}
async function closeAudit(){
 debug.value=false;await nextTick()
 if(auditTrigger?.isConnected)auditTrigger.focus({preventScroll:true})
 auditTrigger=null
}
const runningTurn=computed(()=>p.job ? activeTurn(id(p.retryOf ?? p.turnKey),p.job,lastPoint(p.branch).review) : null)
const live=computed(()=>p.retryOf ? null : runningTurn.value)
const entries=computed<ReadingEntry[]>(()=>{
 const result:ReadingEntry[]=[], inherited=inheritedCount(p.branch)
 const recovery=p.branch.points.find(point=>point.retryOf===failed)
 const hasFailure=p.branch.failed&&p.branch.points.some(point=>point.id==='reflection')
 for(const [index,point] of p.branch.points.entries()){
  if(index===inherited&&inherited){
   const parent=p.session.branches.find(branch=>branch.id===p.branch.parent)
   result.push({type:'note',id:id('origin'),text:'从'+(parent?.name??'来源未知')+' · '+p.branch.points[index-1].label+'分出'})
  }
  if(hasFailure&&recovery&&point.id===recovery.id)continue
  const turn=deliveredTurn(id(point.id),point)
  result.push({type:'turn',id:turn.id,turn})
  if (point.readReply) {
   const {trigger,output}=point.readReply
   const row=deliveredTurn(id(point.id+'/answer'),{...point,trigger,outputs:[output],brief:undefined})
   result.push({type:'turn',id:row.id,turn:{...row,readOnly:true}})
  }
  if(hasFailure&&point.id==='reflection'){
   const retryId=id(failed)
   const attempt=recovery ? deliveredTurn(retryId,recovery)
     : p.retryOf===failed&&runningTurn.value ? runningTurn.value : failedTurn(retryId)
   result.push({type:'turn',id:retryId,turn:attempt})
  }
 }
 return result
})
const debugView=shallowRef<CallLogView>({calls:[],dropped:0})
const log=createCallLog(view=>{debugView.value=view}), recorded=new Set<string>()
function record(key:string,trigger:TurnTrigger,role:'GM'|'Writer',input:unknown,error?:string,visibleTurn=key){
 if(recorded.has(key+role))return
 recorded.add(key+role)
 const question=triggerText(trigger)
 const turn=id(visibleTurn)
 const step=(debugView.value.calls.findLast(call=>call.turn===turn)?.step ?? 0)+1
 const info={
  origin:{kind:trigger.kind,playerOrigin:trigger.origin,path:'messages[0]'}, conversation:p.branch.id, turn, step, question,
  connection:'本地内存样例', model:role+' · Mock', protocol:'openai-chat', promptVersion:'design-v07',
 } satisfies CallInfo & {origin:CallOrigin}
 const index=log.start(info,JSON.stringify({messages:[{role:'user',content:question},{role:'system',content:JSON.stringify(input)}]}))
 if(error)log.fail(index,false,error);else log.finish(index,{usage:null,cache:{read:null,write:null},stop:null})
}
watch(()=>p.branch.points.slice(),points=>{
 for(const cp of points){
  const visibleTurn=p.branch.failed&&cp.retryOf===failed ? failed : cp.id
  if(cp.review){
   const r=cp.review
   const input=r.kind==='scene'?{tool:'commit_scene_settlement',input:{gmNote:r.gmNote},snapshot:r.snapshot,journal:r.journal}:
     {tool:'advance_season',input:{nextSeasonMemo:r.nextSeasonMemo},read:{tool:'recall_snapshots',quote:r.snapshot}}
   record(cp.id,cp.trigger,'GM',input,undefined,visibleTurn)
   continue
  }
  if(cp.readReply) record(cp.id+'/answer',cp.readReply.trigger,'GM',cp.readReply.output)
  if(!cp.outputs.length)continue
  if(cp.brief&&!cp.retryOf)record(cp.id,cp.trigger,'GM',['光','水'])
  record(cp.id,cp.trigger,'Writer',{brief:cp.brief,output:cp.outputs.filter(item=>item.scope==='scene')},undefined,visibleTurn)
  if(p.branch.failed&&cp.id==='reflection'){
   record(failed,failureSample.trigger,'GM',{executionId:failureSample.executionId,tool:'inspect_stars',result:['光','水']})
   record(failed,failureSample.trigger,'Writer',{executionId:failureSample.executionId},failureSample.stack)
  }
 }
},{immediate:true})
const neutral=()=>ref(false)
const selected=(n:number)=>p.branch.points.find(cp=>id(cp.id)===n || (p.branch.failed&&cp.retryOf===failed&&id(failed)===n))
function saveMemo(_kind:string,content:{text:string;title:string}){const url=URL.createObjectURL(new Blob([content.text],{type:'text/plain'}));const a=document.createElement('a');a.href=url;a.download=content.title+'.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
function layer(fn:()=>boolean){layers.push(fn);return ()=>{const i=layers.indexOf(fn);if(i>=0)layers.splice(i,1)}}
function escape(){if(debug.value)return false;return layers.at(-1)?.()??false}
defineExpose({escape})
const ask={entries,live,debug:debugView,debugCall:log.get,debugPrevious:log.previous,exportDebug:log.export,clearDebug:log.clear,
 ready:ref('ok'),visible:computed(()=>p.shown),adult:neutral(),anchor:ref(null),current:ref(null),codecActive:neutral(),libraryRevision:ref(0),running:computed(()=>!!p.job),
 settings:computed(()=>({words:[],images:false,model:model.value,connectionId:'fixture'})),picks:computed(()=>choices.value.map(c=>c.label)),useModel:(_connection:string,m:string)=>{const picked=choices.value.find(c=>c.label===m);if(picked)bindRole('writer',picked.id)},estimate:ref(null),
 conversationId:computed(()=>p.branch.id),conversations:computed(()=>p.session.branches.map(b=>({id:b.id,title:b.name,favorite:favorites.value.has(b.id)}))),
 heading:computed(()=>({title:p.session.title+' / '+p.branch.name,fork:!!p.branch.parent,favorite:favorites.value.has(p.branch.id)})),
 canManage:computed(()=>!p.job&&!p.blocked),preparing:neutral(),favoriteBusy:neutral(),naming:ref(null),memory:ref(null),compacting:neutral(),compaction:ref({reason:'内存样例无需压缩'}),externalWaiting:ref([]),
 undoId:ref(null),redoId:ref(null),writingDraft:neutral(),conversationUsage:ref({input:0,output:0,cacheRead:0}),layer,
 selectConversation:(key:string)=>{const b=p.session.branches.find(b=>b.id===key);if(b&&b.id!==p.branch.id)emit('select',b)},
 newConversation:()=>{emit('fork',lastPoint(p.branch));return true},renameConversation:(_id:string,name:string)=>{if(name.trim())p.branch.name=name.trim()},
 toggleFavorite:()=>{if(favorites.value.has(p.branch.id))favorites.value.delete(p.branch.id);else favorites.value.add(p.branch.id)},
 deleteConversation:(key:string)=>{const items=p.session.branches;if(items.some(b=>b.parent===key)||items.length===1)return false;const i=items.findIndex(b=>b.id===key);if(i<0)return false;if(key===p.branch.id)emit('select',items.find(b=>b.id!==key)!);items.splice(i,1);return true},
 forkTurn:(n:number)=>{const cp=selected(n);if(cp)emit('fork',cp);return !!cp},editTurn:(n:number,text:string)=>{const cp=selected(n);if(cp?.trigger.kind!=='input')return false;emit('fork',cp,text);return true},
 retry:()=>emit('retry'),proposeFile:saveMemo,pictureInfo:()=>null,
 openSettings:()=>emit('settings'),generateName:()=>{p.branch.name=lastPoint(p.branch).label}}
provide(askKey,ask);provide(uiKey,ui);provide(annotationsKey,{})
let css:HTMLStyleElement
onMounted(()=>{css=document.createElement('style');css.textContent=originals+'\n'+chrome;document.head.prepend(css)})
watch(()=>p.covered,covered=>{if(css)css.disabled=covered})
onBeforeUnmount(()=>css?.remove())
</script>
<template>
 <Icons/>
 <div class="source-ask">
  <header class="ask-head"><div class="active-mark"><AskMark :thinking="!!job"/></div><div class="ask-heading"><AskConversations/></div><div class="ask-fill"></div><div class="ask-head-actions"><slot name="navigation"></slot><AskMore @debug="inspectTurn()"/><button class="ibtn" aria-label="收起工作台" :disabled="blocked" @click="emit('hide')"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg></button></div></header>
  <slot name="return"></slot>
  <AgentStream :entries="entries" :live="live" :active="shown&&!blocked&&!covered" :can-manage="ask.canManage.value"
    @audit="inspectTurn" @retry="emit('retry')" @fork="ask.forkTurn" @save="text=>saveMemo('memo',{title:ask.heading.value.title,text})" @copy-error="ui.toast('复制失败')"/>
  <footer class="host-models"><span :title="'GM · '+modelName('gm',bindingSnapshot)">GM · {{ modelName('gm',bindingSnapshot) }}</span><i>/</i><AskModelPicker/><span class="ask-fill"></span><button v-if="job" class="btn btn-sm btn-quiet" @click="emit('stop')"><Icon name="i-stop"/>停止</button><small v-else>{{ branch.pendingSettlement?'待场结算':'空闲' }}</small><slot name="sample"></slot></footer>
  <StageCallAudit v-if="debug" :turn="auditTurn" :conversation="branch.id" :entries="entries" :running="!!job" :view="debugView" :log="log" @close="closeAudit"/>
 </div>
</template>
