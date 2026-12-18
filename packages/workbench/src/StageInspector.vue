<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { surface } from './surface'
import {useContext} from './gm-context'
import { makeTurns } from './stream'
import StageModelSettings from './StageModelSettings.vue'
import StageHeader from './StageHeader.vue'
import StageStream from './StageStream.vue'
import StageCompaction from './StageCompaction.vue'
import StageDebugDialog from './StageDebugDialog.vue'
import StageStatusBar from './StageStatusBar.vue'
import StageDeck from './StageDeck.vue'
import StageTurnDetails from './StageTurnDetails.vue'
import AppIcon from './AppIcon.vue'
import { groupZones } from './zones'
const props = defineProps<{
  desk: ReturnType<typeof surface>
  active: boolean
  hiddenEar: boolean
}>()
const emit = defineEmits<{ close: []; launcher: []; ear: []; modelsClosed:[] }>()
const { config, current, rows, records, cancel, action, replay, working } = props.desk
const editing = ref(false)
const settings = props.desk.models
let opener: 'header' | 'picker' = 'header'
function openSettings(source: typeof opener) {
  opener = source
  editing.value = true
}
async function back() {
  editing.value = false
  emit('modelsClosed')
  await nextTick()
  const label = opener === 'header' ? '工作台选项' : '模型快速切换'
  document
    .querySelector<HTMLButtonElement>('.panel button[aria-label="' + label + '"]')
    ?.focus({ preventScroll: true })
}
watch(
  () => props.active,
  (on) => {
    if (!on) editing.value = false
  },
)
const turns = computed(() =>
  current.value && config.value
    ? makeTurns(rows.value, records.value, current.value, config.value.vocabulary)
    : [],
)
const grouped = computed(()=>groupZones(turns.value,current.value?.activeZone))
const selectedZone = ref<string>()
const inZone = computed(()=>selectedZone.value ? grouped.value.zones.get(selectedZone.value) : undefined)
type Sheet = {kind:'deck'; round?:number; notes:boolean} | {kind:'detail'; turn:string; face:'raw'|'context'}
const sheet = ref<Sheet>()
const sheetBack = ref<HTMLButtonElement>()
const deck = ref<InstanceType<typeof StageDeck>>()
const sheetTurn = computed(()=>{
  const view=sheet.value
  return view?.kind==='detail' ? turns.value.find(t=>t.id===view.turn) : undefined
})
const pageTitle = computed(()=>sheet.value?.kind==='deck' ? (inZone.value ? '本场装配台' : '变量与记忆') : sheetTurn.value?.zone ? '第 '+sheetTurn.value.zone.zoneTurn+' 轮详情' : sheetTurn.value?.label)
let returnTo:HTMLElement | undefined
async function openSheet(next:Sheet) {
  returnTo=document.activeElement instanceof HTMLElement ? document.activeElement : undefined
  sheet.value=next
  await nextTick()
  sheetBack.value?.focus({preventScroll:true})
}
async function closeSheet() {
  if (deck.value?.back()) return
  sheet.value=undefined
  await nextTick()
  if (returnTo?.isConnected) returnTo.focus({preventScroll:true})
  returnTo=undefined
}

const backButton = ref<HTMLButtonElement>()
watch([()=>props.active, ()=>current.value?.mountEpoch, ()=>current.value?.activeZone?.zoneId], ([on,,id])=>{
  selectedZone.value = on ? id : undefined
  sheet.value = undefined
}, {immediate:true})
const stream = ref<InstanceType<typeof StageStream>>()
async function enterZone(id:string, turnId?:string) {
  selectedZone.value=id
  await nextTick()
  backButton.value?.focus({preventScroll:true})
  if (turnId) await stream.value?.jump(turnId)
}
async function mainStream() {
  const id=selectedZone.value
  selectedZone.value=undefined
  sheet.value=undefined
  await nextTick()
  if (id) document.querySelector<HTMLButtonElement>('[data-zone-card="'+CSS.escape(id)+'"]')?.focus({preventScroll:true})
}
function returnOneLevel() {
  if (selected.value || editing.value || document.querySelector(':popover-open')) return false
  if (sheet.value) {void closeSheet(); return true}
  if (inZone.value) {void mainStream(); return true}
  return false
}
function configureModels() {
  if (!settings.current.value) return false
  openSettings('header')
  return true
}
defineExpose({returnOneLevel,configureModels})
const activeTurn = computed(() =>
  turns.value.findLast(
    (t) => t.status === 'running' && t.events.at(-1)?.mountEpoch === current.value?.mountEpoch,
  ),
)
const {info,control,manage,sending,error:contextError,scope,reload}=useContext(props.desk,()=>props.active,()=>!!activeTurn.value)
const streamTurns = computed(() => inZone.value?.turns ?? grouped.value.main)
const showingProgress = computed(() => {
  const turn = activeTurn.value
  if (!turn || editing.value || sheet.value || stream.value?.away) return false
  if (streamTurns.value.includes(turn)) return true
  return !inZone.value && Array.from(grouped.value.zones.values()).some(zone => zone.settlement === turn)
})
const allAnchors = ref(false),
  inspecting = ref(''),
  stopping = ref('')
const auditCall=ref<string>()
function audit(id:string,call?:string) {auditCall.value=call;inspecting.value=id}
const selected = computed(() => turns.value.find((t) => t.id === inspecting.value))
watch(
  () => current.value?.mountEpoch,
  () => {
    inspecting.value = ''
    stopping.value = ''
  },
)
async function stop(id: string) {
  stopping.value = id
  try {
    await cancel(id)
  } finally {
    stopping.value = ''
  }
}
const fork = (id: string) => action('fork', { sourceCheckpointId: id })
</script>
<template>
  <template v-if="config && current">
    <StageModelSettings v-if="editing && settings.current.value" :center="settings" @back="back" />
    <div v-show="!editing" class="inspector-body">
    <StageHeader
      @launcher="emit('launcher')"
      v-show="!sheet"
      :manage-models="!!settings.current.value"
      @settings="openSettings('header')"
      :current="current"
      :title="config.vocabulary.title || config.appId"
      :busy="!!activeTurn"
      :audit="!!turns.length"
      :compact="inZone && !info?.open ? undefined : control" :sending="sending" @compact="manage"
      :has-deck="!!inZone"
      @deck="openSheet({kind:'deck',notes:false})"
      :hidden-ear="hiddenEar"
      :all-anchors="allAnchors"
      @close="emit('close')"
      @switch="(id) => action('switch', { branchId: id })"
      @reset="action('resetRun')"
      @fork="fork"
      @ear="emit('ear')"
      @anchors="allAnchors = !allAnchors"
      @debug="audit(turns.at(-1)?.id ?? '')"
    >
      <template v-if="inZone" #location><button ref="backButton" class="icon-action" @click="mainStream" aria-label="返回主区" data-tip="返回主区"><AppIcon name="i-back"/></button><strong class="zone-title">{{ inZone.ref.title }}</strong></template>
    </StageHeader>
    <template v-if="sheet && !editing">
      <header class="sheet-head"><button ref="sheetBack" class="icon-action" :aria-label="'返回'+(inZone?.ref.title ?? '主区')" :data-tip="'返回'+(inZone?.ref.title ?? '主区')" @click="closeSheet"><AppIcon name="i-back"/></button><strong>{{ pageTitle }}</strong><button class="icon-action" aria-label="收起工作台" data-tip="收起工作台" @click="emit('close')"><AppIcon name="i-close"/></button></header>
      <StageDeck v-if="sheet.kind==='deck'" ref="deck" :zone="inZone" :zones="grouped.zones" :current="current"
        :presets="config.vocabulary.presets" :initial-round="sheet.round" :notes="sheet.notes" @debug="audit"/>
      <StageTurnDetails v-else-if="sheet.kind==='detail' && sheetTurn" :key="sheetTurn.id" :turn="sheetTurn" :initial="sheet.face"/>
    </template>
    <StageStream ref="stream"
      v-show="!editing && !sheet"
      :active="active && !editing && !sheet"
      :key="current.mountEpoch + '/' + (selectedZone ?? '')"
      :branch="current.branchId"
      :turns="streamTurns"
      :scope="scope" :checkpoints="current.checkpoints" :archives="info?.archives"
      :running-id="activeTurn?.id"
      :in-zone="!!inZone"
      :zones="grouped.zones"
      :active-zone-id="current.activeZone?.zoneId"
      :busy="!!activeTurn || !!working"
      :can-configure="!!settings.current.value"
      @retry="id=>replay(id,'retry')"
      @reroll="id=>replay(id,'reroll')"
      @models="openSettings('header')"
      @enter="enterZone"
      @deck="round=>openSheet({kind:'deck',round,notes:true})"
      @detail="(turn,face)=>openSheet({kind:'detail',turn,face})"
      :vocabulary="config.vocabulary"
      :all-anchors="allAnchors"
      @fork="fork"
      @debug="audit"
    >
      <template #compaction>
        <StageCompaction :info="info" :error="contextError" :control="control" :sending="sending"
          @manage="manage" @reload="reload"/>
      </template>
    </StageStream>
    </div>
    <StageStatusBar
      :info="info" :visible="active" :compacting="!inZone && !!info?.job" :sending="sending" @stop-compact="manage"
      v-if="!editing || activeTurn"
      :models="config.modelLabels"
      :center="editing ? undefined : settings"
      @manage="openSettings('picker')"
      :active="active ? activeTurn : undefined"
      :show-stage="!showingProgress"
      :pending="stopping === activeTurn?.id"
      @stop="stop"
    />
    <StageDebugDialog
      v-if="active && selected"
      :key="selected.id"
      :turn="selected" :call-id="auditCall"
      @close="inspecting = ''"
    />
  </template>
</template>
<style scoped>
.inspector-body {display:flex;flex-direction:column;min-height:0;flex:1}
.zone-title,.sheet-head strong {overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:500 14px/20px var(--sans);color:var(--fg)}
.sheet-head {display:flex;flex:none;align-items:center;gap:9px;height:48px;padding:0 12px 0 20px;border-bottom:1px solid var(--line);background:var(--topbar)}
.sheet-head .icon-action:last-child {margin-left:auto}
</style>
