<script setup lang="ts">
import AppIcon from './AppIcon.vue'
import type { Turn } from './stream'

defineProps<{turn:Turn;busy:boolean;canConfigure:boolean}>()
const emit=defineEmits<{retry:[id:string,mode:'retry'|'resume'];models:[];debug:[id:string]}>()
const resumeLabel={gm:'继续推演',writer:'继续生成',repair:'继续修复',delivery:'继续交付'}
</script>

<template>
  <div class="ask-fail">
    <p class="ask-fail-text" role="status">
      <AppIcon :name="turn.status==='cancelled'?'i-stop':'i-alert'" :class="{stopped:turn.status==='cancelled'}"/>
      <span>{{turn.status==='cancelled'?'已停止，本轮仍可重试':turn.failureLabel ?? '这轮未能完成'}}</span>
    </p>
    <div class="ask-fail-actions">
      <button v-if="turn.canRetry && turn.recovery" class="retry" type="button" :disabled="busy" @click="emit('retry',turn.id,'resume')">
        {{ resumeLabel[turn.recovery.phase] }}
      </button>
      <button v-if="turn.canRetry" :class="{retry:!turn.recovery}" type="button" :disabled="busy" @click="emit('retry',turn.id,'retry')">
        <AppIcon name="i-reset"/>{{ turn.recovery ? '重新执行本轮' : '重试本轮' }}
      </button>
      <button v-if="canConfigure" type="button" @click="emit('models')">调模型</button>
      <button type="button" @click="emit('debug',turn.id)">审计</button>
    </div>
  </div>
</template>

<style scoped>
.ask-fail {display:flex;flex-direction:column;gap:6px;padding-block:2px}
.ask-fail-text {display:flex;align-items:flex-start;gap:7px;color:var(--fg-2);font:400 12px/1.5 var(--sans);margin:0}
.ask-fail-text .ico {flex:none;--ico:14px;margin-top:2px;color:#c98f86}
.ask-fail-text .stopped {color:var(--fg-3)}
.ask-fail-actions {display:flex;flex-wrap:wrap;gap:4px;margin-left:19px}
.ask-fail-actions button {display:inline-flex;align-items:center;gap:5px;min-height:26px;padding:0 6px;border-radius:6px;color:var(--fg-3);font:400 12px/18px var(--sans)}
.ask-fail-actions button:is(:hover,:focus-visible) {color:var(--fg);background:var(--hover,#262626)}
.ask-fail-actions button:disabled {opacity:.45}
.ask-fail-actions .retry:enabled {color:var(--stage-amber)}
.ask-fail-actions .retry:enabled:is(:hover,:focus-visible) {color:var(--stage-amber-hover)}
.ask-fail-actions .ico {--ico:14px}
</style>
