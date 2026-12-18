<script setup lang="ts">
import {computed,ref,useId,watch} from 'vue'
import type {Identity} from '@koma/protocol'
import type {ArchiveInspection} from '@koma/server/api'
import {type Archive,amount,shortAmount,reasonLabel} from './gm-context'
import {client} from './surface'
import {useInspection} from './inspection'
import {tokenUsage} from './usage'
import AppIcon from './AppIcon.vue'

const props=defineProps<{archive:Archive;scope:Identity & {checkpointId:string}}>()
const emit=defineEmits<{reading:[]}>()
const open=ref(false)
const id=useId()
const full=ref(false)
const section=ref(0)
const tabs=['记忆','用量']
const tokens=computed(()=>{
  const {before,after}=props.archive
  if (before==null || after==null) return
  return {
    before:amount(before),
    after:amount(after),
    changeLabel:after > before ? '增加' : '节省',
    change:before ? (Math.abs(after-before)/before*100).toFixed(1)+'%' : undefined,
    full:amount(before)+' → '+amount(after)+' tokens',
    compact:shortAmount(before)+' → '+shortAmount(after),
  }
})
const usage=computed(()=>{
  const {mock,usage}=props.archive
  if (mock || !usage?.length) return
  const counts=tokenUsage(usage)
  if (Object.values(counts).some(value=>value!=='未报告')) return counts
})
function tabKeys(event:KeyboardEvent,index:number) {
  const next=event.key==='ArrowRight' ? (index+1)%tabs.length :
    event.key==='ArrowLeft' ? (index+tabs.length-1)%tabs.length :
    event.key==='Home' ? 0 : event.key==='End' ? tabs.length-1 : -1
  if (next<0) return
  event.preventDefault()
  section.value=next
  document.getElementById(id+'-tab-'+next)?.focus({preventScroll:true})
}
const header=ref<HTMLElement>()
const {data:detail,failed,retry}=useInspection<ArchiveInspection>(
  ()=>open.value ? props.archive.id : undefined,
  (cut,signal)=>client.api.inspection.archive.$post({json:{...props.scope,cut}},{init:{signal}}),
)
const sections=computed(()=>detail.value?.memo?.split(/\n(?=【.+】\s*\n)/).map(text=>{
  const [heading,...body]=text.split('\n')
  const parts = body.join('\n').trim().split(/(\[\d+\])/).map((text,index)=>{
    const source = index % 2 ? detail.value?.sources?.[Number(text.slice(1,-1))-1] : undefined
    const title = source && ['来源 '+text,source.label,source.title].filter(Boolean).join(' · ')
    return {text,title}
  })
  return {heading,parts}
}))
function toggle() {
  emit('reading')
  open.value=!open.value
  if (!open.value) header.value?.focus({preventScroll:true})
}
watch([open,detail,section,full],()=>{
  if (open.value) header.value?.parentElement?.scrollIntoView({block:'nearest'})
},{flush:'post'})
</script>
<template>
  <details class="ask-memory" :open="open" @keydown.esc.stop.prevent="toggle">
    <summary ref="header" role="button" :aria-controls="id+'-body'" :aria-expanded="open"
      :aria-label="'已压缩 '+archive.count+' 条记录，'+reasonLabel(archive.reason)+'压缩'+(tokens?'，'+tokens.full:'')"
      :title="[reasonLabel(archive.reason)+'压缩 · 截至'+archive.label,tokens?.full].filter(Boolean).join(' · ')" @click.prevent="toggle">
      <AppIcon name="i-layers"/>
      <span class="memory-label">已压缩 {{ archive.count }} 条记录</span>
      <span class="memory-line" aria-hidden="true"></span>
      <small v-if="tokens && (!open || section===0)" class="memory-tokens">
        <span>{{ tokens.full }}</span><span>{{ tokens.compact }}</span>
      </small>
      <AppIcon name="i-chevron" class="memory-chevron"/>
    </summary>
    <div :id="id+'-body'" class="memory-body">
      <div class="memory-tabs" role="tablist" aria-label="压缩内容">
        <button v-for="(tab,i) in tabs" :id="id+'-tab-'+i" :key="tab" type="button" class="memory-tab"
          role="tab" :aria-selected="section===i" :aria-controls="id+'-panel-'+i" :tabindex="section===i?0:-1"
          @click="section=i" @keydown="tabKeys($event,i)">{{ tab }}</button>
      </div>
      <div v-show="section===0" :id="id+'-panel-0'" role="tabpanel" :aria-labelledby="id+'-tab-0'">
        <button v-if="failed" type="button" @click="retry">读取失败，请重试</button>
        <p v-else-if="!detail" role="status">读取中…</p>
        <template v-else>
          <div :id="id+'-memo'" class="memory-memo" :class="{full}" :inert="!full" :tabindex="full?0:-1" aria-label="交接备忘录">
            <div v-for="item in sections" :key="item.heading">
              <strong>{{ item.heading }}</strong>
              <template v-for="(part,i) in item.parts" :key="i">
                <abbr v-if="part.title" :title="part.title">{{ part.text }}</abbr>
                <template v-else>{{ part.text }}</template>
              </template>
            </div>
          </div>
          <button class="memory-more" type="button" :aria-expanded="full" :aria-controls="id+'-memo'" @click="full=!full">
            {{ full?'收起全文':'展开全文' }}
          </button>
        </template>
      </div>
      <div v-show="section===1" :id="id+'-panel-1'" role="tabpanel" :aria-labelledby="id+'-tab-1'" class="memory-usage">
        <dl v-if="tokens" class="usage-meters" aria-label="上下文估算（tokens）">
          <div><dt>压缩前</dt><dd>{{ tokens.before }}</dd></div>
          <div><dt>压缩后</dt><dd>{{ tokens.after }}</dd></div>
          <div v-if="tokens.change" class="usage-change">
            <dt>{{ tokens.changeLabel }}</dt>
            <dd>{{ tokens.change }}</dd>
          </div>
        </dl>
        <dl class="usage-facts">
          <dt>压缩方式</dt><dd>{{ reasonLabel(archive.reason) }}</dd>
          <dt>归档至</dt><dd>{{ archive.label }}</dd>
          <dt>摘要调用</dt>
          <dd>{{ archive.mock ? '模拟 · ' : '' }}{{ archive.usage?.length ? archive.usage.length+' 次' : '未报告' }}</dd>
        </dl>
        <dl v-if="usage" class="usage-meters usage-detail" aria-label="摘要调用用量（tokens）">
          <div v-for="(n,label) in usage" :key="label">
            <dt>{{ label }}</dt><dd :class="{unknown:n==='未报告'}">{{ n }}</dd>
          </div>
        </dl>
      </div>
    </div>
  </details>
</template>

<style scoped>
/* Koma Image · AskMemory */
.ask-memory { container-type: inline-size; scroll-margin-bottom: 48px; margin: 20px 0; color: var(--fg-2); font-size: 13px; line-height: 22px; }
.ask-memory > summary { display: flex; align-items: center; gap: 8px; min-height: 32px; list-style: none; border-radius: 6px; font-size: 14px; line-height: 20px; cursor: pointer; }
.ask-memory > summary::-webkit-details-marker { display: none; }
.ask-memory > summary > .ico { display: block; flex: none; --ico: var(--ico-md); color: var(--fg-3); }
.memory-label { min-width: 0; }
.memory-tokens { flex: none; color: var(--fg-3); font-size: 12px; line-height: 20px; font-variant-numeric: tabular-nums; }
.memory-tokens span:last-child { display: none; }
.memory-line { flex: 1; min-width: 16px; height: 1px; background: var(--line-2); }
.ask-memory > summary > .memory-chevron { --ico: var(--ico-sm); transition: transform var(--t1) var(--e); }
.ask-memory > summary:hover .memory-label { color: var(--fg); }
.ask-memory[open] .memory-chevron { transform: rotate(90deg); }
.memory-body { margin: 4px 0 6px 8px; padding-left: 15px; border-left: 1px solid var(--line-2); }
.memory-tabs { display: flex; align-items: center; gap: 12px; margin-bottom: 8px; }
.memory-tab { flex: none; padding: 3px 0; color: var(--fg-3); border-bottom: 1px solid transparent; }
.memory-tab[aria-selected="true"] { color: var(--fg); border-color: var(--stage-amber); }
.memory-memo { max-height: 88px; overflow: hidden; line-height: 22px; overflow-wrap: anywhere; }
.memory-memo:not(.full) { mask-image: linear-gradient(#000 66px, transparent 88px); }
.memory-memo.full { max-height: min(360px, 55dvh); overflow: auto; overscroll-behavior: contain; }
.memory-more { margin-top: 4px; padding: 2px 0; color: var(--fg-3); }
.memory-tab:hover, .memory-more:hover { color: var(--fg); }
.ask-memory :is(summary, button):focus-visible { outline: 1px solid var(--stage-amber); outline-offset: 2px; border-radius: 2px; }
@container (max-width: 360px) {
  .memory-tokens span:first-child { display: none; }
  .memory-tokens span:last-child { display: inline; }
}
@container (max-width: 290px) {
  .memory-tokens { display: none; }
}
@media (prefers-reduced-motion: reduce) { .memory-chevron { transition: none; } }
.memory-memo { white-space:pre-wrap; }
.memory-memo abbr { color:var(--stage-amber); font-size:12px; text-decoration:none; cursor:help; white-space:nowrap }
.memory-memo strong {display:block;font-weight:500;color:var(--fg)}
.memory-memo > div+div {margin-top:8px}
/* Same metric hierarchy as Koma Image · AskDebug, sized to the inspector column. */
.memory-usage dl, .memory-usage dd { margin: 0; }
.memory-usage dt { color: var(--fg-3); font-size: 12px; line-height: 18px; }
.memory-usage dd { color: var(--fg-2); font-size: 12px; line-height: 20px; }
.usage-meters {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  padding: 4px 0 10px;
}
.usage-meters dd { padding-top: 2px; color: var(--fg); font: 400 12px/20px var(--mono); font-variant-numeric: tabular-nums; }
.usage-meters .usage-change dd { color: var(--stage-amber); }
.usage-facts {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: baseline;
  gap: 5px 16px;
  border-top: 1px solid var(--line-2);
  padding-top: 10px;
}
.usage-facts dd { text-align: right; overflow-wrap: anywhere; }
.memory-usage .usage-detail {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--line-2);
}
.usage-detail dd.unknown { font-family: var(--sans); color: var(--fg-3); }
</style>
