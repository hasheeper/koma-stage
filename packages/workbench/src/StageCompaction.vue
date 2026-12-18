<script setup lang="ts">
import type {ContextInspection} from '@koma/server/api'
import type {ContextControl} from './gm-context'
import AppIcon from './AppIcon.vue'

defineProps<{info?:ContextInspection|null; control:ContextControl; sending:boolean; error:string}>()
defineEmits<{manage:[]; reload:[]}>()
</script>

<template>
  <div v-if="info?.job && !error" class="ask-organizing ask-compaction-line" role="status">
    <AppIcon name="i-layers"/>
    <span class="ask-compaction-label">正在压缩上下文</span>
    <span class="ask-compaction-rule" aria-hidden="true"></span>
  </div>
  <div v-else-if="info?.queued && !error" class="queued ask-compaction-line" role="status">
    <AppIcon name="i-layers"/>
    <span>已预约本场结束后压缩</span>
    <span class="ask-compaction-rule" aria-hidden="true"></span>
    <button type="button" aria-label="取消压缩预约" :disabled="sending" @click="$emit('manage')">取消</button>
  </div>
  <details v-else-if="error || (!info?.open && info?.failure)" class="ask-compaction-failure">
    <summary class="ask-compaction-line">
      <AppIcon name="i-alert"/>
      <span>{{ error ? '上下文状态未同步' : '压缩未完成' }}</span>
      <span class="ask-compaction-rule" aria-hidden="true"></span>
      <button v-if="error" type="button" @click.stop.prevent="$emit('reload')">刷新</button>
      <button v-else-if="control" type="button" :disabled="sending || !!control.disabled" :title="control.disabled"
        @click.stop.prevent="$emit('manage')">{{ control.label }}</button>
    </summary>
    <p v-if="!error && info?.failure==='压缩响应未正常结束：length'">摘要达到输出上限。可在模型设置中调高 GM 最大输出。</p>
    <p v-else>{{ error || info?.failure }}</p>
  </details>
</template>

<style scoped>
/* Koma Image · AskStream, with Stage's accent token. */
.ask-compaction-label { color: transparent; background: linear-gradient(90deg, var(--fg-3) 0% 26%, color-mix(in srgb, var(--fg) 22%, var(--fg-3)) 35%, color-mix(in srgb, var(--fg) 72%, var(--fg-3)) 44%, var(--fg) 50%, color-mix(in srgb, var(--fg) 72%, var(--fg-3)) 56%, color-mix(in srgb, var(--fg) 22%, var(--fg-3)) 65%, var(--fg-3) 74% 100%) 130% 0 / 200% 100%; background-clip: text; animation: ask-sheen 2.4s linear infinite; }
.ask-organizing, .ask-compaction-failure, .queued { margin: 30px 0 20px; }
.ask-compaction-line { display: flex; align-items: center; gap: 8px; min-height: 32px; color: var(--fg-2); font-size: 14px; line-height: 20px; }
.ask-compaction-line > .ico { display: block; flex: none; --ico: var(--ico-md); color: var(--fg-3); }
.ask-compaction-line > span:not(.ask-compaction-rule) { flex: none; }
.ask-compaction-rule { position: relative; flex: 1; min-width: 16px; height: 1px; overflow: hidden; background: var(--line-2); }
.ask-organizing .ask-compaction-rule::after { position: absolute; inset: 0; width: 30%; content: ""; background: linear-gradient(90deg, transparent, var(--stage-amber), transparent); opacity: .7; animation: ask-compaction-sweep 1.8s ease-in-out infinite; }
.ask-compaction-failure summary { list-style: none; cursor: pointer; }
.ask-compaction-failure summary::-webkit-details-marker { display: none; }
.ask-compaction-line button { flex: none; color: var(--stage-amber); font-size: 13px; }
.ask-compaction-line button:disabled { color: var(--fg-4); }
.ask-compaction-line button:hover:not(:disabled) { text-decoration: underline; text-underline-offset: 3px; }
.ask-compaction-failure p { margin: 4px 0 0 24px; color: var(--fg-3); font-size: 12px; overflow-wrap: anywhere; }
.ask-compaction-failure :is(summary, button):focus-visible { outline: 1px solid var(--stage-amber); outline-offset: 2px; border-radius: 2px; }
@keyframes ask-sheen { from { background-position: 130% 0; } to { background-position: -70% 0; } }
@keyframes ask-compaction-sweep { from { transform: translateX(-100%); } to { transform: translateX(340%); } }
@media (prefers-reduced-motion: reduce) {
  .ask-compaction-label { color: var(--fg-3); background: none; animation: none; }
  .ask-compaction-label::after { content: "…"; }
  .ask-organizing .ask-compaction-rule::after { animation: none; }
}
</style>
