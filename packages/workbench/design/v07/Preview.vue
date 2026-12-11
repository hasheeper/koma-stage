<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,onMounted,ref,watchEffect} from 'vue'
import RpSurface from './RpSurface.vue'
import tokens from '../../src/style.css?inline'
import design from './design.css?inline'
import rpTheme from 'rp:theme'
import type {StageCatalog} from './reference/rp-data'
import Specimens from './Specimens.vue'
import {failureSample} from './agent-turn'
import ReadingRoom from './ReadingRoom.vue'
import {beginClosing,createSession,enterObservation,finishJob,forkAt,lastPoint,recentBranch,sampleSessions,type Branch,type Job,type Point,type Sample,type Session} from './model'
const params=new URLSearchParams(location.search)
const query=params.get('view'), sample=params.get('sample')
const sessions: import('vue').Ref<Session[]> = ref([])
sessions.value = sampleSessions(sample==='formats'||sample==='failure'||sample==='replay'?sample:'complete')
const view=ref<'sessions'|'branches'|'runtime'>(query==='branches'||query==='runtime'?query:'sessions')
const sessionId=ref(sessions.value[0].id),branchId=ref(sessions.value[0].lastBranch)
const session=computed(()=>sessions.value.find(item=>item.id===sessionId.value)!)
const branch=computed(()=>session.value.branches.find(item=>item.id===branchId.value)!)
const job=ref<Job|null>(null),returnFocus=ref(false),roomSettings=ref(false)
const turnKey=ref(''), retryOf=ref<string>()
function closeRoomSettings(){
 roomSettings.value=false
 nextTick(()=>document.querySelector<HTMLButtonElement>('.ask-model')?.focus({preventScroll:true}))
}
let timer:number|undefined, generation=0
function invalidate(){generation++;window.clearTimeout(timer);job.value=null;retryOf.value=undefined;turnKey.value=''}
function touch(s:Session){s.updatedAt=Date.now();const i=sessions.value.indexOf(s);if(i>0)sessions.value.unshift(...sessions.value.splice(i,1))}
function complete(){
 const running=job.value
 if(!running)return
 finishJob(branch.value,running==='season-read'?'season-submit':running,turnKey.value,failureSample.trigger,retryOf.value)
 invalidate();touch(session.value)
}
function run(kind:Job){
 window.clearTimeout(timer)
 const live=++generation
 if(!turnKey.value) turnKey.value=kind==='settlement'&&branch.value.pendingSettlement ? branch.value.pendingSettlement : crypto.randomUUID()
 job.value=kind
 timer=window.setTimeout(()=>{
   if(generation!==live)return
   if(kind==='gm'){run('writer');return}
   if(kind==='season-read'){run('season-submit');return}
   complete()
 },{gm:4500,writer:16000,settlement:3800,'season-read':2900,'season-submit':2500}[kind])
}
function retryTurn(){
 if(job.value||branch.value.pendingSettlement)return
 retryOf.value='failed:'+branch.value.id
 run('writer')
}
function start(kind:Job){
 if(job.value)return
 if(branch.value.pendingSettlement){if(kind==='settlement')run(kind);return}
 const last=lastPoint(branch.value)
 if(kind==='season-read'){if(last.review?.kind==='scene')run(kind);return}
 if(last.review||last.scene!=='dining'||kind==='season-submit')return
 if(kind==='settlement')beginClosing(branch.value)
 run(kind)
}
function open(s:Session,b:Branch){
 invalidate()
 sessionId.value=s.id;branchId.value=b.id;s.lastBranch=b.id;touch(s);view.value='runtime'
 if(b.pendingSettlement)run('settlement')
}
function selectSession(id:string){
 sessionId.value=id;branchId.value=session.value.lastBranch;view.value='branches'
}
function read(b:Branch,cp:Point){open(session.value,cp.id===lastPoint(b).id?b:forkAt(session.value,b,cp))}
function forkTurn(cp:Point,text?:string){const b=forkAt(session.value,branch.value,cp);if(cp.trigger.kind==='input'&&text?.trim())b.points.push({...cp,id:crypto.randomUUID(),trigger:{...cp.trigger,text}});open(session.value,b)}
function leave(){invalidate();view.value='sessions';returnFocus.value=true}
function newSession(){const s=createSession(sessions.value.length+1);sessions.value.unshift(s);open(s,recentBranch(s))}
function openExample(which:Sample){
 if(job.value)return
 const s=sampleSessions(which)[0]
 s.id=crypto.randomUUID()
 s.title=which==='formats'?'公开回复与玩家来源':which==='failure'?'餐厨 · 超时样例':'餐厨 · 收尾回放'
 sessions.value.unshift(s);open(s,recentBranch(s))
}
const catalog=computed<StageCatalog>(()=>({
 sessions:sessions.value,session:session.value,branch:branch.value,map:view.value==='branches',selectSession,selectBranch:(id)=>{branchId.value=id},
 resume:(s)=>open(s,recentBranch(s)),read,fork:(b,cp)=>forkAt(session.value,b,cp),
 list:()=>{view.value='sessions'},create:newSession,
 duplicate:(id)=>{const original=sessions.value.find(s=>s.id===id)!;const copy:Session=JSON.parse(JSON.stringify(original));copy.id=crypto.randomUUID();copy.title+=' · 副本';sessions.value.push(copy);return copy},
 archive:(id)=>{const ix=sessions.value.findIndex(s=>s.id===id);if(ix>=0)sessions.value.splice(ix,1);if(!sessions.value.length)sessions.value.push(createSession(1));if(sessionId.value===id){sessionId.value=sessions.value[0].id;branchId.value=session.value.lastBranch}}
}))
watchEffect(cleanup=>{
 if((view.value!=='runtime'||roomSettings.value)&&query!=='specimens')return
 const css=document.createElement('style');css.textContent=tokens+'\n'+rpTheme+'\n'+design;document.head.append(css);cleanup(()=>css.remove())
})
onMounted(()=>{if(view.value==='runtime'&&branch.value.pendingSettlement)run('settlement')})
onBeforeUnmount(invalidate)
</script>
<template>
 <Specimens v-if="query==='specimens'"/>
 <ReadingRoom v-else-if="view==='runtime'" v-show="!roomSettings" :covered="roomSettings" @settings="roomSettings=true" :key="session.id+':'+branch.id" :session="session" :branch="branch" :job="job" :turn-key="turnKey" :retry-of="retryOf" @example="openExample" @retry="retryTurn" @leave="leave" @select="open(session,$event)" @fork="forkTurn" @start="start" @finish="complete" @stop="invalidate" @begin="enterObservation(branch)"/>
 <RpSurface v-else :catalog="catalog" :initial="view==='branches'?'map':returnFocus?'sessions':query==='models'?'providers':query==='bindings'?'bindings':query==='sessions'?'sessions':'home'" :restore="returnFocus"/>
 <RpSurface v-if="roomSettings" :catalog="catalog" initial="providers" :restore="false" :return-to-room="closeRoomSettings"/>
</template>
