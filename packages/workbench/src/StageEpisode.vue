<script setup lang="ts">
import { computed, ref } from 'vue'
import { identity, type Snapshot, type WriterPage } from '@koma/protocol'
import type { Change, Episode, EpisodeTurns, StateInspection } from '@koma/server/api'
import { client } from './surface'
import { object, type Turn } from './stream'
import { matchLore, useInspection, type Disclosure, type LoreMatch, type MemoryEvidence } from './inspection'
import { operations, targets, type StateTree, type VariableLink } from './state-tree'
import AppIcon from './AppIcon.vue'
import StageStatePath from './StageStatePath.vue'
import StageRawFields from './StageRawFields.vue'

const props = defineProps<{
  current:Snapshot; episode:Episode; changes:Change[]; links:VariableLink[]; point?:StateInspection
  tree?:StateTree; failed:boolean; spot?:string; evidence:MemoryEvidence; turn?:Turn; page?:WriterPage
}>()
const detail = defineModel<Disclosure>('detail')
const emit = defineEmits<{variables:[path?:string]; checkpoint:[path?:string]; lore:[match:LoreMatch]; retry:[]}>()
const all = ref(false)
const expanded = ref(false)
const longQuote = computed(() => Array.from(props.episode.quote).length > 80)
const hit = computed(() => props.evidence.recall?.episodes.find(m => m.episodeId === props.episode.episodeId))
const count = computed(() => new Set(props.links.map(l => l.path)).size)
const rows = computed(() => props.changes.flatMap<{change:Change; link?:VariableLink}>(change => {
  const found = props.links.filter(l => l.mutation.ordinal === change.ordinal)
  return found.length ? found.map(link => ({change,link})) : [{change,link:undefined}]
}))
const more = computed(() => !all.value && detail.value !== 'why' && !(props.spot && rows.value.slice(3).some(r => r.link?.path === props.spot))
  ? Math.max(0,rows.value.length-3) : 0)
const fields = computed(() => Object.entries(props.episode))
const ids = computed(() => fields.value.filter(([key]) => key.endsWith('Id')))
const scene = computed(() => props.point?.scene.flatMap(change => {
  if (!props.tree || !props.point) return []
  const refs = change.op === 'remove' ? props.point.previous?.refs ?? [] : props.point.refs
  return targets(change,refs,props.tree)
}))
const reasons = computed(() => hit.value?.reasons ?? [])
const general = computed(() => reasons.value.filter(r => !r.includes(':/')))
const other = computed(() => reasons.value.filter(r => r.includes(':/') && !props.changes.some(c => r.endsWith(':'+c.path))))
function reason(path:string) {
  return reasons.value.filter(r => r.slice(r.indexOf(':')+1) === path).map(r => r.split(':')[0]).join(' · ')
}
const match = computed(() => detail.value === 'why' && hit.value ? matchLore(props.episode,props.turn,props.page) : undefined)
const disclosures = computed(() => ([
  {id:'turns',label:'原对白'},{id:'why',label:'召回依据'},{id:'raw',label:'原始记录'},
] as const).filter(item => props.turn || item.id !== 'why'))
const {data:turns, failed:turnsFailed, retry} = useInspection<EpisodeTurns>(
  () => detail.value === 'turns' || detail.value === 'raw' ? props.episode.episodeId : undefined,
  (episodeId,signal) => client.api.inspection.turns.$post({
    json:{...identity.parse(props.current),checkpointId:props.episode.checkpointId,episodeId},
  },{init:{signal}}),
)
function lines(outputs:EpisodeTurns[number]['outputs']) {
  return outputs.flatMap(output => {
    const {beats,text} = object(output)
    if (Array.isArray(beats)) return beats.map(b => object(b).text).filter(t => typeof t === 'string')
    if (typeof text === 'string') return [text]
    return typeof output === 'string' ? [output] : []
  })
}
</script>

<template>
  <div class="record">
    <p v-if="episode.quote" class="quote">{{ longQuote && !expanded ? Array.from(episode.quote).slice(0,80).join('')+'…' : episode.quote }}</p>
    <button v-if="longQuote" class="more" :aria-expanded="expanded" @click="expanded=!expanded">{{ expanded?'收起原句':'展开原句' }}</button>
    <p v-if="episode.digest!==episode.quote" class="digest">{{ episode.digest }}</p>
    <section class="relations">
      <div class="relation-head">
        <AppIcon name="i-link"/>关联变量 {{ point ? count : '' }}
        <button v-if="count" class="jump" @click="emit('variables')">在树中查看<AppIcon name="i-arrow-up-right"/></button>
        <button v-else-if="point" class="jump" @click="emit('checkpoint')">查看检查点<AppIcon name="i-arrow-up-right"/></button>
      </div>
      <p v-if="failed">检查点读取失败。<button @click="emit('retry')">重新读取</button></p>
      <p v-else-if="!point" role="status">正在定位变量…</p>
      <p v-else-if="!changes.length">本幕没有记录变量变更或高光</p>
      <template v-else>
        <button v-for="{change,link} in rows.slice(0,rows.length-more)" :key="change.ordinal+'/'+link?.path"
          class="path-row" :data-target="link?.path" :class="{hit:link && link.path===spot}" :disabled="!link"
          @click="link && emit('variables',link.path)">
          <span class="op" :class="change.op">{{ operations[change.op] }}</span>
          <StageStatePath :path="link?.path ?? change.path"><small v-if="detail==='why'">{{ reason(change.path) }}</small></StageStatePath>
          <span v-if="link?.delta" class="delta">{{ link.delta }}</span>
          <AppIcon v-if="link" name="i-arrow-up-right"/>
        </button>
        <button v-if="more" class="more" @click="all=true">展开其余 {{ more }} 项</button>
      </template>
    </section>
    <div class="details">
      <button v-for="item in disclosures" :key="item.id" :aria-expanded="detail===item.id"
        @click="detail=detail===item.id ? undefined : item.id">
        {{ item.label }}<AppIcon name="i-chevron"/>
      </button>
    </div>
    <div v-if="detail" class="evidence">
      <template v-if="detail==='why'">
        <p v-if="!evidence.recall">本轮未记录召回信息</p>
        <p v-else-if="!hit">本轮未召回这一幕</p>
        <p v-else-if="!hit.reasons">本轮未记录召回依据</p>
        <p v-else-if="!reasons.length">召回依据为空</p>
        <p v-if="general.length">本幕 · {{ general.join(' · ') }}</p>
        <code v-for="reason in other" :key="reason">{{ reason }}</code>
        <button v-if="match" class="jump" @click="emit('lore',match)">世界书 · {{ match.title }}<AppIcon name="i-arrow-up-right"/></button>
      </template>
      <template v-else>
        <template v-if="detail==='raw'">
          <StageRawFields label="分幕字段" :value="Object.fromEntries(fields.filter(([key])=>!key.endsWith('Id')))"/>
          <StageRawFields :label="'标识与定位 · '+ids.length+' 项'" :value="Object.fromEntries(ids)"/>
          <StageRawFields v-if="changes.length" label="变更记录" :value="changes"/>
          <StageRawFields v-if="hit" label="本轮召回" :value="hit"/>
          <StageRawFields v-if="point?.scene.length" label="同场结算记录" :value="point.scene"/>
          <button v-for="item in scene" :key="item.path" class="jump" @click="emit('checkpoint',item.path)">
            同场结算 <StageStatePath :path="item.path"/><AppIcon name="i-arrow-up-right"/>
          </button>
        </template>
        <p v-if="turnsFailed">原对白读取失败。<button @click="retry">重新读取</button></p>
        <p v-else-if="!turns" role="status">正在读取原对白…</p>
        <StageRawFields v-else-if="detail==='raw'" label="对白记录" :value="turns"/>
        <div v-else v-for="(row,index) in turns" :key="row.floorId" class="turn">
          <small>第 {{ episode.startTurn+index }} 轮</small>
          <p v-if="row.playerText" class="player">{{ row.playerText }}</p>
          <p v-for="(line,i) in lines(row.outputs)" :key="i">{{ line }}</p>
          <StageRawFields v-if="!lines(row.outputs).length" label="outputs" :value="row.outputs"/>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.record {padding:1px 12px 9px 14px;overflow-wrap:anywhere}
.quote,.digest,.turn {font:400 13px/1.65 var(--sans);white-space:pre-line;color:var(--fg-2)}
.quote {padding-left:10px;border-left:2px solid var(--stage-marker);color:var(--fg);margin:5px 0}
.digest {margin-top:6px}
.more {min-height:26px;color:var(--fg-3)}
.relations {margin-top:12px;padding:6px 0;border-top:1px solid var(--line);color:var(--fg-3)}
.relation-head,.jump,.details,.details button,.path-row {display:flex;align-items:center}
.relation-head {gap:7px;min-height:30px}
.jump {gap:6px;min-height:29px;color:var(--stage-amber);text-align:left}
.relation-head .jump {margin-left:auto}
.ico {--ico:14px}
.path-row {gap:8px;width:100%;text-align:left;min-height:32px;padding:5px;border-radius:5px}
.path-row:enabled:hover,.details button:hover {background:var(--hover)}
.path-row:disabled {opacity:1}
.path-row.hit {background:#382f23;box-shadow:inset 2px 0 var(--stage-amber)}
.op {flex:none;font-size:11.5px}.op.add {color:#a9c8ac}.op.remove {color:var(--err)}
.op.update,.path-row .ico,.delta {color:var(--stage-amber)}
code {display:block;min-width:0;font:12px/1.65 var(--mono);overflow-wrap:anywhere;color:var(--fg-2)}
.path-row code {flex:1}
.delta {font:11.5px/1.55 var(--mono);max-width:32%;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
small {display:block;color:var(--fg-3);font-size:11.5px}
.details {justify-content:space-between;gap:4px;border-top:1px solid var(--line);padding-top:6px}
.details button {gap:6px;padding:4px;min-height:28px;border-radius:4px;color:var(--fg-3)}
.details button .ico {transform:rotate(90deg)}
.details button[aria-expanded=true] {color:var(--fg)}
.details button[aria-expanded=true] .ico {transform:rotate(-90deg)}
.evidence {padding:6px 4px 0;color:var(--fg-3)}
.turn+.turn {margin-top:10px}.player {margin:4px 0;color:var(--stage-amber)}
@container (max-width:370px) {
  .record {padding-inline:8px}
  .details button {gap:3px;padding-inline:1px}
  .path-row {gap:6px}code {font-size:11.5px}
}
@media(pointer:coarse) {.jump,.path-row,.details button,.more{min-height:40px}}
</style>
