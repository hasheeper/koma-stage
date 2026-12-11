<script setup lang="ts">
import { nextTick, ref, shallowRef, watch } from 'vue'
import type { PublicReply } from '@koma/protocol'
import PublicReplyView from './PublicReplyView.vue'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ active:boolean; scopeKey:string }>()
const selected = shallowRef<{title:string; reply:PublicReply}>()
const back = ref<HTMLButtonElement>()
let origin: HTMLButtonElement | undefined
async function open(title: string, reply: PublicReply, trigger: HTMLButtonElement) {
  origin = trigger
  selected.value = {title,reply}
  await nextTick()
  back.value?.focus({preventScroll:true})
}
async function close() {
  selected.value = undefined
  await nextTick()
  if (origin?.isConnected) origin.focus({preventScroll:true})
  origin = undefined
}
watch(() => [props.scopeKey, props.active], () => {
  selected.value = undefined
  origin = undefined
})
</script>
<template>
  <div class="scene-reader-layout">
    <div class="parent-stream" :inert="!!selected" :class="{covered:!!selected}">
      <slot :open="open" :reading="!!selected" />
    </div>
    <section v-if="selected" class="scene-reader" role="region" aria-label="场景子区" @keydown.esc.stop.prevent="close">
      <header>
        <button ref="back" type="button" @click="close"><AppIcon name="i-chevron"/>返回主区</button>
        <h2>{{ selected.title }}</h2>
      </header>
      <div class="scene-body"><PublicReplyView :reply="selected.reply" /></div>
    </section>
  </div>
</template>
<style scoped>
.scene-reader-layout { position:relative; display:flex; flex:1; min-width:0; min-height:0; }
.parent-stream { display:flex; flex:1; min-width:0; min-height:0; }
.parent-stream.covered { visibility:hidden; }
.scene-reader { position:absolute; inset:0; display:flex; flex-direction:column; min-width:0; min-height:0; color:#d0d0d0; background:var(--ui-bg-subsection,#1b1b1b); }
.scene-reader header { display:flex; align-items:center; gap:14px; padding:10px 16px; border-bottom:1px solid var(--ui-border-section,#333); }
.scene-reader header button { display:flex; gap:6px; align-items:center; padding:6px 4px; border:0; border-radius:4px; background:transparent; color:#cecece; font:400 14px/20px var(--sans,sans-serif); cursor:pointer; }
.scene-reader header button:hover { background:#303030; }
.scene-reader header button:focus-visible { outline:1px solid #cecece; }
.scene-reader header .ico { width:16px; height:16px; transform:rotate(180deg); }
.scene-reader h2 { min-width:0; margin:0; font:500 16px/23px var(--sans,sans-serif); overflow-wrap:anywhere; }
.scene-body { min-height:0; overflow:auto; padding:4px 16px 16px; }
</style>
