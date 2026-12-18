<script setup lang="ts">
import { computed, ref } from 'vue'
import { amount } from './gm-context'
import { object, pretty, type Turn } from './stream'
import { writerMessages, messageText } from './writer-evidence'
import StageAccordion from './shared/ui/StageAccordion.vue'
const props = defineProps<{ turn:Turn; initial:'raw'|'context' }>()
const face = ref(props.initial)
const index = ref(0)
const draft = ref(false)
const withPrefill = ref(false)
const copyStatus = ref('')
const page = computed(()=>props.turn.pages[index.value])
const distinct = computed(()=>page.value?.rawText !== undefined && page.value.fullRaw !== undefined &&
  page.value.rawText !== page.value.fullRaw)
const full = computed(()=>withPrefill.value || page.value?.rawText === undefined)
const source = computed(()=>draft.value ? page.value?.draft : full.value ? page.value?.fullRaw : page.value?.rawText)
const label = computed(()=>draft.value ? '初稿原文' : full.value ? '完整采用稿' : '模型返回原文')
const tokens = computed(()=>(source.value ?? '').split(/(<\/?[\w-]+\b[^>]*>)/g))
const requests = (role:'writer'|'repair') => page.value ? writerMessages(props.turn,page.value,role) : []
const calls=computed(()=>props.turn.events.filter(e=>e.kind==='model_start').map(event=>{
  const data=object(event.data)
  const role=data.role==='gm' ? 'GM' : data.role==='repair' ? '修复' : 'Writer'
  const {promptTokens,toolTokens,remaining}=object(data.contextEstimate)
  const estimate=typeof promptTokens==='number' && typeof toolTokens==='number'
    ? '消息 '+amount(promptTokens)+' · 工具 '+amount(toolTokens)+(typeof remaining==='number'?' · 剩余 '+amount(remaining):'')
    : '估算未留存'
  const attempt=Number(data.attempt ?? 1)
  return {seq:event.seq,title:role+' · #'+event.seq+(attempt>1?' · 尝试 '+attempt:''),messages:data.messages,estimate}
}))
const cues = computed(()=>page.value?.blocks.flatMap((b,i)=>{
  const values=Object.entries(b.cues).filter(([,v])=>v!=='' && v!=='none' && v!=='false')
  return values.length ? [{i,values}] : []
}) ?? [])
function show(next:typeof face.value) {face.value=next; draft.value=false; withPrefill.value=false; copyStatus.value=''}
async function copy() {
  if (source.value===undefined) return
  try { await navigator.clipboard.writeText(source.value); copyStatus.value='已复制' }
  catch {copyStatus.value='请选择原文复制'}
}
</script>
<template>
  <section class="turn-detail inspector-page" aria-label="本轮详情">
    <nav aria-label="阅读证据" class="page-tabs">
      <button v-if="page" :aria-pressed="face==='raw'" @click="show('raw')">原文</button>
      <button :aria-pressed="face==='context'" @click="show('context')">上下文</button>
    </nav>
    <div class="page-scroll" :key="face">
      <nav v-if="turn.pages.length>1" aria-label="本轮演出"><button v-for="(_,i) in turn.pages" :key="i" :aria-pressed="index===i" @click="index=i; show(face)">演出 {{ i+1 }}</button></nav>
      <template v-if="face==='raw' && page">
        <header class="source-head"><strong>{{ label }}</strong>
          <button v-if="distinct && !draft" @click="withPrefill=!withPrefill;copyStatus=''">{{ full?'查看模型返回':'查看含预填采用稿' }}</button>
          <button v-if="page.draft!==undefined" @click="draft=!draft;copyStatus=''">{{ draft?'查看采用稿':'已修复 · 查看初稿' }}</button>
          <button v-if="source!==undefined" class="copy" @click="copy">{{ copyStatus || '复制' }}</button>
        </header>
        <pre v-if="source!==undefined" class="source-text" tabindex="0" :aria-label="label"><code><span v-for="(s,i) in tokens" :key="i" :class="{tag:i%2===1}">{{ s }}</span></code></pre>
        <p v-else>原文未留存</p>
        <StageAccordion v-if="draft && requests('repair').length" title="修复提示"><pre class="source-text" tabindex="0">{{ requests('repair').map(m=>pretty(m.content)).join('\n\n') }}</pre></StageAccordion>
        <StageAccordion v-if="cues.length" title="演出提示"><dl v-for="c in cues" :key="c.i"><dt>第 {{ c.i+1 }} 幕</dt><dd v-for="[k,v] in c.values" :key="k">{{ k }} · {{ v }}</dd></dl></StageAccordion>
      </template>
      <template v-else>
        <h3>本轮模型请求 · 估算用量</h3>
        <StageAccordion v-for="call in calls" :key="call.seq" :title="call.title" :subtitle="call.estimate">
          <pre class="source-text" tabindex="0" aria-label="实发消息">{{ pretty(call.messages) }}</pre>
        </StageAccordion>
        <p v-if="!calls.length">请求未留存</p>
        <h3 v-if="page">Writer 实发上下文</h3>
        <StageAccordion v-for="(m,i) in requests('writer')" :key="i" class="message" :tag="String(m.role)" :title="messageText(m.content).split('\n')[0] || '消息 '+(i+1)"><pre class="source-text" tabindex="0">{{ pretty(m.content) }}</pre></StageAccordion>
        <p v-if="page && !requests('writer').length">上下文未留存</p>
      </template>
    </div>
  </section>
</template>
<style scoped>
.source-head { display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px;margin-bottom:10px; }
.ui-accordion + h3 {margin-top:20px}
.source-head strong,h3 {font-size:13px;font-weight:500;color:var(--fg)}
.source-head button {color:var(--fg-3);font-size:12px}
.copy { margin-left:auto; }
.source-text {box-sizing:border-box;max-height:min(256px,42dvh);overflow:auto;overscroll-behavior:contain; margin:0 0 12px;padding:14px;background:var(--canvas);border:1px solid var(--line);border-radius:5px;font:400 12px/20px var(--mono);color:var(--fg);white-space:pre-wrap;overflow-wrap:anywhere}
.tag { color:#a7a7a7 }
.ui-accordion + .ui-accordion,h3 + .ui-accordion {margin-top:6px}
.ui-accordion .source-text {background:none;border:0;margin:0}
dl {font-size:12px;padding:6px 12px;margin:0}dd {display:inline-block;margin:0 8px 0 0;color:var(--fg-3)}
</style>
