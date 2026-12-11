<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import type { SceneZone } from './zones'
import AppIcon from './AppIcon.vue'
import StagePresetTree from './StagePresetTree.vue'
import {presetHeader} from './preset-tree'
import type {Vocabulary} from './stream'
import StageLoreBooks from './StageLoreBooks.vue'
import StagePromptRow from './StagePromptRow.vue'
import { writerMessages } from './writer-evidence'
import { deckRows, type DeckPart } from './stage-deck'

const props = defineProps<{zone:SceneZone; presets:Vocabulary['presets']; initialRound?:number; notes?:boolean}>()
const emit=defineEmits<{debug:[turnId:string,callId:string]}>()
const rounds = computed(()=>props.zone.turns.flatMap(turn=>{
  const pages=turn.pages.filter(p=>p.entries || p.deck || writerMessages(turn,p,'writer').length)
  return turn.zone && pages.length ? [{number:turn.zone.zoneTurn,turn,pages}] : []
}))
const picked=ref(props.initialRound)
const round=computed(()=>rounds.value.find(r=>r.number===picked.value) ?? rounds.value.at(-1))
const pageIndex=ref(0)
const page=computed(()=>round.value?.pages[pageIndex.value])
const header=computed(()=>round.value && page.value && presetHeader(round.value.turn,page.value,props.presets))
const part=ref<DeckPart>(props.notes?'injections':'order')
const tabs=[{id:'order',label:'预设序列'},{id:'lore',label:'世界书'},{id:'injections',label:'GM 场记'}] as const
const rows=computed(()=>round.value && page.value ? deckRows(round.value.turn,page.value,props.zone.turns) : undefined)
const entries=computed(()=>rows.value?.[part.value] ?? [])
const openIds=ref(new Set<string>())
const groupId=useId()
const tabbar=ref<HTMLElement>()

watch([()=>round.value?.number, pageIndex, part],()=>{
  openIds.value=new Set()
}, {flush:'sync'})
watch(()=>page.value?.toolCallId,(_,old)=>{
  if (old===undefined && props.notes && part.value==='injections') {
    const first=entries.value.find(e=>e.dot==='new')
    if (first) openIds.value.add(first.id)
  }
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
    case 'ArrowLeft': next=(index+tabs.length-1)%tabs.length;break
    case 'ArrowRight': next=(index+1)%tabs.length;break
    case 'Home': next=0;break
    case 'End': next=tabs.length-1;break
    default:return
  }
  event.preventDefault()
  part.value=tabs[next].id
  await nextTick()
  tabbar.value?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus()
}
</script>

<template>
  <aside class="deck inspector-page" aria-label="本场装配台">
    <template v-if="round">
      <div class="deck-toolbar">
        <nav ref="tabbar" class="segments" role="tablist" aria-label="装配内容">
          <button v-for="(tab,i) in tabs" :key="tab.id" :id="groupId+'-'+tab.id" role="tab"
            :aria-selected="part===tab.id" :aria-controls="groupId+'-panel'" :tabindex="part===tab.id?0:-1"
            @click="part=tab.id" @keydown="tabKey($event,i)">{{ tab.label }}</button>
        </nav>
        <div class="round-picker" aria-label="装配轮次">
          <button :disabled="round===rounds[0]" aria-label="上一轮装配" @click="move(-1)"><AppIcon class="prev" name="i-chevron"/></button>
          <span>第 {{ round.number }} 轮</span>
          <button :disabled="round===rounds.at(-1)" aria-label="下一轮装配" @click="move(1)"><AppIcon name="i-chevron"/></button>
        </div>
      </div>
      <div class="deck-list" :key="(page?.toolCallId ?? round.number)+'/'+pageIndex+'/'+part" role="tabpanel" :id="groupId+'-panel'" :aria-labelledby="groupId+'-'+part">
        <nav v-if="round.pages.length>1" aria-label="本轮演出"><button v-for="(_,i) in round.pages" :key="i" :aria-pressed="pageIndex===i" @click="pageIndex=i">演出 {{ i+1 }}</button></nav>
        <StagePresetTree v-if="part==='order' && round && page && header" :rows="entries" :header="header" :open-ids="openIds" @expand="expand" @debug="emit('debug',round.turn.id,page.toolCallId)"/>
        <StageLoreBooks v-else-if="part==='lore' && page?.loreBooks" :books="page.loreBooks" :entries="page.entries ?? []" :revision="page.loreRevision"/>
        <template v-else>
          <p v-if="part==='lore'" class="deck-caption">此轮未记录书目归属</p>
          <ul v-if="entries.length" class="deck-rows">
            <StagePromptRow v-for="row in entries" :key="row.id" :row="row" :open-ids="openIds" @expand="expand"/>
          </ul>
        </template>
        <p v-if="!entries.length && !(part==='lore' && page?.loreBooks)" class="deck-caption">{{ part==='injections' ? '本轮未注入场记' : part==='order' ? '本轮未留存 Writer 请求，无法核对预设序列' : '本轮没有此类条目' }}</p>
      </div>
    </template>
    <p v-else class="page-scroll">等待首轮演出提交</p>
  </aside>
</template>

<style scoped>
.deck-toolbar {display:flex;justify-content:space-between;align-items:center;gap:6px;padding:12px 14px 10px}
.segments {display:flex;align-items:center;min-width:0;overflow-x:auto;scrollbar-width:none;gap:2px;padding:3px;border-radius:7px;background:#151515}
.segments button {flex:none;min-height:26px;padding:0 8px;color:#a0a0a0;border-radius:5px;white-space:nowrap;font:400 12px/18px var(--sans)}
.segments button[aria-selected=true] {background:#303030;color:#ededed;box-shadow:0 1px 3px #0003}
.segments button:focus-visible {outline-offset:-2px}
.round-picker {display:flex;flex:none;align-items:center;gap:2px;color:#aaa;font:400 12px/18px var(--sans);font-variant-numeric:tabular-nums}
.round-picker button {display:grid;place-items:center;width:22px;height:28px;border-radius:5px}
.round-picker button:hover:enabled {background:#2b2b2b}.round-picker button:disabled {opacity:.28}
.round-picker .ico {--ico:14px}.round-picker .prev {transform:rotate(180deg)}
.deck-list {min-height:0;flex:1;overflow:auto;overscroll-behavior:contain;padding:0 14px 16px;scrollbar-width:thin;scrollbar-color:#454545 transparent}
.deck-rows {margin:0;padding:0;list-style:none}
.deck-caption {margin:3px 2px 10px;font:400 12px/20px var(--sans);color:#999}
.deck-list nav {display:flex;gap:8px;margin:0 0 6px;color:var(--fg-3)}
.deck-list nav [aria-pressed=true] {color:var(--fg)}
@media(max-width:380px) {.deck-toolbar {padding-inline:10px}.segments button{padding-inline:6px}.round-picker {gap:0}.round-picker button{width:18px}}
</style>
