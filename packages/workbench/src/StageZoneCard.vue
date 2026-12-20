<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import {useDetail} from './reader'
import {actorName} from './stream'
import AppIcon from './AppIcon.vue'
import StageRecapBody from './StageRecapBody.vue'
import type { SceneZone } from './zones'

const props = defineProps<{ zone:SceneZone; active:boolean; speakers:Record<string,string> }>()
defineEmits<{ enter:[turnId?:string] }>()
const report = computed(() => props.zone.settlement?.floor?.presentation)
const recap = computed(() => report.value?.recapView ?? report.value?.recap)
const episodeCount = computed(() => recap.value?.episodes.length ?? props.zone.episodes.length)
const archived = computed(() => !props.active && (!!recap.value || (!props.zone.closing && episodeCount.value > 0)))
const title = computed(() => {
  const scene = props.zone.ref.title
  const total = archived.value ? recap.value?.title : undefined
  if (!total || total === scene || total === '场后复盘') return scene
  return total.startsWith(scene+' · ') ? total : `${scene} · ${total}`
})
const raw = ref(false)
const detail=useDetail()
async function toggleSource() {
  const id=props.zone.settlement?.id
  if (raw.value || (id && await detail(id))) raw.value=!raw.value
}
const last=computed(()=>props.zone.turns.findLast(t=>t.floor)?.floor?.reading)
const bodyId = useId()
const rawLabel = computed(() => raw.value ? '返回复盘阅读态' : '查看原始交付结构')
const page = computed(() => props.zone.turns.findLast(turn => turn.floor && turn.pages.length)?.pages.at(-1))
const preview = computed(() => {
  const blocks = page.value?.blocks
  const line = last.value?.preview ?? blocks?.findLast(b => actorName(b,props.speakers)) ?? blocks?.at(-1)
  if (!line) return
  return {text:line.text, by:actorName(line,props.speakers)}
})
const counts = computed(() => {
  const counts=last.value?.counts
  if (counts) return ['预设','世界书','场记'].map((label,i)=>({label,value:counts[i]}))
  const entries=page.value?.entries
  if(entries) return [
    {label:'预设',value:entries.filter(e=>e.kind==='text'||e.kind==='tail'||e.marker==='output_protocol').length},
    {label:'世界书',value:page.value?.loreBooks?.reduce((n,book)=>n+book.entries.filter(e=>e.active).length,0) ?? entries.filter(e=>e.marker==='world_lore_before'||e.marker==='world_lore_after').reduce((n,e)=>n+(e.items?.length ?? 0),0)},
    {label:'场记',value:entries.filter(e=>e.marker==='gm_notes').reduce((n,e)=>n+(e.items?.length ?? 0),0)},
  ]
  const deck = page.value?.deck
  return deck && [
    {label:'预设', value:deck.layers.filter(layer => layer.enabled && layer.template).length},
    {label:'世界书', value:deck.lore.length},
    {label:'场记', value:deck.injections.length},
  ]
})
</script>
<template>
  <article class="zone-card" :aria-label="title" :data-archived="archived || undefined">
    <header class="zone-head">
      <span class="scene-icon"><AppIcon name="i-clapper"/></span>
      <div class="card-copy">
        <h3>{{ title }}</h3>
        <span v-if="archived">共 {{ zone.ref.zoneTurn }} 轮{{ episodeCount ? ` · ${episodeCount} 幕` : '' }}</span>
        <span v-else>{{ active ? '正在演出' : '已归档' }} · {{ zone.ref.zoneTurn }} 轮</span>
      </div>
      <div class="zone-actions">
        <button v-if="archived && (report?.hasRecapSource || report?.recapSource)" type="button" class="icon-action raw-toggle" :aria-label="rawLabel"
          :data-tip="rawLabel" :aria-controls="bodyId" :aria-pressed="raw" @click="toggleSource"><AppIcon name="i-code"/></button>
        <button class="enter" :class="{'stage-continue':active}" :data-zone-card="zone.ref.zoneId" :aria-label="(active?'回到现场':'查看回放')+' · '+zone.ref.title" @click="$emit('enter')">
          {{ active ? '回到现场' : '查看回放' }}<AppIcon name="i-chevron"/>
        </button>
      </div>
    </header>
    <template v-if="archived">
      <StageRecapBody :id="bodyId" class="archive-body" :class="{'archive-detail':raw || episodeCount===1}"
        :recap="recap" :source="report?.recapSource" :applied="report?.appliedChanges" :anchors="zone.episodes"
        :raw="raw" :show-overview="!episodeCount" :rule-error="report?.recapRuleError" @jump="id=>$emit('enter',id)"/>
      <div v-if="raw && $slots.audit" class="archive-audit"><slot name="audit"/></div>
    </template>
    <template v-else>
      <p v-if="preview" class="preview"><span v-if="preview.by">{{ preview.by }}</span>{{ preview.text }}</p>
      <dl v-if="counts" class="counts" aria-label="最近一轮装配">
        <div v-for="item in counts" :key="item.label"><dt>{{ item.label }}</dt><dd>{{ item.value }}</dd></div>
      </dl>
      <slot name="status"/>
    </template>
  </article>
</template>
<style scoped>
.zone-card {overflow:hidden;border:1px solid var(--line-2);border-radius:10px;background:var(--raised);color:var(--fg-2)}
.zone-head {display:flex;align-items:center;gap:11px;padding:12px 13px;background:var(--selected)}
.scene-icon {display:grid;place-items:center;flex:none;width:34px;height:34px;border-radius:8px;background:#191919;color:#b7b7b7}
.zone-card[data-archived] .scene-icon {width:36px;height:36px}
.scene-icon .ico {--ico:15px}
.card-copy {display:grid;min-width:0;gap:1px}.card-copy h3 {margin:0;overflow-wrap:anywhere;font:500 14px/20px var(--sans);color:#e7e7e7}
.card-copy span,.enter {font:400 12px/18px var(--sans)}
.card-copy span {color:#9d9d9d}
.zone-actions {display:flex;align-items:center;gap:4px;flex:none;margin-left:auto}
.enter {flex:none;display:inline-flex;align-items:center;gap:3px;padding:4px 8px 4px 10px;border:1px solid #434343;border-radius:9px;background:#282828;color:#d3d3d3;white-space:nowrap}
.enter:hover,.enter:focus-visible {background:var(--hover);border-color:#585858}
.enter .ico {--ico:14px}
.raw-toggle[aria-pressed=true] {background:var(--hover);color:var(--stage-amber)}
.raw-toggle[data-tip]::after {top:calc(100% + 4px);bottom:auto}
.archive-body {padding:5px 13px 6px;border-top:1px solid #343434}
.archive-detail {padding-block:10px}
.archive-audit {padding:0 13px 6px}
.preview {border-top:1px solid #343434;padding:12px 14px 11px;font:400 13px/22px var(--sans);overflow-wrap:anywhere}
.preview span {color:#999;margin-right:9px}
.counts {display:flex;flex-wrap:wrap;gap:15px;padding:6px 14px;margin:0;background:#222;border-top:1px solid #2d2d2d;color:#969696;font:400 11.5px/18px var(--sans)}
.counts div {display:flex;gap:5px;align-items:baseline}.counts dd {margin:0;color:#b0b0b0;font-variant-numeric:tabular-nums}

</style>
