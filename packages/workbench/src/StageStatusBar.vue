<script setup lang="ts">
import { ref, watch } from 'vue'
import StageModelPicker from './StageModelPicker.vue'
import type { ModelCenter } from './host-models'
import AppIcon from './AppIcon.vue'
import type { Turn } from './stream'
const props = defineProps<{ models: readonly string[]; center?:ModelCenter; active?: Turn; pending: boolean; showStage: boolean }>()
defineEmits<{ stop: [id: string]; manage:[] }>()
const elapsed = ref('')
watch(() => props.active?.events.findLast(e => e.kind === 'running')?.at, (start, _, onCleanup) => {
  elapsed.value = ''
  if (!start) return
  const update = () => {
    const seconds = Math.max(0, Math.floor((Date.now() - start) / 1000))
    elapsed.value = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
  }
  update()
  const timer = window.setInterval(update, 1000)
  onCleanup(() => clearInterval(timer))
}, { immediate: true })
</script>
<template>
  <footer class="status-bar">
    <StageModelPicker v-if="center?.current.value" :center="center" :compact="!!active" @manage="$emit('manage')"/>
    <template v-else-if="models.length || !active"><AppIcon name="i-model"/><span class="bindings">{{ models.join(' / ') || '模型未绑定' }}</span></template>
    <div v-if="active" class="running">
      <span role="status" :class="showStage ? 'stage-working' : 'sr-only'">{{ active.stage }}</span>
      <span class="elapsed">{{ elapsed }}</span>
      <button
        class="icon-action stop"
        :disabled="pending"
        aria-label="停止本轮执行"
        data-tip="停止本轮执行"
        @click="$emit('stop', active.id)"
      >
        <AppIcon name="i-stop" />
      </button>
    </div>
  </footer>
</template>
<style scoped>
.status-bar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  height: 42px;
  padding: 0 12px;
  color: var(--fg-3);
  border-top: 1px solid var(--line);
  font-size: 12px;
}
.bindings {
  font-family: var(--mono);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.running {
  flex: none;
  display: flex;
  align-items: center;
  gap: 9px;
  margin-left: auto;
  white-space: nowrap;
  color: var(--fg-2);
}
.running .stage-working {
  max-width: min(28vw, 140px);
  overflow: hidden;
  text-overflow: ellipsis;
}
.sr-only { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
.elapsed { font: 400 12px/1 var(--mono); color: var(--fg-3); }
.stop { border-radius: 50%; background: var(--fg); color: var(--panel); --ico: 18px; }
.stop:enabled:is(:hover, :focus-visible) { background: white; color: var(--canvas); }
.stop.icon-action::after { left:auto; right:0; transform:none; }
.status-bar > .ico {
  margin-left: 8px;
}
</style>
