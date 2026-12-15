<script setup lang="ts">
import { ref } from 'vue'
import AppIcon from './AppIcon.vue'

defineProps<{label:string; value:unknown}>()
const expanded = ref(false)
function fold(value:unknown) {
  return !!value && (typeof value === 'object' || (typeof value === 'string' && value.length > 32))
}
</script>

<template>
  <details @toggle="expanded=($event.target as HTMLDetailsElement).open">
    <summary><AppIcon name="i-chevron"/>{{ label }}</summary>
    <div v-if="expanded" class="fields">
      <template v-if="value && typeof value==='object' && Object.keys(value).length">
        <template v-for="(item,key) in value" :key="key">
          <StageRawFields v-if="fold(item)" :label="Array.isArray(value)?'['+key+']':String(key)" :value="item"/>
          <p v-else><span>{{ key }}</span> {{ JSON.stringify(item) }}</p>
        </template>
      </template>
      <p v-else>{{ JSON.stringify(value) }}</p>
    </div>
  </details>
</template>

<style scoped>
summary {display:flex;align-items:center;gap:6px;min-height:28px;cursor:pointer;color:var(--fg-2);overflow-wrap:anywhere}
summary:hover {color:var(--fg)}
details[open]>summary .ico {transform:rotate(90deg)}
.fields {margin-left:6px;padding-left:10px;border-left:1px solid var(--line-2);font:11.5px/1.7 var(--mono);overflow-wrap:anywhere}
p {padding-block:3px;color:var(--fg-2)}
p span {margin-right:6px;color:var(--fg-3)}
</style>
