<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import type { Recap } from '@koma/protocol'
import AppIcon from './AppIcon.vue'
import AskMarkdown from './AskMarkdown.vue'
import type { AppliedChanges, RecapSource } from './stream'
import type { EpisodeAnchor } from './zones'

const props = defineProps<{
  recap?: Recap
  source?: RecapSource
  applied?: AppliedChanges
  anchors?: EpisodeAnchor[]
  raw?: boolean
  showOverview?: boolean
  ruleError?: string
}>()
const emit = defineEmits<{ jump: [turnId: string] }>()
const changed = ref(new Map<string, boolean>())
const detailId = useId()
const operations = {add:'新增',remove:'移除',update:'更新'}
const rawText = computed(() => props.source && JSON.stringify(props.source, null, 2))
const episodes = computed(() => props.recap?.episodes ?? props.anchors?.map(anchor => ({
  id: anchor.id, title: anchor.title, startTurn: anchor.start, endTurn: anchor.end,
  summary: '', deltas: [], highlight: undefined,
})) ?? [])
const rows = computed(() => episodes.value.map((episode, index) => {
  const key = `${episode.id}/${episode.startTurn}`
  return {
    ...episode, key,
    changes: props.applied?.find(entry => entry.sourceEpisodeId === episode.id)?.changes,
    open: changed.value.get(key) ?? index === episodes.value.length - 1,
    target: props.anchors?.find(anchor => anchor.start === episode.startTurn && anchor.end === episode.endTurn)?.turnId,
    range: episode.startTurn === episode.endTurn ? `第 ${episode.startTurn} 轮` : `第 ${episode.startTurn}–${episode.endTurn} 轮`,
  }
}))
</script>

<template>
  <div class="recap-content">
    <pre v-if="raw && source" class="original" tabindex="0" aria-label="GM 原始工具参数与守门结果"><code>{{ rawText }}</code></pre>
    <template v-else>
      <AskMarkdown v-if="showOverview && recap?.overview" :text="recap.overview"/>
      <ul v-if="rows.length" class="episodes" :class="{'single-episode':rows.length===1}" aria-label="分事件">
        <li v-for="(episode,index) in rows" :key="episode.key">
          <div v-if="rows.length>1" class="episode-head">
            <button type="button" class="episode-toggle" :aria-label="episode.title" :aria-expanded="episode.open"
              :aria-controls="detailId+'-'+index" @click="changed.set(episode.key,!episode.open)">
              <AppIcon name="i-chevron"/>
              <span class="episode-title" :title="episode.title">{{ episode.title }}</span>
            </button>
            <button v-if="episode.target" type="button" class="episode-jump" :aria-label="'定位到'+episode.range"
              @click="emit('jump',episode.target)">{{ episode.range }}<AppIcon name="i-arrow-up-right"/></button>
          </div>
          <div v-show="episode.open || rows.length===1" :id="detailId+'-'+index" class="episode-body">
            <blockquote v-if="episode.highlight">{{ episode.highlight }}</blockquote>
            <AskMarkdown v-if="episode.summary" :text="episode.summary"/>
            <p v-if="episode.deltas.length" class="archive-note">{{ source || episode.changes ? 'GM 推演提案' : '复盘记录' }}</p>
            <dl v-if="episode.deltas.length">
              <div v-for="(delta,i) in episode.deltas" :key="i"><dt>{{ delta.label }}</dt><dd>{{ delta.value }}</dd></div>
            </dl>
            <template v-if="episode.changes">
              <p class="archive-note">守门后实际生效差分{{ episode.changes.length ? '' : ' · 本幕无状态变化' }}</p>
              <dl v-if="episode.changes.length" aria-label="本幕实际生效差分">
                <div v-for="change in episode.changes" :key="change.path"><dt>{{ operations[change.op] }}</dt><dd>{{ change.path }}</dd></div>
              </dl>
            </template>
            <p v-else-if="source && episode.deltas.length" class="archive-note">本幕未留存生效差分</p>
            <p v-else-if="!episode.highlight && !episode.summary && !episode.deltas.length" class="archive-note">此幕仅留存轮次。</p>
          </div>
        </li>
      </ul>
      <small v-if="ruleError" class="rule-error" role="status">展示规则未生效 · {{ ruleError }}</small>
    </template>
  </div>
</template>

<style scoped>
.recap-content { min-width: 0; font: 400 13px/1.65 var(--sans); }
.episodes { margin: 0; padding: 0; list-style: none; }
.episodes li+li { border-top: 1px solid #303030; }
.episode-head { display: flex; align-items: center; gap: 8px; min-width: 0; min-height: 32px; }
.episode-toggle, .episode-jump { display: flex; align-items: center; }
.episode-toggle { flex: 1; gap: 7px; min-width: 0; min-height: 32px; border-radius: 5px; text-align: left; color: #d6d6d6; }
.episode-toggle:hover { background: #252525; }
.episode-title { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.episode-toggle .ico { --ico: 13px; flex: none; color: #9a9a9a; transition: transform 120ms; }
.episode-toggle[aria-expanded=true] .ico { transform: rotate(90deg); }
.episode-jump { flex: none; gap: 3px; padding: 2px 4px; border: 0; border-radius: 4px; background: transparent; color: #808080; font: 400 12px/18px var(--mono); white-space: nowrap; }
.episode-jump:is(:hover,:focus-visible) { background: #282828; color: #e0e0e0; }
.episode-jump .ico { --ico: 12px; }
.episode-body { display: grid; gap: 5px; padding: 1px 0 9px 20px; overflow-wrap: anywhere; }
.single-episode .episode-body { padding: 1px 0 4px; gap: 6px; }
.episode-body blockquote { margin: 0; padding-left: 8px; border-left: 1px solid #4a4a4a; color: #e0e0e0; font-weight: 500; white-space: pre-line; }
.episode-body dl { display: flex; flex-wrap: wrap; gap: 4px 6px; margin: 0; font: 400 11.5px/17px var(--sans); }
.episode-body dl div { display: flex; flex-wrap: wrap; gap: 0 5px; padding: 1px 6px; border-radius: 4px; background: #282828; }
dt { color: #a8a8a8; }
dd { margin: 0; color: #cecece; }
.archive-note { margin: 0; color: #a0a0a0; font-size: 12px; }
.original {
  max-height: 66vh;
  margin: 0;
  padding: 9px 10px;
  overflow: auto;
  overscroll-behavior: contain;
  border: 1px solid #333;
  border-radius: 6px;
  background: #191919;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: 400 12px/1.55 var(--mono);
}
.original code { font: inherit; }
.rule-error { display: block; margin-top: 5px; color: #cba69e; overflow-wrap: anywhere; }
</style>
