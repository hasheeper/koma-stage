<script setup lang="ts">
import { computed, ref, onMounted } from 'vue'
import type { ExecutionEvent } from '@koma/protocol'
import { originLabel } from './public-output'
import { modelShortName } from './host-models'
import AppIcon from './AppIcon.vue'
import StageAccordion from './shared/ui/StageAccordion.vue'
import { object, pretty, type Turn } from './stream'
import { tokenUsage } from './usage'
import { reasonLabel } from './gm-context'
import { writerRequests } from './writer-evidence'
import {useDetail} from './reader'
const detail=useDetail()
const props = defineProps<{ turn: Turn; callId?:string }>(),
  emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>()
onMounted(() => dialog.value?.showModal())
const scoped=ref(!!props.callId)
const callPage=props.turn.pages.find(p=>p.toolCallId===props.callId)
const writerRequest=props.callId ? writerRequests(props.turn,callPage ?? {toolCallId:props.callId},'writer')[0] : undefined
const opened = ref(writerRequest?.seq)
const selectedSeq = ref<number>()
function duration(first: ExecutionEvent, last: ExecutionEvent) {
  const ms = last.at - first.at
  return ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(2) + ' s'
}
const elapsed = computed(() => {
  const events = props.turn.events
  return events.length > 1 ? duration(events[0], events[events.length - 1]) : ''
})
const labels: Record<string, string> = {
  writer_request:'送模消息', writer_response:'预填与完整回包', tool_call:'工具入参', tool_result:'工具结果',
  compaction: '上下文压缩',
  model_start: '模型请求',
  model_response: '原始响应',
  model_error: '供应商错误',
  format_error: '格式校验',
  tool_error: '工具异常',
}
const callTitles: Record<string, string> = { gm: 'GM 调用', writer: 'Writer 调用', repair: '格式修复' }
function isReply(request: ExecutionEvent, reply: ExecutionEvent) {
  const a = object(request.data), b = object(reply.data)
  if (a.toolCallId !== b.toolCallId) return false
  if (request.kind === 'tool_call')
    return a.name === b.name && (reply.kind === 'tool_result' || reply.kind === 'tool_error')
  return request.kind === 'model_start' && a.role === b.role && a.model === b.model &&
    (reply.kind === 'model_response' || reply.kind === 'model_error')
}

const steps = computed(() => {
  const steps = []
  const events = props.turn.events
  for (let i = 0; i < events.length; i++) {
    const e = events[i], data = object(e.data)
    if (!labels[e.kind] || (scoped.value && data.toolCallId !== props.callId)) continue
    // Pair only adjacent records. Nested Writer evidence stays in its original position.
    const next = events[i + 1]
    const reply = next && isReply(e, next) ? next : undefined
    if (reply) i++
    const failed = (reply ?? e).kind.endsWith('_error') || (e.kind==='compaction' && data.status==='failed')
    let title = labels[e.kind]
    let subtitle = '', meta = ''
    if (e.kind === 'model_start') {
      title = callTitles[String(data.role)] ?? '模型调用'
      if (Number(data.attempt)>1) title+=' · 尝试 '+data.attempt
      if (typeof data.model === 'string' && data.model !== data.role) subtitle = modelShortName(data.model)
      if (reply && reply.at > e.at) meta = duration(e, reply)
    } else if (e.kind === 'compaction') {
      subtitle = reasonLabel(String(data.reason))
      if (typeof data.after === 'number') meta = String(data.before) + ' → ' + data.after + ' tok（估算）'
    } else if (e.kind.startsWith('tool_')) {
      if (reply) title = '工具调用'
      subtitle = props.turn.tools.find(t => t.id === data.toolCallId)?.verb ?? String(data.name ?? '')
    } else if (e.kind === 'writer_request' && Array.isArray(data.messages)) {
      meta = data.messages.length + ' 条'
    } else if (e.kind === 'writer_response' && !data.prefill) {
      title = '完整回包'
    }
    if (failed) meta = '失败'
    const reports=e.kind==='compaction' && Array.isArray(data.usage) ? data.usage :
      e.kind==='model_start' ? [object(reply?.data).usage] : e.kind==='model_response' ? [data.usage] : []
    const mock=data.provider==='mock' || data.mock===true || data.source==='demo'
    steps.push({ seq: e.seq, title, subtitle, meta, failed, reports, mock, events: reply ? [e, reply] : [e] })
  }
  return steps
})
const total=computed(()=>steps.value.flatMap(step=>step.reports))
function usageLine(reports:unknown[]) {
  return Object.entries(tokenUsage(reports)).map(([name,n])=>name+' '+n).join('　')
}
const selectedEvent = computed(() => {
  const step = steps.value.find(item => item.seq === opened.value)
  if (!step) return
  return step.events.find(e => e.seq === selectedSeq.value) ?? (step.failed ? step.events.at(-1) : step.events[0])
})
const lastReply = computed(() => {
  if (props.turn.status !== 'failed') return
  const events = props.turn.events
  const failed = object(events.at(-1)?.data)
  const response = events.slice(events.findLastIndex(e => e.kind === 'running') + 1)
    .findLast(e => e.kind === 'model_response' && (failed.modelResponseSeq === undefined || e.seq === failed.modelResponseSeq))
  if (!response) return
  const data = object(response.data)
  const content = Array.isArray(data.content) ? data.content.map(object) : []
  const text = content.filter(c => c.type === 'text').map(c => String(c.text ?? '')).join('\n').trim()
  const calls = content.filter(c => c.type === 'tool-call').map(c => String(c.toolName ?? '')).filter(Boolean)
  const summary = [text && (text.length > 480 ? text.slice(0, 480) + '…' : text), calls.length && '工具调用 ' + calls.join('、')]
    .filter(Boolean).join('\n')
  return { seq:response.seq, model:data.model, summary:summary || (content.some(c => c.type === 'reasoning')
    ? '仅返回推理片段，没有正文或工具调用。' : '空响应，没有正文或工具调用。') }
})
</script>
<template>
  <dialog
    ref="dialog"
    class="ask-debug"
    aria-labelledby="debug-title"
    @close="emit('close')"
    @keydown.esc.stop
  >
    <header class="debug-head">
      <AppIcon name="i-activity"/>
      <h2 id="debug-title" tabindex="-1" autofocus>调用调试</h2>
      <span>{{ turn.label }}</span>
      <button class="icon-action" aria-label="关闭调用调试" @click="dialog?.close()">
        <AppIcon name="i-close" />
      </button>
    </header>
    <div class="debug-body">
      <div class="debug-summary">
        <span class="debug-state" :data-s="turn.status">{{
          { done: '已提交', running: '执行中', failed: '失败', cancelled: '已停止' }[turn.status]
        }}</span>
        <span v-if="elapsed" class="elapsed">{{ elapsed }}</span>
        <span v-if="turn.origin" class="origin">{{ originLabel(turn.origin) }}</span>
      </div>
      <p v-if="turn.question" class="question">{{ turn.question }}</p>
      <section v-if="turn.status==='failed'" class="debug-sec">
        <div class="debug-sh"><h3>失败原因</h3></div>
        <pre class="failure">{{ turn.error || turn.failureLabel }}</pre>
        <template v-if="lastReply">
          <p class="meta">末次模型返回 · {{ lastReply.model || '模型' }} · #{{ lastReply.seq }}</p>
          <pre tabindex="0">{{ lastReply.summary }}</pre>
        </template>
        <StageAccordion v-if="turn.stack" class="debug-card" title="错误堆栈"><pre tabindex="0">{{ turn.stack }}</pre></StageAccordion>
      </section>
      <section v-if="steps.length || callId" class="debug-sec">
        <div class="debug-sh">
          <h3>{{ scoped ? '本次工具调用' : '执行过程' }}</h3>
          <button v-if="callId" class="scope text-action" @click="scoped=!scoped">
            {{ scoped?'查看整轮执行':'仅看此工具调用' }}<AppIcon name="i-chevron"/>
          </button>
        </div>
        <div v-if="total.length" class="usage">
          {{ steps.some(s=>s.mock)?'含模拟调用 · ':'' }}累计 {{ total.length }} 次　{{ usageLine(total) }}
          <small v-if="usageLine(total).includes('*')">* 仅计已报告的调用</small>
        </div>
        <div class="debug-list">
          <StageAccordion v-for="step in steps" :key="step.seq" class="debug-card" :class="{failed:step.failed}"
            :open="opened===step.seq" @update:open="on=>opened=on?step.seq:undefined"
            :title="step.title" :subtitle="step.subtitle" :meta="step.meta">
            <div v-if="selectedEvent" class="event-detail">
              <div class="meta">
                <div v-if="step.events.length>1" class="event-switch stage-segments" role="group" aria-label="调用详情">
                  <button v-for="event in step.events" :key="event.seq" :aria-pressed="event.seq===selectedEvent.seq"
                    @click="selectedSeq=event.seq">{{ labels[event.kind] }}</button>
                </div>
                <template v-else-if="selectedEvent.kind==='writer_request'">
                  {{ object(selectedEvent.data).protocol ?? 'Demo' }} · {{ object(selectedEvent.data).mergePolicy }}
                </template>
                <span>#{{ selectedEvent.seq }}</span>
              </div>
              <div v-if="step.reports.length" class="usage">{{ step.mock?'Mock · ':'' }}{{ usageLine(step.reports) }}</div>
              <template v-if="selectedEvent.kind==='writer_request' || (selectedEvent.seq===writerRequest?.seq && Array.isArray(object(selectedEvent.data).messages))">
                <p v-if="object(selectedEvent.data).roleMapping" class="meta">{{ object(selectedEvent.data).roleMapping }}</p>
                <pre tabindex="0" aria-label="最终 messages">{{ pretty(object(selectedEvent.data).messages) }}</pre>
              </template>
              <template v-else-if="selectedEvent.kind==='writer_response'">
                <template v-for="key in ['prefill','returnedText','fullRaw']" :key="key">
                  <p class="meta">{{ key }}</p>
                  <pre tabindex="0">{{ object(selectedEvent.data)[key] || '（空）' }}</pre>
                </template>
              </template>
              <pre v-else :key="selectedEvent.seq" tabindex="0">{{ pretty(selectedEvent.data) }}</pre>
            </div>
          </StageAccordion>
        </div>
      </section>
      <section v-if="turn.priorFailures?.length" class="debug-sec">
        <div class="debug-sh"><h3>此前的尝试</h3></div>
        <div class="debug-list">
          <StageAccordion v-for="(attempt,i) in turn.priorFailures" :key="attempt.id" class="debug-card" :title="'第 '+(i+1)+' 次 · '+attempt.label" @update:open="open=>open && detail(attempt.id)">
            <pre tabindex="0">{{ pretty(attempt.events) }}</pre>
          </StageAccordion>
        </div>
      </section>
      <StageAccordion class="debug-card raw-record" title="完整事件与原始请求"
        :meta="turn.events.length ? turn.events.length+' 条' : undefined">
        <p class="meta debug-id">executionId · {{ turn.id }}</p>
        <pre tabindex="0">{{ pretty(turn.events.length ? turn.events : turn.floor?.evidence) }}</pre>
      </StageAccordion>
    </div>
  </dialog>
</template>
<style scoped>
.usage {font:400 12px/20px var(--sans);font-variant-numeric:tabular-nums;color:var(--fg-2);margin:0 0 10px;overflow-wrap:anywhere}
.usage small {display:block;color:var(--fg-3)}
.ask-debug {
  width: min(640px, calc(100vw - 32px));
  max-width: none;
  max-height: min(820px, 82dvh);
  padding: 0;
  margin: 9dvh auto auto;
  color: var(--fg-2);
  background: var(--panel);
  border: 1px solid var(--line-2);
  border-radius: 13px;
  box-shadow: 0 18px 65px #0008;
}
.ask-debug[open] { display: flex; flex-direction: column; }
.ask-debug::backdrop { background: #090909a8; }
.debug-head, .debug-summary, .debug-sh, .debug-state {
  display: flex;
  align-items: center;
  gap: 10px;
}
.debug-head {
  flex: none;
  min-height: 54px;
  padding: 0 14px 0 20px;
  color: var(--fg-3);
  background: var(--topbar);
  border-bottom: 1px solid var(--line);
}
.debug-head h2 { flex: none; font: 500 15px/22px var(--sans); color: var(--fg); }
.debug-head span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 12px; }
.debug-head button, .scope, .origin { margin-left: auto; }
.debug-body {
  padding: 20px 20px 12px;
  overflow: auto;
  overscroll-behavior: contain;
  overflow-wrap: anywhere;
}
.debug-summary { flex-wrap: wrap; row-gap: 4px; font-size: 12px; color: var(--fg-3); }
.debug-state { gap: 7px; color: var(--fg-2); }
.debug-state::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: var(--fg-4); }
.debug-state[data-s=done]::before { background: #93ae9a; }
.debug-state[data-s=running]::before { background: var(--stage-marker); }
.debug-state[data-s=failed]::before { background: var(--err); }
.elapsed, .debug-id, .meta span { font: 400 11.5px/18px var(--mono); }
.question { margin: 8px 0 0; color: var(--fg); font-size: 14px; line-height: 1.6; white-space: pre-wrap; }
.debug-sec { margin-top: 21px; }
.debug-sh { min-height: 22px; margin-bottom: 8px; }
.debug-sh h3 { color: var(--fg-2); font: 500 13px/20px var(--sans); }
.debug-list { border: 1px solid var(--line); border-radius: 9px; overflow: hidden; }
.debug-list .debug-card { border: 0; border-radius: 0; }
.debug-list .debug-card + .debug-card { border-top: 1px solid var(--line); }
.debug-card :deep(.ui-accordion-trigger) { min-height: 40px; gap: 9px; padding-inline: 12px; }
.debug-card :deep(.row-subtitle) { margin-left: 12px; font-size: 12px; color: var(--fg-3); }
.debug-card :deep(.measure) { color: var(--fg-3); }
.debug-card :deep(.ui-accordion-trigger:focus-visible) { box-shadow: inset 0 0 0 1px var(--stage-marker); }
.debug-card.is-open :deep(.ui-accordion-trigger) { background: var(--selected); }
.raw-record { margin-top: 12px; background: transparent; }
.raw-record :deep(.accordion-title) { color: var(--fg-3); font-size: 12px; }
.raw-record :deep(.measure) { font-family: var(--sans); }
.meta { margin: 0; padding: 10px 14px 0; color: var(--fg-3); font-size: 12px; line-height: 20px; }
.event-detail > div.meta { display: flex; align-items: center; gap: 8px; }
.meta span { margin-left: auto; color: var(--fg-4); }
.event-switch { display: flex; gap: 4px; }
.event-switch button { padding: 2px 8px; border-radius: 5px; }
.debug-state[data-s=failed], .failure, .failed :deep(.measure) { color: var(--err); }
pre {
  padding: 10px 14px;
  margin: 0;
  background: var(--field);
  border-radius: 6px;
  font: 400 12px/1.65 var(--mono);
  max-height: min(320px, 42dvh);
  overflow: auto;
  overscroll-behavior: contain;
}
.debug-card pre { background: transparent; }
.failure { margin-bottom: 10px; }
@media (max-width: 520px) {
  .ask-debug { width: calc(100vw - 20px); margin-top: 5dvh; max-height: 90dvh; }
  .debug-head { padding: 0 9px 0 14px; gap: 8px; }
  .debug-body { padding: 14px 12px 8px; }
  .debug-summary { gap: 6px; }
  .debug-card :deep(.ui-accordion-trigger) { gap: 6px; padding-inline: 9px; }
  .debug-card :deep(.row-subtitle) { margin-left: 8px; }
}
</style>
