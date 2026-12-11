<script setup lang="ts">
import type { WriterPage } from '@koma/protocol'
const props = defineProps<{ page: WriterPage; speakers: Record<string, string> }>()
function actor(id?: string) {
  const name = id && (props.speakers[id] ?? id)
  return name === '旁白' ? undefined : name
}
</script>

<template>
  <div class="writer-page">
    <p v-for="(block,i) in page.blocks" :key="i" class="beat" :class="{ narrative: !actor(block.speaker) }">
      <span v-if="actor(block.speaker) && (i === 0 || block.speaker !== page.blocks[i-1].speaker)" class="by">{{ actor(block.speaker) }}</span><span class="line">{{ block.text }}</span>
    </p>
  </div>
</template>

<style scoped>
.writer-page { min-width:0; color:var(--fg); font:400 13px/22px var(--sans); }
.beat { white-space:pre-wrap; overflow-wrap:anywhere; }
.beat + .beat { margin-top:11px; }
.narrative { color:var(--fg-2); }
.by { margin-right:1em; color:var(--fg-3); font-weight:400; }
</style>
