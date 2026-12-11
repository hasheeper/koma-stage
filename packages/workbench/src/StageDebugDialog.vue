<script setup lang="ts">
import { computed, ref, onMounted } from 'vue'
import { originLabel } from './public-output'
import AppIcon from './AppIcon.vue'
import StageAccordion from './shared/ui/StageAccordion.vue'
import { object, pretty, type Turn } from './stream'
import { writerRequests } from './writer-evidence'
const props = defineProps<{ turn: Turn; callId?:string }>(),
  emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>()
onMounted(() => dialog.value?.showModal())
const scoped=ref(!!props.callId)
const opened=ref<number>()
const marks = computed(() =>
  props.turn.events.filter((e) =>
    ['writer_request','writer_response','model_start','model_response','model_error','format_error','tool_call','tool_result','tool_error'].includes(e.kind) && (!scoped.value || object(e.data).toolCallId===props.callId),
  ),
)
const callPage=props.turn.pages.find(p=>p.toolCallId===props.callId)
const writerRequest=props.callId ? writerRequests(props.turn,callPage ?? {toolCallId:props.callId},'writer')[0] : undefined
opened.value=writerRequest?.seq
const elapsed = computed(() => {
  const a = props.turn.events.at(0),
    b = props.turn.events.at(-1)
  return a && b ? ((b.at - a.at) / 1000).toFixed(2) + ' s' : '—'
})
const labels: Record<string, string> = {
  writer_request:'送入 SDK 的消息', writer_response:'预填与完整回包', tool_call:'工具入参', tool_result:'工具结果',
  model_start: '模型调用',
  model_response: 'Raw',
  model_error: '供应商错误',
  format_error: '格式校验',
  tool_error: '工具异常',
}
const roles: Record<string, string> = { gm: '导演', writer: '文笔', repair: '格式修复' }
const modelNames = computed(() =>
  [...new Set(marks.value.map((e) => object(e.data).model).filter(Boolean))].join(' / '),
)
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
      <div>
        <small>{{ turn.label }}</small>
        <h2 id="debug-title">调用调试</h2>
      </div>
      <button class="ibtn" aria-label="关闭调用调试" @click="dialog?.close()">
        <AppIcon name="i-close" />
      </button>
    </header>
    <div class="debug-body">
      <div class="debug-summary">
        <span class="debug-pill" :data-s="turn.status">{{
          { done: '已提交', running: '执行中', failed: '失败', cancelled: '已停止' }[turn.status]
        }}</span
        ><span>{{ elapsed }}</span
        ><span>{{ modelNames || '确定性执行' }}</span>
      </div>
      <p v-if="turn.origin">{{ originLabel(turn.origin) }} · {{ turn.question }}</p>
      <p class="debug-id">executionId · {{ turn.id }}</p>
      <section v-if="turn.status==='failed'" class="debug-sec">
        <div class="debug-sh"><h3>失败原因</h3></div>
        <pre class="failure">{{ turn.error || turn.failureLabel }}</pre>
        <template v-if="lastReply">
          <p class="meta">末次模型返回 · {{ lastReply.model || '模型' }} · #{{ lastReply.seq }}</p>
          <pre tabindex="0">{{ lastReply.summary }}</pre>
        </template>
        <StageAccordion v-if="turn.stack" class="debug-card" title="错误堆栈"><pre tabindex="0">{{ turn.stack }}</pre></StageAccordion>
      </section>
      <button v-if="callId" class="scope" @click="scoped=!scoped">{{ scoped?'查看整轮执行':'仅看此工具调用' }}</button>
      <section class="debug-sec">
        <div class="debug-sh">
          <h3>执行证据</h3>
          <span class="debug-sh-n">{{ turn.events.length }}</span>
        </div>
        <StageAccordion v-for="e in marks" :key="e.seq" class="debug-card" :open="opened===e.seq" @update:open="on=>opened=on?e.seq:undefined" :title="[labels[e.kind],object(e.data).model].filter(Boolean).join(' · ')" :tag="roles[String(object(e.data).role)]" :meta="'#'+e.seq">
          <template v-if="e.kind==='writer_request' || (e.kind==='model_start' && e.seq===writerRequest?.seq && Array.isArray(object(e.data).messages))">
            <p v-if="e.kind==='writer_request'" class="meta">{{ object(e.data).protocol ?? 'Demo' }} · {{ object(e.data).mergePolicy }}</p>
            <p v-if="object(e.data).roleMapping" class="meta">{{ object(e.data).roleMapping }}</p>
            <pre tabindex="0" aria-label="最终 messages">{{ pretty(object(e.data).messages) }}</pre>
          </template>
          <template v-else-if="e.kind==='writer_response'">
            <template v-for="key in ['prefill','returnedText','fullRaw']" :key="key"><p class="meta">{{ key }}</p><pre tabindex="0">{{ object(e.data)[key] || '（空）' }}</pre></template>
          </template>
          <pre v-else tabindex="0">{{ pretty(e.data) }}</pre>
        </StageAccordion>
        <StageAccordion class="debug-card" title="完整事件与原始请求"><pre tabindex="0">{{ pretty(turn.events.length ? turn.events : turn.floor?.evidence) }}</pre></StageAccordion>
      </section>
      <section v-if="turn.priorFailures?.length" class="debug-sec">
        <div class="debug-sh"><h3>此前的尝试</h3></div>
        <StageAccordion v-for="(attempt,i) in turn.priorFailures" :key="attempt.id" class="debug-card" :title="'第 '+(i+1)+' 次 · '+attempt.label">
          <pre tabindex="0">{{ pretty(attempt.events) }}</pre>
        </StageAccordion>
      </section>
    </div>
  </dialog>
</template>
<style scoped>
.ask-debug {
  width: min(720px, calc(100vw - 32px));
  height: min(820px, calc(100dvh - 32px));
  max-height: none;
  padding: 0;
  color: var(--fg-2);
  background: var(--panel);
  border: 1px solid var(--line-2);
  border-radius: 14px;
  box-shadow: 0 18px 65px #0008;
}
.ask-debug[open] {
  display: flex;
  flex-direction: column;
}
.ask-debug::backdrop {
  background: #090909a8;
}
.debug-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 20px;
  border-bottom: 1px solid var(--line);
}
.debug-head small,
.debug-id {
  color: var(--fg-3);
  font-size: 11px;
}
.debug-head h2 {
  font-size: 17px;
  color: var(--fg);
  margin-top: 4px;
}
.debug-body {
  flex: 1;
  min-height: 0;
  padding: 16px 20px 20px;
  overflow: auto;
  overscroll-behavior: contain;
}
.debug-summary {
  display: flex;
  gap: 10px;
  align-items: center;
  font-size: 12px;
}
.debug-id {
  font-family: var(--mono);
  margin-top: 8px;
  overflow-wrap: anywhere;
}
.scope,.meta{font:400 12px/20px var(--sans);color:#aaa}.meta{margin:0;padding:6px 12px}.scope{margin-top:8px}
.debug-card { margin:6px 0; }
.debug-card pre {margin:0;max-height:min(320px,44dvh);overflow:auto;overscroll-behavior:contain;background:transparent}
.debug-sec {
  margin-top: 20px;
}
.debug-sh {
  display: flex;
  gap: 8px;
  align-items: center;
  margin: 0 2px 8px;
}
.debug-sh h3 {
  color: var(--fg);
  font-size: 13px;
}
.debug-sh-n {
  color: var(--fg-3);
  font: 11px var(--mono);
}
.debug-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 20px;
  padding: 0 8px;
  border-radius: 999px;
  background: #303030;
  font-size: 11px;
}
.debug-pill::before {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}
.debug-pill[data-s='failed'],
.failure {
  color: var(--err);
}
pre {
  padding: 10px 12px;
  background: var(--canvas);
  border-radius: 6px;
  line-height: 1.55;
}
</style>
