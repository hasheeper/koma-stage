<script setup lang="ts">
import {onMounted,ref} from 'vue'
import type {LoreMatch} from './inspection'
import type {LoreEntry} from '@koma/protocol'
import {client} from './surface'
import AppIcon from './AppIcon.vue'
import {textMeasure} from './text-measure'
import type {LoreFolder} from './lore-tree'

const props=defineProps<{folder:LoreFolder; all:boolean; bookId:string; roles:Map<string,string[]>; revision?:string; match?:LoreMatch}>()
const openFolders=ref(new Map<string,boolean>())
const openNotes=ref(new Set(props.match ? [props.match.entryId] : []))
const highlights=ref<HTMLElement[]>([])
onMounted(()=>highlights.value[0]?.scrollIntoView({block:'center'}))
const notes=ref(new Map<string,{state:'loading'|'error'|'ready';text:string}>())
const labels={constant:'常驻',conditional:'条件触发',gm:'导演点亮'}
function triggerText(entry:LoreEntry) {
  const describesTrigger=(entry.activation==='gm' && entry.reason.includes('导演')) || (entry.activation==='constant' && entry.reason.includes('常驻'))
  return describesTrigger?entry.reason:labels[entry.activation]+' · '+entry.reason
}
function expanded(f:LoreFolder) {return openFolders.value.get(f.name) ?? (f.active>0)}
async function load(entry:LoreEntry) {
  if(entry.active || !entry.staticReadable || !props.revision) return
  notes.value.set(entry.id,{state:'loading',text:'正在读取设定…'})
  try {
    const response=await client.api.lore[':revision'][':bookId'][':entryId'].$get({param:{revision:props.revision,bookId:props.bookId,entryId:entry.id}})
    if(!response.ok) throw Error()
    const {content}=await response.json()
    notes.value.set(entry.id,{state:'ready',text:content})
  } catch {notes.value.set(entry.id,{state:'error',text:'这份作品版本的设定暂不可读。'})}
}
function toggle(entry:LoreEntry) {
  if(openNotes.value.delete(entry.id)) return
  openNotes.value.add(entry.id)
  if(!notes.value.has(entry.id)) void load(entry)
}
function role(entry:LoreEntry) {
  if(!entry.active) return '本轮未发送'
  return props.roles.get(JSON.stringify([props.bookId,entry.id]))?.join('、') ?? ''
}
</script>
<template>
  <ul class="lore-tree">
    <li v-for="child in folder.folders.values()" :key="'folder:'+child.name">
      <button class="folder-row" :aria-expanded="expanded(child)" @click="openFolders.set(child.name,!expanded(child))">
        <AppIcon name="i-chevron" class="chevron" :class="{on:expanded(child)}"/><span>{{ child.name }}</span><i v-if="all && child.active && openFolders.get(child.name)===false" class="folder-dot" aria-label="含本轮激活词条"/>
      </button>
      <StageLoreNodes v-if="expanded(child)" :folder="child" :all="all" :book-id="bookId" :roles="roles" :revision="revision" :match="match"/>
    </li>
    <li v-for="entry in folder.leaves" :key="'leaf:'+entry.id" :data-entry="entry.id" :class="{inactive:!entry.active}">
      <button class="leaf-row" :aria-expanded="openNotes.has(entry.id)" @click="toggle(entry)">
        <i class="state-dot" :class="{lit:entry.active}" role="img" :aria-label="entry.active?'本轮激活':'未触发'"/><span>{{ entry.title }}</span>
        <small v-if="entry.active && entry.activation==='gm'" class="gm-mark">GM</small>
      </button>
      <article v-if="openNotes.has(entry.id)" class="lore-note">
        <p class="note-rule"><span :aria-label="role(entry)">{{ entry.slot==='world_lore_before'?'角色设定前':'角色设定后' }}</span><span>{{ triggerText(entry) }}</span><span v-if="!entry.active">未发送</span><span>{{ textMeasure(entry.active?entry.content:'') }}</span></p>
        <p v-if="entry.active && match?.entryId===entry.id">{{ entry.content.slice(0,entry.content.indexOf(match.line)) }}<mark ref="highlights">{{ match.line }}</mark>{{ entry.content.slice(entry.content.indexOf(match.line)+match.line.length) }}</p>
        <p v-else-if="entry.active">{{ entry.content }}</p>
        <template v-else-if="notes.has(entry.id)">
          <p role="status">{{ notes.get(entry.id)?.text }}</p>
          <button v-if="notes.get(entry.id)?.state==='error'" class="retry" @click="load(entry)">重新读取</button>
        </template>
      </article>
    </li>
  </ul>
</template>
<style scoped>
.lore-note mark {background:#503e24;color:var(--stage-amber)}
.lore-tree {margin:2px 0 2px 12px;padding:0 0 0 9px;list-style:none;border-left:1px solid #2a2a2a}
.folder-row,.leaf-row {display:flex;width:100%;min-height:25px;align-items:center;gap:8px;padding:3px 6px;text-align:left;border-radius:4px;font:400 13px/18px var(--sans)}
.folder-row:hover,.leaf-row:hover,.leaf-row[aria-expanded=true] {background:#262626}
.folder-row {color:#a8a8a8;font-size:12px}.chevron {--ico:12px;flex:none;color:#858585;transition:transform .14s ease}.chevron.on {transform:rotate(90deg)}
.folder-dot,.state-dot {display:inline-block;flex:none;border-radius:50%}.folder-dot{width:4px;height:4px;background:#8a928c}
.state-dot {width:6px;height:6px;margin-inline:3px;border:1px solid #707070}.state-dot.lit {background:#afbcb2;border-color:#afbcb2}
.leaf-row {color:#d2d2d2}.leaf-row span{min-width:0;overflow-wrap:anywhere}.gm-mark {margin-left:auto;padding:0 4px;border-radius:3px;background:#282828;color:#aaa;font:400 10px/15px var(--mono)}
.inactive .leaf-row {color:#939393}
.lore-note {margin:2px 2px 6px 6px;padding:8px 11px;background:#191919;border:1px solid #303030;border-radius:6px;color:#cecece;font:400 13px/1.65 var(--sans)}
.lore-note p{margin:0;white-space:pre-line;overflow-wrap:anywhere}.lore-note .note-rule {white-space:nowrap;overflow-x:auto;scrollbar-width:thin;color:#9e9e9e;font:400 11.5px/1.55 var(--sans)}.note-rule span + span::before {content:"·";padding:0 4px;color:#696969}.note-rule span:last-child{white-space:nowrap}.note-rule + p{margin-top:5px}.retry{color:#ccc;font-size:12px;text-decoration:underline}
</style>
