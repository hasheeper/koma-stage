<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import Icon from 'ask-src/shared/AppIcon.vue'
import AskMarkdown from 'ask-src/ask/AskMarkdown.vue'
import type { Review } from './model'

const props = defineProps<{ processing?: Review['kind']; review?: Review; time?: string; location?: string }>()
const kind = computed(() => props.review?.kind ?? props.processing)
const title = computed(() => kind.value === 'scene' ? '本场小结' : '季末总结')
const summary = computed(() => props.review?.kind === 'scene' ? props.review.journal : props.review?.nextSeasonMemo)
const expanded = ref(false)
const disclosure = ref<HTMLButtonElement>()
const detail = ref<HTMLElement>()
const detailId = useId()

// Keep an opened live receipt and its focus when this very turn commits.
watch(() => props.review, (result, previous) => {
  if (!previous && result && detail.value) {
    expanded.value = !!detail.value.querySelector('[aria-expanded="true"]') || detail.value.contains(document.activeElement)
  }
})
function closeDetail(event: KeyboardEvent) {
  if (!expanded.value || !props.review) return
  event.stopPropagation()
  event.preventDefault()
  expanded.value = false
  disclosure.value?.focus({ preventScroll: true })
}
</script>

<template>
  <section class="review-passage" :data-review="kind" :aria-label="title" @keydown.esc="closeDetail">
    <template v-if="review">
      <button ref="disclosure" class="memory-head" type="button" :aria-label="title" :aria-expanded="expanded" :aria-controls="detailId" @click="expanded = !expanded">
        <Icon name="i-layers"/><span>{{ title }}</span><span class="memory-line" aria-hidden="true"></span>
        <time v-if="time" :datetime="time">{{ time }}</time><Icon name="i-chevron" class="memory-chevron"/>
      </button>
      <AskMarkdown class="result-line" :text="summary ?? ''"/>
    </template>
    <div :id="detailId" ref="detail" v-show="!review || expanded" :class="{ 'memory-body': review }">
      <div v-if="review?.kind === 'scene'" class="memory-memo" aria-label="留影"><AskMarkdown :text="'「' + review.snapshot + '」'"/></div>
      <div v-else-if="review && location" class="memory-memo"><AskMarkdown :text="'已回到' + location + '。'"/></div>
      <slot/>
    </div>
  </section>
</template>

<style scoped>
/* AskMemory's archive rail and disclosure, with the one-sentence result from AskDrawer. */
.review-passage { min-width: 0; }
.player-choice + .review-passage { margin-top: 6px; }
.memory-head { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 32px; padding: 0; border-radius: 6px;
  color: var(--fg-2); font: 500 var(--reading-size)/22px var(--sans); text-align: left; }
.memory-head > .ico { --ico: 16px; flex: none; color: var(--fg-3); }
.memory-line { flex: 1; min-width: 16px; height: 1px; background: var(--line-2); }
.memory-head time { flex: none; color: var(--fg-3); font: 400 var(--meta-size)/20px var(--sans); font-variant-numeric: tabular-nums; }
.memory-head .memory-chevron { --ico: 12px; transition: transform var(--t1) var(--e); }
.memory-head[aria-expanded="true"] .memory-chevron { transform: rotate(90deg); }
.memory-head:hover { color: var(--fg); }
.result-line { margin: 0 0 0 24px; color: var(--fg); font: 500 var(--reading-size)/22px var(--sans); }
.memory-body { margin: 8px 0 0 8px; padding-left: 15px; border-left: 1px solid var(--line-2); }
.memory-memo { margin-bottom: 4px; color: var(--fg-2); font: 400 var(--reading-size)/22px var(--sans); }
.review-passage :deep(.ask-markdown p) { margin: 0; font: inherit; }
</style>
