<script setup lang="ts">
import { computed } from 'vue'
import type { PlayerOrigin } from '@koma/protocol'
import AppIcon from './AppIcon.vue'
import { originLabel } from './public-output'
const props = defineProps<{text:string; origin?:PlayerOrigin}>()
const kind = computed(()=>props.origin?.method)
const marker = computed(()=>{
  if (kind.value==='gesture') return {icon:'i-select-cursor',text:originLabel(props.origin)}
  if (kind.value==='action') return {icon:'i-enter',text:props.origin?.channel?.label || '场景行动'}
  if (kind.value==='option') return {icon:'i-select-cursor',text:[props.origin?.channel?.label,'选项'].filter(Boolean).join(' · ')}
  if (kind.value==='free_text') return {icon:'i-chat',text:props.origin?.channel?.label || '输入'}
  return undefined
})
</script>
<template>
  <div class="player-message" :data-method="kind" role="group" :aria-label="originLabel(origin) || '玩家消息'">
    <div class="message-line">
      <span v-if="marker" class="message-type"><AppIcon :name="marker.icon"/>{{ marker.text }}</span>
      <p class="ask-q">{{ text }}</p>
    </div>
  </div>
</template>
<style scoped>
.player-message {display:flex;justify-content:flex-end}
.message-line {display:flex;flex-direction:column;align-items:flex-end;gap:6px;max-width:92%;min-width:0}
.message-type {display:inline-flex;align-items:center;gap:5px;padding-inline-end:3px;color:#969696;font:400 11.5px/16px var(--sans)}
.message-type .ico {--ico:13px}
.ask-q {margin:0;min-width:0;padding:7px 12px;white-space:pre-wrap;overflow-wrap:anywhere;background:#292929;color:#dedede;border-radius:13px 13px 4px 13px;font:400 13px/22px var(--sans)}
</style>
