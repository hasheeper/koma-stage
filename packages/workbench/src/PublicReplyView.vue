<script setup lang="ts">
import { computed, ref } from 'vue'
import type { PublicReply } from '@koma/protocol'
import AskMarkdown from './AskMarkdown.vue'
import { replySource, scopeLabel } from './public-output'
const props = defineProps<{ reply: PublicReply }>()
const preview = ref(false)
const source = computed(() => replySource(props.reply))
const format = computed(() => 'json' in props.reply ? 'json' : 'markdown' in props.reply ? 'markdown' : 'text')
const copyStatus = ref('')
async function copy() {
  try {
    await navigator.clipboard.writeText(source.value)
    copyStatus.value = '已复制'
  } catch {
    copyStatus.value = '请选中原文复制'
  }
}
</script>
<template>
  <section class="public-reply" :data-scope="reply.scope" :data-format="format" :aria-label="scopeLabel[reply.scope]">
    <header class="reply-head">
      <span>{{ scopeLabel[reply.scope] }}</span><span v-if="format !== 'text'" class="format">{{ format === 'json' ? 'JSON' : 'Markdown' }}</span>
      <button v-if="format === 'markdown'" type="button" :aria-pressed="preview" @click="preview = !preview">{{ preview ? '查看原文' : '预览' }}</button>
      <button type="button" aria-label="复制原文" @click="copy">{{ copyStatus || '复制' }}</button>
    </header>
    <AskMarkdown v-if="format === 'markdown' && preview" :text="source" />
    <pre v-else-if="format !== 'text'" class="reply-code" :tabindex="format === 'json' ? 0 : undefined" :aria-label="format === 'json' ? '完整 JSON' : undefined"><code>{{ source }}</code></pre>
    <p v-else class="reply-text">{{ source }}</p>
  </section>
</template>
<style scoped>
.public-reply { min-width: 0; margin: 12px 0 0; color: var(--ui-text-field,#d0d0d0); }
.reply-head { display:flex; align-items:baseline; flex-wrap:wrap; gap:8px; margin:0 0 4px; color:var(--ui-text-soft,#a0a0a0); font:400 13px/20px var(--sans,sans-serif); }
.reply-head .format { color:inherit; font-size:13px; }
.reply-head button { color:inherit; background:transparent; border:0; padding:0 3px; border-radius:3px; font:inherit; cursor:pointer; }
.reply-head button:first-of-type { margin-inline-start:auto; }
.reply-head button:hover, .reply-head button:focus-visible { color:#eee; background:#353535; }
.reply-text, .reply-code { margin:0; white-space: pre-wrap; overflow-wrap:anywhere; }
.reply-text { font:400 13px/22px var(--sans,sans-serif); }
.reply-code { box-sizing:border-box; max-width:100%; padding:10px 12px; background:var(--ui-bg-control,#242424); border:1px solid #333; border-radius:6px; font:400 13px/22px var(--mono,monospace); color:inherit; }
.public-reply[data-format="json"] .reply-code { block-size:min(256px,42dvh); overflow:auto; overscroll-behavior:contain; scrollbar-gutter:stable; }
.reply-code:focus-visible { outline:1px solid #cecece; outline-offset:1px; }
.reply-code code { font:inherit; white-space:inherit; }
</style>
