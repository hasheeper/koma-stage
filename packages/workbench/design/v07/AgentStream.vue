<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import AskTimeline from 'ask-src/ask/AskTimeline.vue'
import AskToolGroup from 'ask-src/ask/AskToolGroup.vue'
import AskEdit from 'ask-src/ask/AskEdit.vue'
import Icon from 'ask-src/shared/AppIcon.vue'
import { copyText } from 'ask-src/shared/files.ts'
import PlayerOriginLine from '../../src/PlayerOriginLine.vue'
import TurnOutputs from '../../src/TurnOutputs.vue'
import SceneReaderLayout from '../../src/SceneReaderLayout.vue'
import {originLabel} from '../../src/public-output'
import ReviewPassage from './ReviewPassage.vue'
import type { AgentTurn, ReadingEntry } from './agent-turn'
import { triggerIcons, triggerLabels, triggerText } from './model'

const props = defineProps<{ entries: ReadingEntry[]; live: AgentTurn | null; active: boolean; canManage: boolean }>()
const emit = defineEmits<{ audit: [id: number]; retry: []; fork: [id: number]; save: [text: string]; copyError: [] }>()
const entries = computed<ReadingEntry[]>(() => props.live
  ? [...props.entries, {type: 'turn', id: props.live.id, turn: props.live}] : props.entries)
const turns = computed(() => entries.value.flatMap(entry => entry.type === 'turn' ? [entry.turn] : []))
const timeline = computed(() => turns.value.map(turn => ({
  ...turn, question: (originLabel(turn.trigger.origin) || triggerLabels[turn.trigger.kind]) + ' · ' + triggerText(turn.trigger),
})))
const recent = ref(10)
const boundary=computed(()=>entries.value.findIndex(entry=>entry.type==='note'))
const inherited=computed(()=>entries.value.slice(0,Math.max(0,boundary.value)).filter(entry=>entry.type==='turn'))
// Open a checkpoint review at the current branch. A reader already browsing a room
// keeps their own disclosure state when the settlement arrives.
const folded=ref(Boolean(props.live?.processing || props.entries.some(e=>e.type==='turn' && e.turn.review)))
const first = computed(() => turns.value[Math.max(0, turns.value.length - recent.value)]?.id)
const visible = computed(() => {
  const at=turns.value.length <= recent.value ? 0 : entries.value.findIndex(entry=>entry.id===first.value)
  const start=entries.value[at-1]?.type==='note'?at-1:at
  return entries.value.slice(Math.max(start,folded.value?boundary.value:0))
})
const region = shallowRef<HTMLElement>()
const content = shallowRef<HTMLElement>()
const current = ref<number | null>(null)
const away = ref(false)
const editing = ref<number | null>(null)
const revealed = ref<number | null>(null)
const copied = ref('')
let copyTimer: number | undefined
async function copy(key: string, value: string) {
  try {
    await copyText(value)
    copied.value = key
    clearTimeout(copyTimer)
    copyTimer = window.setTimeout(() => { copied.value = '' }, 1500)
  } catch { emit('copyError') }
}
const answer = (turn: AgentTurn) => turn.items.map(item => item.text).join('\n\n')
async function retry(id: number) {
  emit('retry')
  await nextTick()
  content.value?.querySelector<HTMLButtonElement>('[data-turn-id="' + id + '"] .ask-tools-line')?.focus({preventScroll:true})
}

// ASK's follow-tail and return-to-recent behavior. Opening evidence or editing a
// previous turn hands scrolling to the reader, including when a later turn arrives.
let follow = true, frame = 0, lastScroll = 0
const bottom = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight < 4
function measure() {
  frame = 0
  const el = region.value
  if (!el || !props.active) return
  if (follow && editing.value === null) el.scrollTop = el.scrollHeight
  lastScroll = el.scrollTop
  away.value = !bottom(el)
  const nodes = Array.from(content.value?.querySelectorAll<HTMLElement>('[data-turn-id]') ?? [])
  const currentNode = away.value
    ? nodes.findLast(node => node.offsetTop <= el.scrollTop + Math.min(48, el.clientHeight / 4)) ?? nodes[0]
    : nodes.at(-1)
  current.value = currentNode ? Number(currentNode.dataset.turnId) : null
}
function wake() { if (!frame) frame = requestAnimationFrame(measure) }
function scroll() {
  const el = region.value
  if (!el) return
  if (bottom(el)) follow = true
  else if (el.scrollTop < lastScroll - 1) follow = false
  lastScroll = el.scrollTop
  wake()
}
function inspect(event: MouseEvent) {
  const target = event.target
  if (target instanceof Element && target.closest('.ask-tools-line, .memory-head, .public-reply button, .ask-act, .audit-link')) follow = false
}
function latest() {
  follow = true
  region.value?.focus({preventScroll:true})
  wake()
}
async function jump(id: number) {
  follow = false
  const index = turns.value.findIndex(turn => turn.id === id)
  if (index < 0) return
  if(inherited.value.some(entry=>entry.id===id))folded.value=false
  recent.value = Math.max(recent.value, turns.value.length - index)
  await nextTick()
  const node = content.value?.querySelector<HTMLElement>('[data-turn-id="' + id + '"]')
  if (region.value && node) region.value.scrollTop = Math.max(0, node.offsetTop - 8)
  wake()
}
async function toggleInherited(){
  follow=false
  if(folded.value && inherited.value[0]){
    await jump(inherited.value[0].id)
  }else{
    folded.value=true
    await nextTick()
    content.value?.querySelector<HTMLElement>('.ask-note')?.scrollIntoView({block:'nearest'})
    wake()
  }
}
function revealEarlier() {
  const oldest = Math.max(0, turns.value.length - recent.value - 10)
  void jump(turns.value[oldest].id)
}
const resize = new ResizeObserver(wake)
onMounted(() => {
  if (region.value) resize.observe(region.value)
  if (content.value) resize.observe(content.value)
  measure()
})
watch(() => [entries.value, props.active], wake, {flush: 'post'})
watch(() => props.live?.id, id => { if (id !== undefined) editing.value = null })
onBeforeUnmount(() => { resize.disconnect(); cancelAnimationFrame(frame); clearTimeout(copyTimer) })
</script>

<template>
  <SceneReaderLayout :active="active" scope-key="preview" v-slot="{ open }">
  <div class="ask-stream-area">
    <span class="announce" role="status">{{ turns.find(turn => turn.status === 'running')?.progress }}</span>
    <div ref="region" class="ask-stream" tabindex="-1" role="region" aria-label="Agent 对话记录" @scroll.passive="scroll"
      @wheel.passive="($event.deltaY < 0) && (follow = false)" @click.capture="inspect">
      <div ref="content" class="ask-stream-content">
        <button v-if="turns.length > recent" class="history-toggle" @click="revealEarlier">查看更早轮次</button>
        <button v-else-if="recent > 10" class="history-toggle" @click="recent = 10; latest()">收起较早轮次</button>
        <template v-for="entry in visible" :key="entry.id">
          <button v-if="entry.type === 'note'" type="button" class="ask-note" :aria-expanded="!folded" aria-label="继承的分支记录" @click="toggleInherited">
            <Icon name="i-branch"/>{{ entry.text }}<span>{{ inherited.length }} 轮</span><Icon name="i-chevron" class="branch-chevron"/>
          </button>
          <section v-else class="ask-turn" :data-turn-id="entry.id" :data-status="entry.turn.status" :aria-busy="entry.turn.status === 'running' || undefined">
            <PlayerOriginLine :id="'source-'+entry.id" :origin="entry.turn.trigger.origin" />
            <AskEdit v-if="editing === entry.id && entry.turn.trigger.kind === 'input'" :id="entry.id" :question="entry.turn.trigger.text" :has-attachments="false" @cancel="editing = null"/>
            <div v-else-if="entry.turn.trigger.kind === 'input'" class="ask-u" data-origin="input" role="group" aria-label="玩家输入" :aria-describedby="'source-'+entry.id" :class="{revealed:revealed === entry.id}">
              <div v-if="entry.turn.status !== 'running'" class="ask-acts ask-q-acts">
                <button class="ask-act" aria-label="复制提问" title="复制提问" @click="copy('q'+entry.id, entry.turn.trigger.text)"><Icon :name="copied === 'q'+entry.id ? 'i-check' : 'i-copy'"/></button>
                <button v-if="entry.turn.status === 'done' && !entry.turn.readOnly" class="ask-act" aria-label="编辑提问" title="编辑提问" :disabled="!canManage" @click="editing = entry.id"><Icon name="i-edit"/></button>
              </div>
              <p class="ask-q" @click="revealed = revealed === entry.id ? null : entry.id">{{ entry.turn.trigger.text }}</p>
            </div>
            <div v-else-if="entry.turn.trigger.kind === 'action'" class="player-choice" data-origin="action" role="group" aria-label="玩家行动" :aria-describedby="'source-'+entry.id">
              <div class="choice-content">
                <span class="choice-title">{{ entry.turn.trigger.text }}</span>
                <span v-if="entry.turn.trigger.detail" class="choice-detail">{{ entry.turn.trigger.detail }}</span>
              </div>
              <span class="choice-state"><Icon name="i-check"/>已选</span>
            </div>
            <div v-else-if="!entry.turn.review && !entry.turn.processing" class="system-event" data-origin="system" role="group" aria-label="系统记录">
              <Icon :name="triggerIcons.system"/>{{ entry.turn.trigger.text }}
            </div>

            <ReviewPassage v-if="entry.turn.review || entry.turn.processing" :review="entry.turn.review" :processing="entry.turn.processing" :time="entry.turn.time" :location="entry.turn.location">
              <AskToolGroup :rows="entry.turn.tools" :label="entry.turn.progress"/>
            </ReviewPassage>
            <AskToolGroup v-else-if="entry.turn.tools.length" :rows="entry.turn.tools" :label="entry.turn.progress"/>
            <TurnOutputs :outputs="entry.turn.outputs" :title="entry.turn.title ?? entry.turn.trigger.text" @open="(...args) => { follow = false; open(...args) }" />
            <div v-if="entry.turn.failure" class="ask-fail">
              <div class="failure-line"><Icon name="i-alert"/><strong>{{ entry.turn.failure.message }}</strong>
                <button class="retry" :disabled="!canManage" @click="retry(entry.id)">重试</button></div>
              <button class="audit-link" :aria-label="'查看执行记录 '+entry.turn.failure.executionId" @click="emit('audit', entry.id)">
                查看执行记录 <span>{{ entry.turn.failure.executionId }}</span><Icon name="i-chevron"/>
              </button>
            </div>
            <div v-if="entry.turn.status === 'done'" class="ask-acts ask-a-acts">
              <button v-if="entry.turn.items.length" class="ask-act" aria-label="复制回答" title="复制回答" @click="copy('a'+entry.id, answer(entry.turn))"><Icon :name="copied === 'a'+entry.id ? 'i-check' : 'i-copy'"/></button>
              <button v-if="!entry.turn.readOnly" class="ask-act" aria-label="从此处分支" title="从此处分支" :disabled="!canManage" @click="emit('fork', entry.id)"><Icon name="i-branch"/></button>
              <button v-if="entry.turn.items.length" class="ask-act" aria-label="保存为备忘录" title="保存为备忘录" @click="emit('save', answer(entry.turn))"><Icon name="i-download"/></button>
              <button v-if="entry.turn.items.length" class="ask-act" aria-label="查看本轮调用" title="查看本轮调用" @click="emit('audit', entry.id)"><Icon name="i-layers"/></button>
            </div>
          </section>
        </template>
      </div>
    </div>
    <AskTimeline v-if="active && turns.length >= 3" :turns="timeline" :current="current" @select="jump"/>
    <button v-if="active && away" class="ask-latest" aria-label="回到最近" title="回到最近" @click="latest"><Icon name="i-down"/></button>
  </div>
  </SceneReaderLayout>
</template>

<style scoped>
.ask-stream-area { position: relative; display: flex; flex: 1; min-height: 0; }
.ask-stream { flex: 1; min-width: 0; min-height: 0; overflow: auto; overscroll-behavior: contain; overflow-anchor: none; scrollbar-width: none; padding: 16px; outline: none;
  color: #d0d0d0; font: 400 var(--reading-size)/22px var(--sans); }
.ask-stream-content { position: relative; display: flow-root; min-height: 100%; }
.announce { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.ask-turn { display: flex; flex-direction: column; align-items: stretch; min-width: 0; }
.ask-turn + .ask-turn { margin-top: 24px; }
.ask-turn:has(> .ask-a-acts) + .ask-turn { margin-top: 7px; }
.ask-u { display: flex; align-items: center; justify-content: flex-end; gap: 4px; }
.ask-q { background: var(--input-well); border-radius: 14px 14px 4px 14px; margin: 0; padding: 7px 13px; max-width: 87%;
  white-space: pre-wrap; overflow-wrap: anywhere; color: var(--input-ink); font-size: var(--reading-size); line-height: 22px; }
/* RP list selection as a read-only receipt. The check records the player's choice,
   even while the Agent is still working on its outcome. */
.player-choice { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) auto;
  align-items: start; column-gap: 12px; min-height: 32px; padding: 6px 12px;
  border-radius: var(--ui-radius-xs); background: var(--ui-bg-row-selected); }
.player-choice::before { content: ""; position: absolute; inset: 7px auto 7px 0; width: 2px;
  border-radius: 2px; background: var(--ui-selection-indicator); }
.choice-content { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 10px; min-width: 0; }
.choice-title { color: var(--ui-text-field); font: 500 var(--reading-size)/22px var(--sans); overflow-wrap: anywhere; }
.choice-detail { color: var(--ui-text-soft); font: 400 var(--meta-size)/20px var(--sans); overflow-wrap: anywhere; }
.choice-state { display: inline-flex; gap: 4px; align-items: center; color: var(--ui-text-soft);
  font: 400 var(--meta-size)/22px var(--sans); white-space: nowrap; }
.choice-state .ico, .system-event .ico { --ico: 13px; flex: none; }
.system-event { display: flex; align-items: center; gap: 8px; color: var(--ui-text-soft); font-size: var(--meta-size); }
.ask-acts { display: flex; align-items: center; gap: 2px; }
.ask-act { display: inline-grid; place-items: center; width: 24px; height: 23px; border-radius: 4px; color: #a6a6a6; opacity: 0; pointer-events: none; }
.ask-act .ico { --ico: 13px; }
.ask-act:focus-visible, .ask-acts:focus-within .ask-act, .ask-u:hover .ask-act, .ask-u.revealed .ask-act,
.ask-turn:hover .ask-a-acts .ask-act { opacity: 1; pointer-events: auto; }
.ask-act:hover, .retry:hover, .audit-link:hover { color: var(--fg); background: var(--ask-hover, var(--hover)); }
.ask-a-acts { align-self: flex-start; margin: 1px 0 0 -4px; }
.ask-a-acts .ask-act { pointer-events: auto; }
.ask-turn > :deep(.ask-tool-group) { margin-top: 8px; }
.ask-stream :deep(.ask-tools-line) { font-size: var(--meta-size); line-height: 22px; color: var(--ui-text-soft); }
.ask-stream :deep(.ask-tool-head) { display: grid; grid-template-columns: 13px auto minmax(0, 1fr); gap: 0 6px; align-items: center; }
.ask-stream :deep(.ask-tool-stat) { grid-column: 2 / -1; margin: 0 0 3px; line-height: 1.6; white-space: normal; overflow-wrap: anywhere; color: #b2b2b2; }
.ask-note { display: flex; align-items: center; gap: 7px; width: fit-content; max-width: 100%; min-height: 28px; margin: 18px 0 12px; text-align: left; font-size: var(--meta-size); color: var(--ui-text-soft); }
.ask-note:first-child { margin-top: 0; }
.ask-note:hover { color: var(--fg-2); }
.ask-note span { font-variant-numeric: tabular-nums; }
.ask-note .branch-chevron { transition: transform var(--t1) var(--e); }
.ask-note[aria-expanded="true"] .branch-chevron { transform: rotate(90deg); }
.ask-note .ico, .audit-link .ico { --ico: 12px; }
.ask-fail { margin: 7px 0 0; padding-left: 10px; border-inline-start: 2px solid var(--error-line); }
.failure-line { display: flex; align-items: center; gap: 6px; min-height: 24px; }
.failure-line > .ico { --ico: 13px; color: var(--error-ink); }
.failure-line strong { color: var(--error-ink); font-weight: 500; }
.retry, .audit-link { display: inline-flex; align-items: center; gap: 5px; color: #b6b6b6; border-radius: 4px; }
.retry { padding: 1px 7px; margin-inline-start: 3px; background: #282828; font: 500 var(--meta-size)/20px var(--sans); }
.audit-link { padding: 2px 0; font: 400 var(--meta-size)/20px var(--sans); color: #a6a6a6; }
.audit-link span { font-family: var(--mono); }
.ask-latest { position: absolute; right: 12px; bottom: 12px; display: grid; place-items: center; width: 29px; height: 29px; border: 1px solid #454545; border-radius: 50%; color: var(--fg); background: #262626; }
.ask-latest .ico { --ico: 15px; }
.history-toggle { display: block; margin: 0 auto 14px; padding: 5px; font-size: var(--meta-size); color: var(--fg-3); }
@media (hover: none) { .ask-a-acts .ask-act { opacity: 1; pointer-events: auto; } .ask-act { min-width: 28px; min-height: 27px; } }
</style>
