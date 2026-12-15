<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { identity, type Snapshot, type WriterPage } from '@koma/protocol'
import { memoryBudget } from '@koma/protocol/state-vfs'
import type { Episode, RunInspection, StateInspection } from '@koma/server/api'
import { client } from './surface'
import type { Turn } from './stream'
import type { SceneZone } from './zones'
import type { DeckPart } from './stage-deck'
import { memoryEvidence, useInspection, type InspectorTab, type LoreMatch, type MemoryView } from './inspection'
import { containsPath, stateTree, variableLinks, type VariableLink, type VariableView } from './state-tree'
import AppIcon from './AppIcon.vue'
import StageEpisode from './StageEpisode.vue'
import StageVariables from './StageVariables.vue'

const props = defineProps<{
  current:Snapshot; zones:Map<string,SceneZone>; turn?:Turn; page?:WriterPage; part:InspectorTab | DeckPart
}>()
const emit = defineEmits<{tab:[part:InspectorTab]; lore:[match:LoreMatch]}>()
const anchor = props.turn?.floor?.checkpointId ?? props.current.checkpointId
const scope = identity.parse(props.current)
const evidence = computed(() => memoryEvidence(props.turn,props.page))
const variables = ref<VariableView>({checkpointId:anchor,mode:'all',path:''})
const memory = ref<MemoryView>({archive:!evidence.value.recall})
const list = ref<HTMLElement>()
const limit = ref(30)
const {data:run,failed:runFailed,retry:retryRun} = useInspection<RunInspection>(
  () => anchor,
  (checkpointId,signal) => client.api.inspection.run.$post({json:{...scope,checkpointId}},{init:{signal}}),
)
const episodes = computed(() => new Map(run.value?.episodes.map(e => [e.episodeId,e])))
const recalled = computed(() => (evidence.value.recall?.episodes ?? []).flatMap(item => {
  const episode = episodes.value.get(item.episodeId)
  return episode ? [episode] : []
}))
const items = computed(() => memory.value.archive ? run.value?.episodes ?? [] : recalled.value)
const selected = computed(() => memory.value.id ? episodes.value.get(memory.value.id) : undefined)
const usage = computed(() => evidence.value.usage)
const changes = computed(() => run.value?.mutations.filter(m => m.sourceId === selected.value?.episodeId &&
  m.checkpointId === selected.value.checkpointId) ?? [])
watch(run, value => {
  if (value) memory.value.id = items.value[0]?.episodeId
})
const {data:point,failed,retry} = useInspection<StateInspection>(
  () => props.part === 'variables' ? variables.value.checkpointId : selected.value?.checkpointId,
  (checkpointId,signal) => client.api.inspection.state.$post({json:{...scope,checkpointId}},{init:{signal}}),
)
const tree = computed(() => point.value && stateTree(point.value.state,point.value.previous?.state))
const links = computed(() => run.value && point.value && tree.value ? variableLinks(run.value,point.value,tree.value) : [])
const episodeLinks = computed(() => links.value.filter(link => link.episode.episodeId === memory.value.id))
// Array positions may differ between the inspected point and the episode's own checkpoint.
const spot = computed(() => {
  const target = memory.value.spot
  if (!target) return
  const matches = episodeLinks.value.filter(l => l.mutation.ordinal === target.ordinal)
  return matches.length === 1 ? matches[0].path : matches.find(l => l.path === target.path)?.path
})
function caption(episode:Episode) {
  const title = props.zones.get(episode.zoneId)?.ref.title
  const range = episode.startTurn === episode.endTurn ? episode.startTurn : episode.startTurn+'–'+episode.endTurn
  return [title,'第 '+range+' 轮'].filter(Boolean).join(' · ')
}
function status(episode:Episode) {
  if (episode.episodeId === memory.value.id && evidence.value.recall) {
    return recalled.value.includes(episode) ? '已召回' : '未召回'
  }
  if (point.value?.checkpointId === episode.checkpointId) {
    const paths = new Set(links.value.filter(l => l.episode.episodeId === episode.episodeId).map(l => l.path))
    if (paths.size) return paths.size+' 个变量'
  }
  const count = run.value?.mutations.filter(m => m.sourceId === episode.episodeId).length ?? 0
  return count ? count+' 条操作' : '无变更'
}
function filter(archive:boolean) {
  if (memory.value.archive === archive) return
  memory.value = {archive}
  memory.value.id = items.value[0]?.episodeId
  limit.value = 30
  if (list.value) list.value.scrollTop = 0
}
function toggle(episode:Episode) {
  const id = memory.value.id === episode.episodeId ? undefined : episode.episodeId
  memory.value = {archive:memory.value.archive,id}
}
async function revealEpisode() {
  limit.value = Math.max(limit.value,items.value.findIndex(e => e.episodeId === memory.value.id)+1)
  await nextTick()
  const target = list.value?.querySelector<HTMLElement>('.hit') ??
    list.value?.querySelector<HTMLElement>('.episode-head[aria-expanded="true"]')
  target?.scrollIntoView({block:'nearest'})
  target?.focus({preventScroll:true})
}
watch(spot, path => {
  if (props.part === 'memory' && path) list.value?.querySelector('.hit')?.scrollIntoView({block:'nearest'})
}, {flush:'post'})

let previous: InspectorTab | undefined
function openMemory(link:VariableLink) {
  const archive = memory.value.archive || !recalled.value.includes(link.episode)
  memory.value = {archive,id:link.episode.episodeId,spot:{path:link.path,ordinal:link.mutation.ordinal}}
  previous = 'variables'
  emit('tab','memory')
  void revealEpisode()
}
function openVariables(path?:string, linked=true) {
  const episode = selected.value
  if (!episode) return
  variables.value = {
    checkpointId:episode.checkpointId, path:path ?? spot.value ?? '',
    scope:linked ? episode : undefined, mode:linked ? 'linked' : 'all',
  }
  previous = 'memory'
  emit('tab','variables')
}
function selectTab(tab:InspectorTab | DeckPart) {
  if (props.part === 'memory' && tab === 'variables' && selected.value) openVariables()
  if (props.part === 'variables' && tab === 'memory' && variables.value.path) {
    const direct = links.value.filter(l => containsPath(l.path,variables.value.path) &&
      (variables.value.mode !== 'linked' || l.episode.episodeId === variables.value.scope?.episodeId))
    if (direct.length === 1) openMemory(direct[0])
  }
  previous = undefined
}
function back() {
  if (!previous) return false
  const tab = previous
  previous = undefined
  emit('tab',tab)
  if (tab === 'memory') void revealEpisode()
  return true
}
defineExpose({selectTab,back})
</script>

<template>
  <div class="inspection inspector-page">
    <p v-if="runFailed" class="empty">本周目记录读取失败。<button @click="retryRun">重新读取</button></p>
    <p v-else-if="!run" class="empty" role="status">正在读取本周目记录…</p>
    <StageVariables v-else-if="part==='variables'" v-model="variables" :run="run" :tree="tree" :links="links"
      :failed="failed" @retry="retry" @memory="openMemory"/>
    <section v-else class="memories inspector-page" aria-label="分幕记忆">
      <div class="filter-bar">
        <div class="filters stage-segments" role="group" aria-label="记忆范围">
          <button v-if="turn" :aria-pressed="!memory.archive" @click="filter(false)">本轮召回 <span>{{ evidence.recall ? recalled.length : '–' }}</span></button>
          <button :aria-pressed="memory.archive" @click="filter(true)">本周目 <span>{{ run.episodes.length }}</span></button>
        </div>
        <span v-if="evidence.recall?.tokens!=null" class="tokens">召回 {{ evidence.recall.tokens }} / {{ memoryBudget.history }} tokens</span>
      </div>
      <div ref="list" class="state-scroll">
        <p v-if="!items.length" class="empty">{{ memory.archive ? '本周目还没有已结算的分幕' : evidence.recall ? '本轮没有召回分幕' : '本轮未记录召回信息' }}</p>
        <section v-for="episode in items.slice(0,limit)" :key="episode.episodeId" class="episode" :class="{open:episode===selected}">
          <button class="episode-head" :aria-expanded="episode===selected" @click="toggle(episode)">
            <AppIcon name="i-chevron"/>
            <span><strong>{{ episode.title }}</strong><small>{{ caption(episode) }}</small></span>
            <span class="status">{{ status(episode) }}</span>
          </button>
          <StageEpisode v-if="episode===selected" v-model:detail="memory.detail" :episode="episode" :current="current"
            :turn="turn" :page="page" :evidence="evidence" :spot="spot" :changes="changes" :links="episodeLinks"
            :tree="tree" :point="point" :failed="failed" @retry="retry" @variables="openVariables"
            @checkpoint="path=>openVariables(path,false)" @lore="emit('lore',$event)"/>
        </section>
        <button v-if="items.length>limit" class="load-more" @click="limit+=30">显示更早的分幕</button>
      </div>
      <footer v-if="usage" class="state-footer">
        <span>估算 token</span><span>目录 <b>{{ usage.directory }}</b></span>
        <span>现场 <b>{{ usage.scene }}</b></span><span>历史 <b>{{ usage.history }}</b></span>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.inspection {font:400 12px/1.6 var(--sans);padding-inline:14px;container-type:inline-size}
.inspection :deep(.filter-bar),.inspection :deep(.state-footer) {display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;color:var(--fg-3)}
.inspection :deep(.filter-bar) {margin:2px 0 10px}
.inspection :deep(.filters) {display:inline-flex;gap:2px;padding:3px;border-radius:7px}
.inspection :deep(.filters button) {padding:4px 8px;min-height:26px;line-height:18px;border-radius:5px}
.filters span {color:var(--fg-3);margin-left:3px}
.tokens,.state-footer {font-variant-numeric:tabular-nums}
.inspection :deep(.state-scroll) {overflow:auto;min-height:0;flex:1;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:#454545 transparent;padding-bottom:12px}
.inspection :deep(.state-scroll button:focus-visible) {outline-offset:-2px}
.inspection :deep(.state-footer) {border-top:1px solid var(--line);padding:10px 2px;line-height:20px}
.state-footer b {margin-left:3px;color:var(--fg-2);font-weight:500}
.inspection :deep(.empty) {padding:22px 4px;color:var(--fg-3);text-align:center}
.episode {border-bottom:1px solid var(--line)}
.episode.open {background:#202020;border:1px solid var(--line-2);border-radius:8px;margin:0 0 5px}
.episode-head {width:100%;display:flex;align-items:center;gap:9px;padding:11px 12px 10px 8px;text-align:left;color:var(--fg-3);border-radius:7px}
.episode-head:hover {background:var(--raised)}
.episode-head .ico {--ico:14px}
.open .episode-head .ico {transform:rotate(90deg);color:var(--stage-amber)}
.episode-head strong {display:block;font:500 13.5px/20px var(--sans);color:var(--fg);overflow-wrap:anywhere}
.episode-head small {display:block;font-size:11.5px;margin-top:3px;overflow-wrap:anywhere}
.status {margin-left:auto;flex:none;font-size:11.5px}
.load-more {width:100%;min-height:36px;color:var(--fg-3)}
@media(max-width:380px) {.inspection{padding-inline:10px}}
@media(pointer:coarse) {.inspection :deep(.filters button){min-height:38px}}
</style>
