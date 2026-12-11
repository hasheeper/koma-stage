<script setup lang="ts">
import StageModelPicker from './StageModelPicker.vue'
import type { ModelCenter } from './host-models'
import AppIcon from './AppIcon.vue'
import type { Turn } from './stream'
defineProps<{ models: readonly string[]; center?:ModelCenter; active?: Turn; pending: boolean }>()
defineEmits<{ stop: [id: string]; manage:[] }>()
</script>
<template>
  <footer class="status-bar">
    <StageModelPicker v-if="center?.current.value" :center="center" @manage="$emit('manage')"/>
    <template v-else><AppIcon name="i-model"/><span class="bindings">{{ models.join(' / ') || '模型未绑定' }}</span></template>
    <template v-if="active"
      ><span class="running" role="status">{{ active.stage }}</span
      ><button
        class="ibtn"
        :disabled="pending"
        aria-label="停止本轮执行"
        title="停止本轮执行"
        @click="$emit('stop', active.id)"
      >
        <AppIcon name="i-stop" /></button
    ></template>
  </footer>
</template>
<style scoped>
.status-bar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  height: 35px;
  padding: 0 14px;
  color: var(--fg-3);
  border-top: 1px solid var(--line);
  font-size: 12px;
}
.bindings {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.running {
  margin-left: auto;
  white-space: nowrap;
  color: var(--fg-2);
}
.status-bar > .ico {
  width: 14px;
}
</style>
