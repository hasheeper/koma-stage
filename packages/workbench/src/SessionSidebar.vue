<script setup lang="ts">
import {computed,ref} from 'vue'
import AppIcon from './AppIcon.vue'
import PopoverMenu from './shared/ui/PopoverMenu.vue'
import type {Work} from './LibraryHome.vue'

type Session={id:string;name:string;lastPlayed:number;branches:unknown[]}
const props=defineProps<{work:Work;sessions:Session[];selected:string}>()
const emit=defineEmits<{
  back:[];create:[];open:[id:string];play:[id:string];rename:[id:string];remove:[id:string]
}>()
const prefix='koma.sessions.'+props.work.appId+'.'
const key=prefix+(props.work.saveLine ?? props.work.release)
function loadOrder():string[] {
  try {
    const legacy=props.work.appId==='lutie' && props.work.saveLine==='0.5' ? '0.5.0' : props.work.release
    const current=localStorage.getItem(key)
    const data=JSON.parse(current ?? localStorage.getItem(prefix+legacy) ?? '[]')
    if (current===null && Array.isArray(data) && data.length) localStorage.setItem(key,JSON.stringify(data))
    return Array.isArray(data) ? data.filter(id=>typeof id==='string') : []
  } catch { return [] }
}
const order=ref(loadOrder())
const dragging=ref('')
const over=ref('')
const after=ref(false)
const date=new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const ordered=computed(()=>{
  const rank=new Map(order.value.map((id,i)=>[id,i]))
  return [...props.sessions].sort((a,b)=>(rank.get(a.id) ?? -1)-(rank.get(b.id) ?? -1))
})
function saveOrder(ids:string[]) {
  order.value=ids
  try {localStorage.setItem(key,JSON.stringify(ids))} catch { /* Current view only. */ }
}
function move(id:string,position:number) {
  const ids=ordered.value.map(s=>s.id).filter(item=>item!==id)
  ids.splice(position,0,id)
  saveOrder(ids)
}
function start(e:DragEvent,id:string) {
  if (!e.dataTransfer) return
  e.dataTransfer.setData('text/plain',id)
  e.dataTransfer.effectAllowed='move'
  dragging.value=id
}
function hover(e:DragEvent,id:string) {
  if (!dragging.value) return
  const box=(e.currentTarget as HTMLElement).getBoundingClientRect()
  after.value=e.clientY>box.top+box.height/2
  over.value=id
}
function stop() {
  dragging.value=''
  over.value=''
}
function drop() {
  if (over.value && dragging.value && dragging.value!==over.value) {
    const target=ordered.value.filter(s=>s.id!==dragging.value).findIndex(s=>s.id===over.value)
    if (target>=0) move(dragging.value,target+Number(after.value))
  }
  stop()
}
</script>
<template>
  <aside class="sidebar-primary" aria-label="会话侧栏">
    <button class="identity" @click="emit('back')">
      <img v-if="work.cover" :src="work.cover" alt=""/>
      <span><strong>{{work.title}}</strong><small>v{{work.release}}</small></span>
    </button>
    <div class="side-heading">观测会话
      <div>
        <button v-if="order.length" class="icon-action" aria-label="按最近游玩排序" data-tip="恢复时间排序" @click="saveOrder([])"><AppIcon name="i-history"/></button>
        <button class="icon-action" aria-label="新建会话" data-tip="新建会话" @click="emit('create')"><AppIcon name="i-plus"/></button>
      </div>
    </div>
    <div v-for="(s,index) in ordered" :key="s.id" class="record" :class="{active:s.id===selected,
      target:over===s.id && dragging!==s.id,after,dragging:dragging===s.id}"
      draggable="true" @dragstart="start($event,s.id)" @dragover.prevent="hover($event,s.id)" @drop.prevent="drop" @dragend="stop">
      <button class="session-record" :aria-current="s.id===selected" @click="emit('open',s.id)">
        <strong>{{s.name}}</strong><small>{{s.lastPlayed ? date.format(s.lastPlayed) : ''}} · {{s.branches.length}} 条分支</small>
      </button>
      <PopoverMenu :id="'manage-'+s.id" :label="s.name+' 管理'" side="left" compact>
        <template #trigger="{open,toggle}">
          <button class="icon-action more" :aria-label="'管理 '+s.name" :aria-expanded="open" aria-haspopup="menu" @click="toggle">
            <AppIcon name="i-more"/>
          </button>
        </template>
        <template #default="{close}">
          <button role="menuitem" class="menu-item" @click="close();emit('play',s.id)"><AppIcon name="i-play"/>继续观测</button>
          <button role="menuitem" class="menu-item" @click="close();emit('open',s.id)"><AppIcon name="i-branch"/>分支与快照</button>
          <hr/>
          <button role="menuitem" class="menu-item" @click="close();emit('rename',s.id)"><AppIcon name="i-annotate"/>重命名</button>
          <button role="menuitem" class="menu-item" :disabled="!index" @click="close();move(s.id,index-1)"><AppIcon class="up" name="i-chevron"/>上移</button>
          <button role="menuitem" class="menu-item" :disabled="index===ordered.length-1" @click="close();move(s.id,index+1)"><AppIcon class="down" name="i-chevron"/>下移</button>
          <hr/>
          <button role="menuitem" class="menu-item danger" @click="close();emit('remove',s.id)"><AppIcon name="i-trash"/>删除会话</button>
        </template>
      </PopoverMenu>
    </div>
  </aside>
</template>
<style scoped>
.record {position:relative;border-radius:6px;margin:3px 0}
.record:hover,.record:focus-within {background:var(--ui-bg-row-hover)}
.record.dragging {opacity:.5}
.record.target::after {content:"";position:absolute;left:5px;right:5px;top:-2px;height:2px;border-radius:1px;background:var(--stage-marker)}
.record.target.after::after {top:auto;bottom:-2px}
.record .session-record {padding-right:32px;cursor:grab}
.record .session-record:active {cursor:grabbing}
.record :deep(.popover-menu-host) {position:absolute;right:4px;top:4px}
.more {opacity:0}
.record:is(:hover,:focus-within,.active) .more,.more[aria-expanded=true] {opacity:1}
.danger {color:var(--err)}
.up {transform:rotate(-90deg)}
.down {transform:rotate(90deg)}
.side-heading>div {display:flex}
@media(hover:none) {.more {opacity:1}}
</style>
