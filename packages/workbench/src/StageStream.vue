<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type {Identity} from '@koma/protocol'
import type {Archive} from './gm-context'
import StageMemory from './StageMemory.vue'
import AppIcon from './AppIcon.vue'
import PlayerMessage from './PlayerMessage.vue'
import PublicReplyView from './PublicReplyView.vue'
import StageRecapCard from './StageRecapCard.vue'
import StageSceneCluster from './StageSceneCluster.vue'
import StageWriterPage from './StageWriterPage.vue'
import type { SceneZone } from './zones'
import StageTimeline from './StageTimeline.vue'
import StageToolGroup from './StageToolGroup.vue'
import StageRecoveryActions from './StageRecoveryActions.vue'
import { compactGroups, type Turn, type Vocabulary } from './stream'
const props = defineProps<{
  scope?:Identity & {checkpointId:string}
  archives?:Archive[]
  checkpoints:{id:string}[]
  turns: Turn[]
  active: boolean
  branch: string
  vocabulary: Vocabulary
  allAnchors: boolean
  zones: Map<string,SceneZone>
  activeZoneId?: string
  inZone:boolean
  busy:boolean
  runningId?: string
  canConfigure:boolean
}>()
const emit = defineEmits<{ fork: [id: string]; debug: [id: string,callId?:string]; enter:[zoneId:string, turnId?:string]; detail:[id:string,face:'raw'|'context']; deck:[round:number];retry:[id:string,mode:'retry'|'resume'];reroll:[id:string];models:[] }>()
const zoneCard = (t:Turn)=>!props.inZone && t.zone ? props.zones.get(t.zone.zoneId) : undefined
const scroller = shallowRef<HTMLElement>(),
  content = shallowRef<HTMLElement>()
const expanded = ref(new Set<string>()),
  away = ref(false),
  currentTurn = ref<string | null>(null)
const visibleTurns = computed(() => props.turns.filter(t => {
  if (props.inZone && t.zone?.zoneTurn === 0 && t.status === 'done') return false
  return t.status !== 'done' || !!(zoneCard(t) || t.question || t.pages.length || t.outputs.length || t.floor?.presentation.recap || t.summary || t.tools.length)
}))
const touched = ref<string>()
function revealTouch(event:PointerEvent, id:string) {
  if (event.pointerType !== 'touch' || (event.target as Element).closest('button, summary, a') || window.getSelection()?.toString()) return
  touched.value = touched.value===id ? undefined : id
}
// Insert at the committed cut even when its action is hidden or has no narrative floor.
const memories=computed(()=>{
  const before=new Map<string,Archive[]>()
  if (props.inZone || !props.archives?.length) return before
  const depth=new Map(props.checkpoints.map((p,i)=>[p.id,i]))
  for (const archive of props.archives) {
    const cut=depth.get(archive.id)
    if (cut===undefined) continue
    const next=visibleTurns.value.find(t=>t.floor && (depth.get(t.floor.checkpointId) ?? Infinity)<cut)
    const key=next?.id ?? ''
    const prior=before.get(key) ?? []
    prior.push(archive)
    before.set(key,prior)
  }
  return before
})
const allGroups = computed(() => compactGroups(visibleTurns.value,new Set(memories.value.keys())))
const windowSize=20
const first=ref<number>()
const start=computed(()=>first.value ?? Math.max(0,allGroups.value.length-windowSize))
const groups=computed(()=>allGroups.value.slice(start.value,start.value+3*windowSize))
const hasNext=computed(()=>start.value+groups.value.length<allGroups.value.length)
function hold() {
  follow=false
  first.value=start.value
}
let shifting=false
async function shift(direction:number) {
  const el=scroller.value
  if (!el || shifting) return
  const next=Math.max(0,start.value+direction*windowSize)
  if (next===start.value || (direction>0 && !hasNext.value)) return
  const anchor=content.value?.querySelectorAll<HTMLElement>('.turn-group')[direction>0 ? windowSize : 0]
  if (!anchor) return
  const y=anchor.getBoundingClientRect().top
  shifting=true
  follow=false
  first.value=next
  await nextTick()
  el.scrollTop+=anchor.getBoundingClientRect().top-y
  placed=el.scrollTop
  shifting=false
  locate(el)
}
function position() {
  return {first:first.value,top:scroller.value?.scrollTop ?? 0}
}
async function restore(saved:ReturnType<typeof position>) {
  follow=false
  first.value=saved.first
  await nextTick()
  if (scroller.value) placed=scroller.value.scrollTop=saved.top
  wake()
}
function reading() {hold()}
const isOpening = (t:Turn) => props.inZone && (t.entry || props.vocabulary.execution.policies[t.action]?.entryAction)

function placeActionTip(event:Event) {
  const button=event.target instanceof Element ? event.target.closest<HTMLElement>('.icon-action') : null
  if (button && scroller.value) {
    const below=scroller.value.getBoundingClientRect().bottom-button.getBoundingClientRect().bottom
    button.toggleAttribute('data-tip-below', below >= 32)
  }
}

function toggle(id: string) {
  expanded.value.has(id) ? expanded.value.delete(id) : expanded.value.add(id)
}
// AskStream's independent viewport/content observation and tail-follow. User scroll owns the reading position.
let follow = true,
  frame = 0,
  placed = 0
const motion = matchMedia('(prefers-reduced-motion: reduce)')
const bottom = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight < 4
function locate(el: HTMLElement) {
  away.value = !bottom(el)
  const nodes = [...(content.value?.querySelectorAll<HTMLElement>('[data-turn-id]') ?? [])]
  const line = el.getBoundingClientRect().top + Math.min(48, el.clientHeight / 4)
  const node = away.value ? (nodes.findLast((n) => n.getBoundingClientRect().top <= line) ?? nodes[0]) : nodes.at(-1)
  currentTurn.value = node?.dataset.turnId ?? null
}
function step() {
  frame = 0
  const el = scroller.value
  if (!el || !props.active) return
  if (follow) {
    const gap = el.scrollHeight - el.clientHeight - el.scrollTop
    el.scrollTop += motion.matches || Math.abs(gap) < 2 ? gap : gap * 0.18
    placed = el.scrollTop
  }
  locate(el)
  if (follow && !bottom(el)) wake()
}
function wake() {
  if (props.active && !frame) frame = requestAnimationFrame(step)
}
function latest(instant = false) {
  first.value=undefined
  follow = true
  if (scroller.value && instant) placed = scroller.value.scrollTop = scroller.value.scrollHeight
  wake()
}
function wheel(e: WheelEvent) {
  if (e.deltaY < 0) {
    hold()
    if ((scroller.value?.scrollTop ?? 0)<48) void shift(-1)
  }
}
function scrolled() {
  const el = scroller.value
  if (!el || !props.active) return
  if (!shifting && el.scrollTop < placed-2) {
    hold()
    if (el.scrollTop<48) void shift(-1)
  } else if (bottom(el) && !shifting) {
    if (hasNext.value && !follow) void shift(1)
    else if (!hasNext.value) follow=true
  }
  placed = el.scrollTop
  wake()
}
async function jump(id: string) {
  follow = false
  const index=allGroups.value.findIndex(g=>g.items.some(t=>t.id===id))
  if (index<0) return
  if (index<start.value || index>=start.value+groups.value.length)
    first.value=Math.max(0,index-2)
  const group=allGroups.value[index]
  if (group && group.items.length > 1) expanded.value.add(group.id)
  await nextTick()
  const el = scroller.value,
    node = content.value?.querySelector<HTMLElement>('[data-turn-id="' + CSS.escape(id) + '"]')
  if (el && node) {
    placed = el.scrollTop = Math.max(0, el.scrollTop + node.getBoundingClientRect().top - el.getBoundingClientRect().top - 8)
    locate(el)
  }
}
defineExpose({jump, away, position, restore})
const resized = new ResizeObserver(wake)
onMounted(() => {
  if (scroller.value) resized.observe(scroller.value)
  if (content.value) resized.observe(content.value)
  latest(true)
})
onBeforeUnmount(() => {
  resized.disconnect()
  cancelAnimationFrame(frame)
})
watch(() => props.turns, () => {
  if (follow && hasNext.value) first.value=undefined
  wake()
}, { flush: 'post' })
watch(
  () => props.branch,
  () => {
    expanded.value.clear()
    latest(true)
  },
  { flush: 'post' },
)
watch(
  () => props.active,
  (on) => {
    if (on && follow) latest(true)
    else if (on) wake()
  },
  { flush: 'post' },
)
</script>
<template>
  <div class="ask-stream-area" role="region" :aria-label="inZone?'场景子区':'主区导演流'">
    <main
      ref="scroller"
      class="ask-stream"
      aria-label="观测轮次"
      tabindex="-1"
      @scroll.passive="scrolled"
      @wheel.passive="wheel"
    >
      <div ref="content" class="ask-stream-content">
        <div v-if="!visibleTurns.length && !memories.size" class="ask-empty">
          <AppIcon :name="inZone ? 'i-clapper' : 'i-messages'"/>
          <h2>{{ inZone ? '等待开场' : '暂无互动记录' }}</h2>
          <p v-if="!inZone">在游戏中发起对话，这里会同步回复和执行过程。</p>
        </div>
        <template v-for="g in groups" :key="g.id">
        <template v-if="scope">
          <StageMemory v-for="a in memories.get(g.id)" :key="a.id" :archive="a" :scope="scope" @reading="reading"/>
        </template>
        <div class="turn-group" :class="{'compact-group':!inZone && g.items[0].compact, 'compact-series':!inZone && g.items[0].compact && g.items.length>1}">
          <button
            v-if="g.items.length > 1"
            class="ask-history-toggle"
            :data-turn-id="expanded.has(g.id) ? undefined : g.id"
            :aria-expanded="expanded.has(g.id)"
            @click="toggle(g.id)"
          >
            <AppIcon name="i-chevron" />{{
              vocabulary.presets[g.items[0].compact!]?.label
            }}
            · {{ g.items.length }} 条
          </button>
          <template v-if="g.items.length === 1 || expanded.has(g.id)">
            <section
              v-for="t in g.items"
              :key="t.id"
              class="ask-turn"
              :data-status="t.status"
              :class="{'scene-event':!!zoneCard(t)}"
              :data-touched="touched===t.id || undefined"
              @pointerup="revealTouch($event,t.id)"
              :data-turn-id="t.id"
              :data-checkpoint-id="t.floor?.checkpointId"
              :aria-busy="t.id === runningId"
            >
              <PlayerMessage v-if="t.question && !isOpening(t)" :text="t.question" :origin="t.origin"/>
              <StageToolGroup :turn="t" :in-zone="inZone" :running="t.id === runningId" @interact="follow=false" @deck="round=>emit('deck',round)" @debug="call=>emit('debug',t.id,call)"/>
              <Transition name="stage-answer">
              <div v-if="t.floor || t.outputs.length || zoneCard(t) || t.status==='failed' || t.status==='cancelled'" class="turn-answer">
                <div class="reply-body">
                  <AppIcon v-if="t.compact && !inZone" class="reply-wave" name="i-wave"/>
                  <PublicReplyView v-for="(reply,i) in t.outputs.filter(o=>o.scope==='agent')" :key="i" :reply="reply"/>
                  <StageSceneCluster v-if="zoneCard(t)" :zone="zoneCard(t)!" :active="t.zone!.zoneId===activeZoneId" :speakers="vocabulary.speakers"
                    :busy="busy" :can-configure="canConfigure" @retry="(id,mode)=>emit('retry',id,mode)" @models="emit('models')"
                    @enter="id=>emit('enter',t.zone!.zoneId,id)" @interact="follow=false" @debug="(id,call)=>emit('debug',id,call)"/>
                  <template v-else>
                    <StageWriterPage v-for="page in t.pages" :key="page.toolCallId" :page="page" :speakers="vocabulary.speakers"/>
                    <template v-if="!t.pages.length">
                      <template v-for="(reply,i) in t.outputs.filter(o=>o.scope==='scene')" :key="i">
                        <p v-if="'json' in reply" class="historical">作品仅留存了解析结果，可在执行记录中查看。</p>
                        <PublicReplyView v-else :reply="reply"/>
                      </template>
                    </template>
                  </template>
                  <StageRecapCard v-if="!zoneCard(t) && t.floor?.presentation.recap" :execution-id="t.id" :has-source="t.floor.presentation.hasRecapSource" :label="t.label"
                    :recap="t.floor.presentation.recapView ?? t.floor.presentation.recap" :source="t.floor.presentation.recapSource"
                    :applied="t.floor.presentation.appliedChanges"
                    :rule-error="t.floor.presentation.recapRuleError"/>
                  <div v-else-if="t.summary" class="delivery">
                    <strong>{{ t.label }}</strong>
                    <p v-for="(line, i) in t.summary" :key="i">{{ line }}</p>
                  </div>
                  <StageRecoveryActions v-if="t.status==='failed' || t.status==='cancelled'" :turn="t" :busy="busy" :can-configure="canConfigure"
                    @retry="(id,mode)=>emit('retry',id,mode)" @models="emit('models')" @debug="id=>emit('debug',id)"/>
                </div>
                <footer v-if="!zoneCard(t) && (t.floor || (t.status==='done' && t.outputs.length))" class="ask-a-acts" aria-label="本轮操作" @pointerover="placeActionTip" @focusin="placeActionTip">
                  <button v-if="t.canReroll" class="icon-action" :aria-label="t.canRegenerate ? '重新生成第一幕' : '重演本轮'" :data-tip="t.canRegenerate ? '重新生成第一幕 · 成功后替换' : '重演本轮 · 成功后替换'" :disabled="busy" @click="emit('reroll',t.id)"><AppIcon name="i-reset"/></button>
                  <button v-if="t.pages.length" class="icon-action" aria-label="查看模型原文" data-tip="查看模型原文" @click="emit('detail',t.id,'raw')"><AppIcon name="i-code"/></button>
                  <button v-if="t.pages.length || t.events.some(e=>e.kind==='model_start')" class="icon-action" aria-label="查看本轮上下文" data-tip="查看本轮上下文" @click="emit('detail',t.id,'context')"><AppIcon name="i-layers"/></button>
                  <button v-if="allAnchors && t.entry?.canFork && t.entry.floor" class="icon-action" aria-label="从入场处分叉" data-tip="从入场处分叉" @click="emit('fork',t.entry.floor.checkpointId)"><AppIcon name="i-enter"/></button>
                  <button v-if="t.floor && t.canFork && (inZone || t.featured || allAnchors)" class="icon-action" aria-label="从此处分叉" data-tip="从此处分叉" @click="emit('fork',t.floor.checkpointId)"><AppIcon name="i-branch"/></button>
                  <button class="icon-action" aria-label="执行审计记录" data-tip="执行审计记录" @click="emit('debug',t.id)"><AppIcon name="i-activity"/></button>
                </footer>
              </div>
              </Transition>
            </section>
          </template>
        </div>
        </template>
        <template v-if="scope && !hasNext">
          <StageMemory v-for="a in memories.get('')" :key="a.id" :archive="a" :scope="scope" @reading="reading"/>
        </template>
        <slot v-if="!inZone && !hasNext" name="compaction"/>
      </div>
    </main>
    <StageTimeline
      v-if="active && visibleTurns.length >= 3"
      :turns="visibleTurns"
      :current="currentTurn"
      :in-zone="inZone"
      @select="jump"
    />
    <button
      v-if="active && away"
      class="ask-latest"
      aria-label="回到最近"
      @click="latest()"
    >
      <AppIcon name="i-down" />
    </button>
  </div>
</template>
<style scoped>
.ask-stream-area {
  position: relative;
  display: flex;
  flex: 1;
  min-height: 0;
}
.ask-stream {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  overflow-anchor: none;
  padding: 22px var(--ask-reading-inset, 20px) 16px;
  scrollbar-width: none;
  color: var(--fg-2);
  font: var(--fw-regular) 13px/1.72 var(--sans);
  outline: none;
}
.ask-stream-content {
  position: relative;
  display: flow-root;
  overflow-wrap: anywhere;
  min-height: 100%;
  padding-bottom: 12px;
}
.ask-stream-content:has(> .ask-empty) {
  display: grid;
  place-items: center;
  padding-bottom: clamp(0px, 10vh, 96px);
}
.ask-history-toggle {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  min-height: 32px;
  margin: 10px 0 20px;
  color: var(--fg-3);
  font-size: 12px;
}
.ask-history-toggle .ico {
  --ico: var(--ico-sm);
}
.ask-history-toggle[aria-expanded=true] .ico {transform:rotate(90deg)}
.ask-history-toggle:hover {
  color: var(--fg);
}
.ask-latest {
  position: absolute;
  z-index: 2;
  bottom: 10px;
  left: 50%;
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  color: var(--fg-2);
  background: var(--ask-glass, var(--glass-bg));
  border: 1px solid var(--line-2);
  border-radius: 50%;
  box-shadow: var(--sh-1);
  transform: translateX(-50%);
}
.ask-latest .ico {
  --ico: var(--ico-md);
}
.ask-latest:hover {
  color: var(--fg);
  background: var(--ask-hover, var(--hover));
}
.ask-stream::-webkit-scrollbar {
  display: none;
}
.ask-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  color: var(--fg-3);
  font-size: 12px;
  text-align: center;
  text-wrap: balance;
}
.ask-empty .ico {
  --ico: 24px;
  padding: 10px;
  box-sizing: content-box;
  margin-bottom: 7px;
  color: var(--fg-2);
  background: var(--raised);
  border-radius: 14px;
}
.ask-empty h2 {
  color: var(--fg);
  font: 500 15px/22px var(--sans);
}
.turn-group+.turn-group,.turn-group .ask-turn+.ask-turn {margin-top:24px}
.turn-group:not(.compact-group):has(.ask-a-acts) + :is(.turn-group, .ask-memory) {margin-top:30px}
.ask-turn {min-width:0}
.player-message+.turn-process,.player-message+.turn-answer {margin-top:15px}
.turn-process+.turn-answer {margin-top:12px}
.scene-event>.player-message+.turn-process,.scene-event>.player-message+.turn-answer,.scene-event>.turn-process+.turn-answer {margin-top:9px}
.turn-answer {position:relative;min-width:0}
.reply-body>*+* {margin-top:11px}
.ask-a-acts {position:absolute;top:100%;left:0;z-index:1;display:flex;align-items:center;gap:4px;max-width:100%;border-radius:6px;pointer-events:none}
.ask-a-acts:focus-within,.ask-turn[data-touched] .ask-a-acts {background:var(--panel)}
@media(hover:hover){.ask-turn:hover .ask-a-acts{background:var(--panel)}}
.compact-group .turn-answer {display:grid;grid-template-columns:minmax(0,1fr);align-items:center;padding:10px 14px;min-height:43px;border:1px solid var(--line);border-radius:10px;background:var(--topbar)}
.compact-group .reply-body {display:block;padding-left:25px;position:relative}
.reply-wave {position:absolute;left:0;top:4px;color:var(--fg-3);--ico:14px}
.reply-wave + * {margin-top:0}
.compact-series {border:1px solid var(--line);border-radius:10px;background:var(--topbar);padding-inline:14px}
.compact-series .ask-turn {padding-block:13px}
.compact-series .ask-turn+.ask-turn {margin-top:0;border-top:1px solid #343434}
.compact-series .turn-answer {border:0;padding:0;background:none;min-height:26px}
.compact-series .ask-history-toggle {margin:0;justify-content:flex-start;min-height:40px}
.compact-series .ask-history-toggle[aria-expanded=true] {border-bottom:1px solid #343434}
.ask-a-acts .icon-action {--action-size:26px;opacity:0;pointer-events:none}
.ask-turn:has(:focus-visible) .icon-action,.ask-a-acts:focus-within .icon-action,.ask-turn[data-touched] .icon-action {opacity:1;pointer-events:auto}
@media (hover:hover) { .ask-turn:hover .ask-a-acts .icon-action {opacity:1;pointer-events:auto} }

.delivery strong {
  color: var(--fg);
  font-weight: 550;
}
.delivery small {color:var(--fg-3)}
@media (prefers-reduced-motion: no-preference) {
  .ask-turn[aria-busy=true] > .player-message,
  .stage-answer-enter-active,
  .ask-latest { animation: stage-reveal var(--t3) var(--e); }
  .ask-history-toggle .ico {transition:transform var(--t2) var(--e)}
  .ask-a-acts .icon-action {transition-property: opacity, background-color, color}
}
</style>
