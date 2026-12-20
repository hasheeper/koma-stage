<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import type { Snapshot } from '@koma/protocol'
import type { InspectorTab, LoreMatch } from './inspection'
import StageStateMemory from './StageStateMemory.vue'
import type { SceneZone } from './zones'
import AppIcon from './AppIcon.vue'
import StagePresetTree from './StagePresetTree.vue'
import {presetHeader} from './preset-tree'
import type {Vocabulary} from './stream'
import StageLoreBooks from './StageLoreBooks.vue'
import StagePromptRow from './StagePromptRow.vue'
import {useDetail} from './reader'
import { deckRows, type DeckPart } from './stage-deck'

const props = defineProps<{current:Snapshot; zones:Map<string,SceneZone>; zone?:SceneZone; presets:Vocabulary['presets']; initialRound?:number; notes?:boolean}>()
const emit=defineEmits<{debug:[turnId:string,callId:string]}>()
const rounds = computed(()=>(props.zone?.turns ?? []).flatMap(turn=>{
  const pages=turn.pages
  return turn.zone && pages.length ? [{number:turn.zone.zoneTurn,turn,pages}] : []
}))
const picked=ref(props.initialRound)
const round=computed(()=>rounds.value.find(r=>r.number===picked.value) ?? rounds.value.at(-1))
const detail=useDetail()
watch(()=>round.value?.turn.id,id=>{if (id) void detail(id)},{immediate:true})
const pageIndex=ref(0)
const page=computed(()=>round.value?.pages[pageIndex.value])
const header=computed(()=>round.value && page.value && presetHeader(round.value.turn,page.value,props.presets))
const part=ref<DeckPart|InspectorTab>(props.notes?'injections':round.value?'order':'variables')
const stateTabs=[{id:'variables',label:'变量'},{id:'memory',label:'记忆'}] as const
const tabs=computed(()=>round.value
  ? [{id:'order',label:'预设序列'},{id:'lore',label:'世界书'},...stateTabs,{id:'injections',label:'GM 场记'}] as const
  : stateTabs)
const inspecting=computed(()=>part.value==='variables' || part.value==='memory')
const rows=computed(()=>round.value && page.value && props.zone ? deckRows(round.value.turn,page.value,props.zone.turns) : undefined)
const entries=computed(()=>part.value==='variables' || part.value==='memory' ? [] : rows.value?.[part.value] ?? [])
const inspection=ref<InstanceType<typeof StageStateMemory>>()
const match=ref<LoreMatch>()
const branch=computed(()=>props.current.branches.find(b=>b.id===props.current.branchId)?.name)
const contextKey=computed(()=>[props.current.mountEpoch,props.current.checkpointId,round.value?.turn.id,page.value?.toolCallId,pageIndex.value].join('/'))
const openIds=ref(new Set<string>())
const groupId=useId()
const tabbar=ref<HTMLElement>()

watch(contextKey,()=>{match.value=undefined})
function selectTab(tab:DeckPart|InspectorTab) {
  if (part.value===tab) return
  inspection.value?.selectTab(tab)
  match.value=undefined
  part.value=tab
}
function showLore(value:LoreMatch) {
  match.value=value
  part.value='lore'
}
function back() {
  if (match.value) {
    match.value=undefined
    part.value='memory'
    return true
  }
  return inspection.value?.back() ?? false
}
defineExpose({back})

watch([()=>round.value?.number, pageIndex, part],()=>{
  openIds.value=new Set()
}, {flush:'sync'})
// A light page already has the call ID. Its notes arrive with the requested detail.
watch(()=>entries.value.find(e=>e.dot==='new')?.id,id=>{
  if (id && props.notes && part.value==='injections' && round.value?.number===props.initialRound)
    openIds.value.add(id)
}, {immediate:true})
function move(delta:number) {
  if (!round.value) return
  const next=rounds.value[rounds.value.indexOf(round.value)+delta]
  if (next) {pageIndex.value=0;picked.value=next.number}
}
function expand(id:string,on:boolean) {
  if (on) openIds.value.add(id)
  else openIds.value.delete(id)
}
async function tabKey(event:KeyboardEvent, index:number) {
  let next=index
  switch (event.key) {
    case 'ArrowLeft': next=(index+tabs.value.length-1)%tabs.value.length;break
    case 'ArrowRight': next=(index+1)%tabs.value.length;break
    case 'Home': next=0;break
    case 'End': next=tabs.value.length-1;break
    default:return
  }
  event.preventDefault()
  selectTab(tabs.value[next].id)
  await nextTick()
  tabbar.value?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus()
}
</script>

<template>
  <aside class="deck inspector-page" :aria-label="zone?'本场装配台':'变量与记忆'">
      <div class="deck-toolbar">
        <nav ref="tabbar" class="segments stage-segments" role="tablist" aria-label="装配内容">
          <button v-for="(tab,i) in tabs" :key="tab.id" :id="groupId+'-'+tab.id" role="tab"
            :aria-selected="part===tab.id" :aria-controls="groupId+'-panel'" :tabindex="part===tab.id?0:-1"
            @click="selectTab(tab.id)" @keydown="tabKey($event,i)">{{ tab.label }}</button>
        </nav>
        <div class="context">
          <AppIcon name="i-branch"/><span>{{ [branch,zone?.ref.title].filter(Boolean).join(' · ') }}</span>
          <div v-if="round" class="round-picker" aria-label="装配轮次">
            <button :disabled="round===rounds[0]" aria-label="上一轮装配" @click="move(-1)"><AppIcon class="prev" name="i-chevron"/></button>
            <span>第 {{ round.number }} 轮</span>
            <button :disabled="round===rounds.at(-1)" aria-label="下一轮装配" @click="move(1)"><AppIcon name="i-chevron"/></button>
          </div>
        </div>
        <nav v-if="round && round.pages.length>1" class="performances" aria-label="本轮演出"><button v-for="(_,i) in round.pages" :key="i" :aria-pressed="pageIndex===i" @click="pageIndex=i">演出 {{ i+1 }}</button></nav>
      </div>
      <StageStateMemory v-if="inspecting || match" v-show="inspecting" ref="inspection" :key="contextKey"
        role="tabpanel" :id="inspecting ? groupId+'-panel' : undefined" :aria-labelledby="groupId+'-'+part"
        :current="current" :zones="zones" :turn="round?.turn" :page="page" :part="part" @tab="part=$event" @lore="showLore"/>
      <div v-if="!inspecting && round" class="deck-list" :key="contextKey+'/'+part" role="tabpanel" :id="groupId+'-panel'" :aria-labelledby="groupId+'-'+part">
        <StagePresetTree v-if="part==='order' && round && page && header" :rows="entries" :header="header" :open-ids="openIds" @expand="expand" @debug="emit('debug',round.turn.id,page.toolCallId)"/>
        <StageLoreBooks v-else-if="part==='lore' && page?.loreBooks" :books="page.loreBooks" :entries="page.entries ?? []" :revision="page.loreRevision" :match="match"/>
        <template v-else>
          <p v-if="part==='lore'" class="deck-caption">此轮未记录书目归属</p>
          <ul v-if="entries.length" class="deck-rows">
            <StagePromptRow v-for="row in entries" :key="row.id" :row="row" :open-ids="openIds" @expand="expand"/>
          </ul>
        </template>
        <p v-if="!entries.length && !(part==='lore' && page?.loreBooks)" class="deck-caption">{{ part==='injections' ? '本轮未注入场记' : part==='order' ? '本轮未留存 Writer 请求，无法核对预设序列' : '本轮没有此类条目' }}</p>
      </div>
  </aside>
</template>

<style scoped>
.deck-toolbar {padding:12px 14px 6px}
.context {display:flex;align-items:center;gap:7px;min-height:34px;padding:4px 1px 0;font-size:12px;color:var(--fg-3)}
.context>span {min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.context>.ico {--ico:14px}
.segments {display:flex;align-items:center;min-width:0;overflow-x:auto;scrollbar-width:none;gap:2px;padding:3px;border-radius:7px}
.segments button {flex:1 0 auto;min-height:28px;padding:0 8px;border-radius:5px;white-space:nowrap;font:400 12px/18px var(--sans)}
.segments button[aria-selected=true] {box-shadow:0 1px 3px #0003}
.segments button:focus-visible {outline-offset:-2px}
.round-picker {display:flex;flex:none;align-items:center;margin-left:auto;gap:5px;color:#aaa;font:400 12px/18px var(--sans);font-variant-numeric:tabular-nums}
.round-picker button {display:grid;place-items:center;width:22px;height:28px;border-radius:5px}
.round-picker button:hover:enabled {background:#2b2b2b}.round-picker button:disabled {opacity:.28}
.round-picker .ico {--ico:14px}.round-picker .prev {transform:rotate(180deg)}
.deck-list {min-height:0;flex:1;overflow:auto;overscroll-behavior:contain;padding:0 14px 16px;scrollbar-width:thin;scrollbar-color:#454545 transparent}
.deck-rows {margin:0;padding:0;list-style:none}
.deck-caption {margin:3px 2px 10px;font:400 12px/20px var(--sans);color:#999}
.performances {display:flex;gap:10px;overflow:auto;margin-bottom:5px;color:var(--fg-3)}
.performances button {flex:none}
.performances [aria-pressed=true] {color:var(--stage-amber)}
@media(max-width:380px) {.deck-toolbar {padding-inline:10px}.segments button{padding-inline:4px}}
@media(pointer:coarse) {.segments button,.round-picker button {min-height:38px}}
</style>
