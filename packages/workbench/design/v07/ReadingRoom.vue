<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,onMounted,ref} from 'vue'
import Mark from 'ask-src/ask/AskMark.vue'
import Icon from 'ask-src/shared/AppIcon.vue'
import AskSurface from './AskSurface.vue'
import reflection from './art/reflection.webp'
import DemoMenu from './DemoMenu.vue'
import dining from './art/dining.webp'
import observation from './art/observation.webp'
import cover from './art/cover.webp'
import {lastPoint,sceneName,type Branch,type Job,type Point,type Sample,type Session} from './model'
import {inspectorKey} from '@koma/protocol'

const p=defineProps<{session:Session;branch:Branch;job:Job|null;turnKey:string;retryOf?:string;covered:boolean}>()
const emit=defineEmits<{leave:[];select:[branch:Branch];fork:[point:Point,text?:string];retry:[];start:[job:Job];finish:[];stop:[];begin:[];settings:[];example:[kind:Sample]}>()
const shown=ref(true), confirm=ref(false)
const nativeAsk=ref<InstanceType<typeof AskSurface>>()
const sampleMenu=ref<InstanceType<typeof DemoMenu>>()
const screenQuery=matchMedia('(max-width:650px)'), narrow=ref(screenQuery.matches)
function resized(){narrow.value=screenQuery.matches}
const drawer=ref<HTMLElement>(),frame=ref<HTMLIFrameElement>(),ear=ref<HTMLButtonElement>(),back=ref<HTMLButtonElement>(),stay=ref<HTMLButtonElement>()
const source=computed(()=>lastPoint(p.branch).scene)
const busy=computed(()=>Boolean(p.job||p.branch.pendingSettlement))
let frameWindow:Window|null=null, initiatedFromFrame=false
const frameDoc=computed(()=>{
 const src={dining:p.branch.points.some(cp=>cp.id==='reflection')?reflection:dining,observation,title:cover}[source.value]
 return '<!doctype html><html lang="zh-CN"><head><meta name="color-scheme" content="dark"><style>*{box-sizing:border-box}html,body,img{margin:0;width:100%;height:100%;display:block;background:#101010}img{object-fit:contain}</style></head><body><img src="'+src+'" alt="'+sceneName[source.value]+'取景"></body></html>'
})
async function toggle(fromFrame=false){
 if(confirm.value||document.querySelector('dialog[open]'))return
 if(!shown.value)initiatedFromFrame=fromFrame
 shown.value=!shown.value;await nextTick()
 if(shown.value)drawer.value?.focus({preventScroll:true});else if(initiatedFromFrame)frame.value?.focus();else ear.value?.focus()
}
async function askLeave(){if(!busy.value){emit('leave');return}confirm.value=true;await nextTick();stay.value?.focus()}
async function cancelLeave(){confirm.value=false;await nextTick();back.value?.focus()}
function keys(e:KeyboardEvent,fromFrame=false){
 if(p.covered||e.defaultPrevented||document.querySelector('dialog[open]'))return
 if(e.key==='Escape'&&(sampleMenu.value?.escape()||nativeAsk.value?.escape())){e.preventDefault();return}
 if(fromFrame && (e.target as HTMLElement|null)?.closest?.('input,textarea,select,[contenteditable=true]'))return
 if(inspectorKey(e,/mac/i.test(navigator.platform))){e.preventDefault();void toggle(fromFrame)}
 else if(e.key==='Escape'&&shown.value){e.preventDefault();if(confirm.value)void cancelLeave();else void toggle()}
}
const onHostKey=(e:KeyboardEvent)=>keys(e)
const onFrameKey=(e:KeyboardEvent)=>keys(e,true)
function bindSurface(){frameWindow?.removeEventListener('keydown',onFrameKey);frameWindow=frame.value?.contentWindow??null;frameWindow?.addEventListener('keydown',onFrameKey)}
onMounted(()=>{window.addEventListener('keydown',onHostKey);screenQuery.addEventListener('change',resized)})
onBeforeUnmount(()=>{window.removeEventListener('keydown',onHostKey);screenQuery.removeEventListener('change',resized);frameWindow?.removeEventListener('keydown',onFrameKey)})
</script>
<template><main class="runtime ui-theme">
 <iframe ref="frame" title="Lutie 游戏取景" :inert="narrow&&shown" :srcdoc="frameDoc" @load="bindSurface"></iframe>
 <div v-if="source==='title'" class="design-controls">
 <button v-if="source==='title'" class="state-trigger" @click="emit('begin')">开始观测 →</button></div>
 <button v-if="!shown" ref="ear" class="preview-ear active-mark" :aria-label="'展开工作台 · '+branch.name" @click="toggle()"><Mark :thinking="!!job"/><span>{{ branch.name }}</span></button>
 <aside v-show="shown" class="reader" ref="drawer" tabindex="-1" aria-label="Agent 抽屉">
  <AskSurface ref="nativeAsk" :session="session" :branch="branch" :job="job" :turn-key="turnKey" :retry-of="retryOf" :shown="shown" :blocked="confirm" :covered="covered" @settings="emit('settings')" @select="emit('select',$event)" @fork="(cp,text)=>emit('fork',cp,text)" @stop="emit('stop')" @hide="toggle()" @retry="emit('retry')"><template #navigation>
   <button ref="back" class="ibtn" aria-label="← 返回启动器" title="返回启动器" @click="askLeave"><Icon name="i-back"/></button>
  </template>
  <template #sample><DemoMenu ref="sampleMenu" header :scene="source" :job="job" :review="lastPoint(branch).review" :pending="!!branch.pendingSettlement" @example="emit('example',$event)" @start="emit('start',$event)" @finish="emit('finish')" @begin="emit('begin')"/></template>
  <template #return>
  <div v-if="confirm" class="return-confirm" role="group" aria-label="确认返回启动器"><p aria-live="polite">{{ busy?'当前执行尚未落盘，确认中止并返回启动器？':'本次执行已落盘。返回启动器？' }}</p><div><button ref="stay" class="action" @click="cancelLeave">留在游戏</button><button class="action primary" @click="emit('leave')">{{ busy?'中止并返回':'返回启动器' }}</button></div></div>
  </template></AskSurface>
 </aside>
</main></template>
