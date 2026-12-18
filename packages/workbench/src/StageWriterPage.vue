<script setup lang="ts">
import { actorName } from './stream'
import type { WriterPage } from '@koma/protocol'
const props = defineProps<{ page: WriterPage; speakers: Record<string, string> }>()
</script>

<template>
  <div class="writer-page">
    <p v-for="(block,i) in page.blocks" :key="i" class="beat" :class="{ narrative: !actorName(block,props.speakers) }">
      <span v-if="actorName(block,props.speakers) && (i === 0 || block.speaker !== page.blocks[i-1].speaker)" class="by">{{ actorName(block,props.speakers) }}</span><span class="line">{{ block.text }}</span>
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
