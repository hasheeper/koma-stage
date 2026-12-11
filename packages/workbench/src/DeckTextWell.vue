<script setup lang="ts">
import { ref } from 'vue'
import type { RuleField } from './stage-deck'
import AppIcon from './AppIcon.vue'
const props = defineProps<{ text?:string; label:string; fields:RuleField[]; raw:boolean }>()
const copied = ref(false)
const error = ref(false)
async function copy() {
  if (props.text===undefined) return
  try {
    await navigator.clipboard.writeText(props.text)
    copied.value=true
    error.value=false
  } catch {
    error.value=true
  }
}
</script>
<template>
  <div class="text-well">
    <dl v-if="fields.length" class="well-fields" aria-label="条目属性"><div v-for="[key,value] in fields" :key="key"><dt>{{ key }}</dt><dd>{{ value }}</dd></div></dl>
    <template v-if="text!==undefined">
      <button class="copy-icon" type="button" :aria-label="'复制'+label" @click="copy"><AppIcon :name="copied?'i-check':'i-copy'"/></button>
      <pre :class="{raw}" tabindex="0" :aria-label="label+'全文'">{{ text }}</pre>
    </template>
    <span v-if="copied || error" class="copy-feedback" role="status">{{ error?'请选中文本复制':'已复制' }}</span>
  </div>
</template>
<style scoped>
.text-well {position:relative}
.well-fields {display:flex;flex-wrap:wrap;align-items:baseline;gap:3px 12px;margin:0;padding:9px 34px 0 12px;font:400 11.5px/17px var(--sans);color:#a4a4a4}
.well-fields div {min-width:0;display:flex;align-items:baseline;gap:4px}.well-fields dt {flex:none;color:#898989}.well-fields dd {margin:0;overflow-wrap:anywhere}
pre.raw {font-family:var(--mono);font-size:12px}

pre {margin:0;padding:8px 12px 11px;max-height:min(176px,28dvh);overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:#454545 transparent;white-space:pre-wrap;overflow-wrap:anywhere;color:#c8c8c8;font:400 12.5px/1.65 var(--sans)}
.copy-icon {position:absolute;top:5px;right:5px;display:grid;place-items:center;width:24px;height:24px;color:#878787;border-radius:4px;background:#151515}
.copy-icon .ico {--ico:14px}.copy-icon:hover {background:#262626}
.copy-feedback {display:block;padding:0 12px 6px;color:#aaa;font-size:12px}
</style>
