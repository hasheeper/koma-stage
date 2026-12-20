<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import type { Recap } from '@koma/protocol'
import AppIcon from './AppIcon.vue'
import StageRecapBody from './StageRecapBody.vue'
import type { AppliedChanges, RecapSource } from './stream'

import {useDetail} from './reader'
const detail=useDetail()
const props=defineProps<{executionId:string;hasSource?:boolean;label:string; recap:Recap; source?:RecapSource; applied?:AppliedChanges; ruleError?:string}>()
const raw = ref(false)
async function toggleSource() {
  if (raw.value || await detail(props.executionId)) raw.value=!raw.value
}
const bodyId = useId()
const rawLabel = computed(() => raw.value ? '返回复盘阅读态' : '查看原始交付结构')
</script>

<template>
  <article class="scene-recap" :aria-label="label">
    <header class="recap-head">
      <AppIcon name="i-book-open"/>
      <span>{{ label }}</span>
      <button v-if="hasSource || source" type="button" class="icon-action raw-toggle" :aria-label="rawLabel" :data-tip="rawLabel"
        :aria-controls="bodyId" :aria-pressed="raw" @click="toggleSource">
        <AppIcon name="i-code"/>
      </button>
    </header>
    <h3 v-if="!raw && recap.title!==label">{{ recap.title }}</h3>
    <StageRecapBody :id="bodyId" :recap="recap" :source="source" :applied="applied" :raw="raw" :rule-error="ruleError" show-overview/>
  </article>
</template>

<style scoped>
.scene-recap {
  padding: 9px 13px 11px;
  min-width: 0;
  background: #242424;
  border: 1px solid #383838;
  border-radius: 9px;
  color: #c8c8c8;
  font: 400 13px/1.65 var(--sans);
}
.recap-head { display: flex; align-items: center; gap: 8px; min-height: 26px; margin-bottom: 4px; color: #a6a6a6; font-size: 12px; }
.ico { --ico: 14px; flex: none; }
.raw-toggle { margin-left: auto; }
/* Keep the rightmost tooltip inside the recap, including while it is hidden. */
.raw-toggle[data-tip]::after { left:auto; right:0; transform:none; top:calc(100% + 4px); bottom:auto; }
.raw-toggle[aria-pressed=true] { background: var(--hover); color: var(--stage-amber); }
h3 { margin: 0 0 3px; color: #e3e3e3; font: 500 16px/1.45 var(--sans); }
</style>
