<script setup lang="ts">
import { computed } from 'vue'
import type { PublicReply } from '@koma/protocol'
import PublicReplyView from './PublicReplyView.vue'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ title:string; outputs:PublicReply[] }>()
const emit = defineEmits<{open:[title:string, reply:PublicReply, trigger:HTMLButtonElement]}>()
const scenes = computed(() => props.outputs.filter(reply => reply.scope === 'scene'))
const agents = computed(() => props.outputs.filter(reply => reply.scope === 'agent'))
function enter(reply: PublicReply, event: MouseEvent) {
  if (event.currentTarget instanceof HTMLButtonElement) emit('open', props.title, reply, event.currentTarget)
}
</script>
<template>
  <PublicReplyView v-for="(reply,i) in agents" :key="i" :reply="reply" />
  <section v-if="scenes.length" class="side-thread-shelf" aria-label="游戏场景">
    <header><span>游戏场景</span><span class="rule"></span></header>
    <button v-for="(reply,i) in scenes" :key="i" type="button" class="side-thread-row"
      :aria-label="'进入场景子区 · '+title+(scenes.length>1?' · '+(i+1):'')" @click="enter(reply,$event)">
      <AppIcon name="i-clapper"/><strong>{{ title }}<template v-if="scenes.length>1"> · {{ i+1 }}</template></strong>
      <span>进入<AppIcon name="i-chevron"/></span>
    </button>
  </section>
</template>
<style scoped>
/* RP ChildThreadShelf: an anchored shelf header and a single full-width navigation row. */
.side-thread-shelf { display:grid; gap:8px; width:100%; min-width:0; margin:12px 0 0; text-align:left; }
.side-thread-shelf header { display:flex; align-items:center; gap:9px; color:var(--ui-text-soft,#aaa); font:400 13px/20px var(--sans,sans-serif); }
.rule { flex:1; height:1px; background:var(--ui-border-section,#363636); }
.side-thread-row { display:grid; grid-template-columns:18px minmax(0,1fr) auto; align-items:center; gap:10px; width:100%;
  min-height:46px; text-align:left; padding:10px 12px; border:1px solid var(--ui-border-muted,#373737); border-radius:5px;
  background:var(--ui-bg-subsection,#202020); color:var(--ui-text-main,#c8c8c8); cursor:pointer; }
.side-thread-row:hover { background:var(--ui-bg-row-hover,#292929); border-color:#515151; }
.side-thread-row:focus-visible { outline:1px solid #cecece; outline-offset:-2px; }
.side-thread-row strong { font:500 15px/22px var(--sans,sans-serif); overflow-wrap:anywhere; }
.side-thread-row span { display:flex; align-items:center; gap:4px; color:var(--ui-text-soft,#aaa); font:400 13px/20px var(--sans,sans-serif); }
.side-thread-row .ico { width:16px; height:16px; }
.side-thread-row span .ico { width:13px; height:13px; }
</style>
