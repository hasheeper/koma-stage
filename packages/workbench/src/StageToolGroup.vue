<script setup lang="ts">
import {useDetail} from './reader'
import {computed, nextTick, ref, useId, watch} from 'vue'
import AppIcon from './AppIcon.vue'
import {object,pretty,type Turn} from './stream'
import {turnProcess,type TraceItem} from './turn-process'

const props = defineProps<{turn:Turn; inZone:boolean; running?:boolean; headline?:string}>()
const emit = defineEmits<{deck:[round:number]; debug:[id?:string];interact:[]}>()
const open = ref(false)
const selected=ref<number>()
watch(()=>props.turn.id,()=>{open.value=false;selected.value=undefined})
const field=ref<'brief'|'input'|'result'>('input')
const detail=useDetail()
function toggle() {
  emit('interact')
  open.value=!open.value
  if (!open.value) selected.value=undefined
}
async function select(item:TraceItem) {
  emit('interact')
  if (selected.value===item.seq) {
    selected.value=undefined
    return
  }
  const id=props.turn.id
  if (item.type==='tool' || item.type==='repair') {
    if (!await detail(id)) return
    await nextTick()
    if (!open.value || props.turn.id!==id) return
  }
  const step=items.value.find(step=>step.seq===item.seq && step.type===item.type)
  field.value=step?.type==='tool' && object(step.row.input).brief?'brief':'input'
  selected.value=item.seq
}
function icon(item:TraceItem) {
  if(item.type==='verification') return 'i-search'
  if(item.type==='repair') return 'i-wrench'
  if(item.type==='note') return 'i-annotate'
  if(item.row.state==='error') return 'i-alert'
  return item.row.name==='run_writer'?'i-clapper':'i-search'
}
function hint(item:TraceItem) {
  if(item.type==='repair' || item.type==='verification') return item.message
  if(item.type==='note') return item.text
  const {input,result,state}=item.row, args=object(input)
  if(state==='error') return '调用未能完成'
  for(const value of [args.names,object(args.brief).direction,args.text,args.mode]) {
    if(typeof value==='string') return value
    if(Array.isArray(value) && value.every(v=>typeof v==='string')) return value.join('、')
  }
  return item.row.name
}
const panel = useId()
const items = computed(() => turnProcess(props.turn,props.inZone))
const summary = computed(() => {
  if (props.running) return props.turn.stage
  const counts = new Map<string,number>()
  for (const item of items.value) counts.set(item.label,(counts.get(item.label) ?? 0)+1)
  const labels=Array.from(counts,([label,n]) => label==='格式修复' ? label+' '+n+' 次' : n>1 ? label+' '+n+' 次' : label)
  return props.headline || [...labels.slice(0,2),...(labels.length>2?['另 '+(labels.length-2)+' 项']:[])].join(' · ') || props.turn.stage
})
const firstIcon = computed(() => {
  switch (items.value[0]?.type) {
    case 'note': return 'i-annotate'
    case 'repair': return 'i-wrench'
    default: return 'i-activity'
  }
})
</script>
<template>
  <div v-if="items.length || running" class="turn-process" :class="{'ask-tool-group':!inZone}">
    <div v-if="!items.length" class="process-status">
      <AppIcon name="i-activity" class="active"/>
      <span :key="summary" class="stage-working">{{ summary }}</span>
    </div>
    <button v-else type="button" class="process-toggle" :aria-expanded="open" :aria-controls="panel" @click="toggle">
      <AppIcon :name="running ? 'i-activity' : firstIcon" :class="{active:running}"/>
      <span :key="summary" :class="{'stage-working':running}">{{ summary }}</span>
      <AppIcon class="chevron" name="i-chevron"/>
    </button>
    <div v-if="open" :id="panel" class="process-detail">
      <div v-for="(item,i) in items" :key="item.seq+'-'+i" class="process-step">
        <button type="button" class="step-toggle" :aria-expanded="selected===item.seq" :aria-controls="panel+'-'+item.seq" @click="select(item)">
          <AppIcon :name="icon(item)"/>
          <span class="step-name" :class="{'stage-working':running && item.type==='tool' && item.row.state==='run'}">{{ item.label }}</span>
          <span class="hint">{{ hint(item) }}</span><AppIcon class="chevron" name="i-chevron"/>
        </button>
        <div v-if="selected===item.seq" :id="panel+'-'+item.seq" class="step-body">
        <template v-if="item.type==='tool' && item.row.state==='error'">
          <button class="trace-link" @click="emit('debug',item.row.id)"><AppIcon name="i-activity"/>查看错误审计</button>
        </template>
        <template v-else-if="item.type==='tool'">
          <div class="step-fields stage-segments" role="group" aria-label="工具证据">
            <button v-if="object(item.row.input).brief" :aria-pressed="field==='brief'" @click="field='brief'">导演小纸条</button>
            <button :aria-pressed="field==='input'" @click="field='input'">入参</button>
            <button v-if="item.row.result!==undefined" :aria-pressed="field==='result'" @click="field='result'">{{ item.row.state==='error'?'错误':'结果' }}</button>
          </div>
          <pre tabindex="0">{{ pretty(field==='brief'?object(item.row.input).brief:field==='input'?item.row.input:item.row.result) }}</pre>
          <button class="trace-link" @click="emit('debug',item.row.id)"><AppIcon name="i-activity"/>查看调用审计</button>
        </template>
        <template v-else-if="item.type==='note'">
          <button class="trace-link" @click="emit('deck',item.round)"><AppIcon name="i-annotate"/>本场场记<AppIcon name="i-chevron"/></button>
          <p>{{ item.text }}</p>
        </template>
        <template v-else-if="item.type==='verification'">
          <button class="trace-link" @click="emit('debug',item.id)"><AppIcon name="i-search"/>查看查证记录</button>
          <p>{{ item.message }}</p>
        </template>
        <template v-else>
          <button class="trace-link" @click="emit('debug',item.id)"><AppIcon name="i-wrench"/>第 {{ item.count }} 次格式修复<AppIcon name="i-chevron"/></button>
          <p v-if="item.message">{{ item.message }}</p>
        </template>
        </div>
      </div>
    </div>
  </div>
</template>
<style scoped>
.turn-process {min-width:0}
.process-status,.process-toggle,.trace-link {display:flex;align-items:center;gap:8px;width:fit-content;max-width:100%;border-radius:5px;color:var(--fg-3);font:400 12px/20px var(--sans);text-align:left}
.process-status,.process-toggle {padding:1px 4px;margin-left:-4px}
.process-status {font-size:13px}
.process-toggle:hover,.trace-link:hover {background:#262626;color:#d2d2d2}
.process-toggle span {white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.process-status .ico,.process-toggle .ico,.trace-link .ico {--ico:14px}
.chevron {color:#888;transition:transform 150ms ease}
[aria-expanded=true] > .chevron {transform:rotate(90deg)}
.process-detail {border-left:1px solid #353535;margin:8px 0 0 6px;padding:0 0 0 13px}
.step-toggle{display:flex;align-items:center;gap:8px;width:100%;padding:4px 6px;border-radius:5px;text-align:left;font:400 12px/20px var(--sans);color:#aaa}
.step-toggle:hover,.step-toggle:focus-visible{background:#262626;color:#e0e0e0}.step-name{flex:none;color:#c4c4c4}
.step-toggle .ico{--ico:14px;flex:none}.step-toggle .chevron{margin-left:auto}.hint{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#919191}
.step-fields{display:flex;gap:4px;align-items:center;margin:0 0 5px;background:transparent}.step-fields button{padding:1px 7px;border-radius:4px;font:400 12px/20px var(--sans)}
.step-body{margin:3px 0 8px 6px;padding:8px 10px;border-radius:6px;background:#191919;overflow-wrap:anywhere}
.turn-process .active {color:var(--stage-marker)}
@media (prefers-reduced-motion:no-preference) {
  .process-detail,.step-body,.process-status {animation:stage-reveal var(--t3) var(--e)}
  .turn-process .active {animation:stage-breathe 1.6s ease-in-out infinite}
}
.process-step strong,.process-step small,.process-step p,.reason {display:block;font:400 12px/19px var(--sans);color:#acacac}
.process-step small {color:#909090;margin-top:5px}.process-step p {margin:3px 0 0}
.process-step pre {max-height:160px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;background:#171717;border-radius:4px;padding:7px 9px;margin:4px 0 0}
@media(prefers-reduced-motion:reduce){.chevron{transition:none}}
</style>
