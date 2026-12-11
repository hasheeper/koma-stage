<script setup lang="ts">
import type { PlayerOrigin } from '@koma/protocol'
import { originLabel } from './public-output'
defineProps<{ origin?: PlayerOrigin; id: string }>()
</script>
<template>
  <div v-if="origin" :id="id" class="player-origin" :data-method="origin.method">{{ originLabel(origin) }}</div>
</template>
<style scoped>
.player-origin { color: var(--ui-text-soft,#a0a0a0); font: 400 12px/18px var(--sans, sans-serif); margin: 0 0 4px; }
.player-origin[data-method="free_text"] { text-align: right; }
</style>
