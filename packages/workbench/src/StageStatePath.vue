<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{path:string}>()
const parts = computed(() => props.path.split(/(?<=\.)|(?=\[)/))
</script>
<template>
  <code><template v-for="(part,index) in parts" :key="index"><wbr v-if="index"/><span>{{ part }}</span></template><slot/></code>
</template>
<style scoped>
code {display:block;min-width:0;font:12px/1.6 var(--mono);overflow-wrap:anywhere;color:var(--fg-2)}
span:last-of-type {color:var(--fg)}
@container (max-width:370px) {code {font-size:11.5px}}
</style>
