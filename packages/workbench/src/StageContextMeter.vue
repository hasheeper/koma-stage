<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import type {ContextInspection} from '@koma/server/api'
import {amount,shortAmount} from './gm-context'

const props=defineProps<{info?:ContextInspection|null;active:boolean}>()
const open=ref(false)
const pinned=ref(false)
const root=ref<HTMLElement>()
const meter=computed(()=>props.info?.meter)
const percent=computed(()=>meter.value ? 100*meter.value.total/meter.value.limit : 0)
const parts={system:'系统提示词',tools:'工具定义',base:'交接备忘录与基线',records:'历史与新增记录'}
const capacity=computed(()=>{
  const value=meter.value
  if (!value) return ''
  const source=value.configured ? '已配置' : '宿主估算'
  return (props.info?.mock ? 'Mock · ' : '')+'窗口 '+amount(value.window)+'（'+source+'） · 输出预留 '+amount(value.output)+
    ' · 剩余 '+amount(Math.max(0,value.limit-value.total))+' tokens'
})
function close() {open.value=false;pinned.value=false}
function outside(e:Event) {if (!root.value?.contains(e.target as Node)) close()}
function escape(e:KeyboardEvent) {
  if (e.key==='Escape') {e.preventDefault();e.stopPropagation();close()}
}
watch(open,(visible,_,cleanup)=>{
  if (!visible) return
  document.addEventListener('pointerdown',outside,true)
  document.addEventListener('keydown',escape,true)
  cleanup(()=>{
    document.removeEventListener('pointerdown',outside,true)
    document.removeEventListener('keydown',escape,true)
  })
})
watch(()=>props.active,close)
</script>
<template>
  <div ref="root" class="context-control" @pointerenter="e=>{if(e.pointerType==='mouse')open=true}"
    @pointerleave="!pinned && close()" @focusout="close">
    <button type="button" class="ask-context" aria-label="GM 上下文占用" :aria-expanded="open"
      :aria-describedby="open?'gm-budget':undefined" @focus="open=true"
      @click="pinned ? close() : (pinned=open=true)">
      <svg class="ask-context-ring" viewBox="0 0 16 16" aria-hidden="true">
        <circle class="ask-context-track" cx="8" cy="8" r="6"/>
        <circle v-if="meter" cx="8" cy="8" r="6" pathLength="100" :stroke-dasharray="Math.min(100,percent)+' 100'" transform="rotate(-90 8 8)"/>
      </svg>
    </button>
    <div v-if="open" id="gm-budget" class="ask-context-tip" role="tooltip">
      <template v-if="meter">
        <div class="ask-context-head">
          <span class="ask-context-label">GM 上下文</span>
          <span class="ask-context-numbers">约 {{ shortAmount(meter.total) }}<span class="ask-context-percent">{{ percent.toFixed(1) }}%</span></span>
        </div>
        <div class="ask-context-bar" aria-hidden="true">
          <span v-for="(_,k) in parts" :key="k" :class="'ask-context-'+k"
            :style="{width:100*meter.parts[k]/Math.max(meter.limit,meter.total)+'%'}"></span>
        </div>
        <div class="ask-context-breakdown">
          <div v-for="(label,k) in parts" :key="k" class="ask-context-row" :class="'ask-context-'+k">
            <span class="ask-context-swatch"></span><span>{{ label }}</span>
            <span class="ask-context-amount">{{ amount(meter.parts[k]) }}</span>
          </div>
        </div>
        <div class="ask-context-caption" :title="capacity">
          {{ percent>100 ? '超出预算' : '输入预算' }}
          <span v-if="percent>100">{{ amount(meter.total-meter.limit) }}</span>
          <span v-else>{{ amount(meter.total) }} / {{ amount(meter.limit) }}</span>
        </div>
        <div class="ask-context-caption">
          <span>场间压缩 {{ shortAmount(meter.sceneThreshold) }}</span>
          <span>应急 {{ shortAmount(meter.emergencyThreshold) }}</span>
        </div>
        <span class="sr-only">{{ capacity }}</span>
      </template>
      <span v-else>上下文尚未估算</span>
    </div>
  </div>
</template>
<style scoped>
.context-control {flex:none}
.sr-only {position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.ask-context { display: grid; place-items: center; width: 28px; height: 30px; color: var(--fg-3); border-radius: 6px; }
.ask-context-ring { display: block; width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2; }
.ask-context-track { opacity: .28; }
.ask-context:is(:hover, [aria-expanded="true"]) { color: var(--fg); background: var(--hover); }
.ask-context:focus-visible { outline: 1px solid var(--stage-amber); outline-offset: 1px; }
.ask-context-tip {
  position: absolute;
  right: 12px;
  bottom: calc(100% + 3px);
  z-index: 5;
  width: 274px;
  max-width: calc(100% - 24px);
  padding: 14px;
  color: var(--fg-2);
  font: 400 12px/19px var(--sans);
  background: var(--glass-pop-bg);
  border: 1px solid var(--line-2);
  border-radius: 12px;
  box-shadow: var(--glass-pop-shadow);
  animation: ask-context-in .12s ease-out;
}
.ask-context-tip::after { position: absolute; right: 0; bottom: -10px; left: 0; height: 10px; content: ""; }
.ask-context-head, .ask-context-caption {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 4px 10px;
}
.ask-context-label { color: var(--fg); font-weight: var(--fw-medium); }
.ask-context-numbers, .ask-context-amount, .ask-context-caption > span { font: 400 11px/19px var(--mono); }
.ask-context-percent { margin-left: 10px; }
.ask-context-bar { display: flex; height: 4px; margin: 8px 0 10px; overflow: hidden; background: var(--line); border-radius: 2px; }
.ask-context-bar > span { flex: none; height: 100%; background: var(--context-color); }
.ask-context-system { --context-color: #909ba9; }
.ask-context-tools { --context-color: #a5bcb4; }
.ask-context-base { --context-color: #bf9f67; }
.ask-context-records { --context-color: #e3cfa7; }
.ask-context-row { display: grid; grid-template-columns: 6px minmax(0, 1fr) auto; align-items: center; gap: 8px; }
.ask-context-swatch { width: 6px; height: 6px; background: var(--context-color); border-radius: 50%; }
.ask-context-caption + .ask-context-caption { margin-top: 2px; padding-top: 0; border: 0; }
.ask-context-caption { margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--line); }
@keyframes ask-context-in { from { opacity: 0; transform: translateY(2px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .ask-context-tip { animation: none; } }
</style>
