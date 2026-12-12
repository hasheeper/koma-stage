<script setup lang="ts">
import { useId } from 'vue'
import AppIcon from '../../AppIcon.vue'

// Vue port of RP's Accordion: a button, named panel, leading state and trailing metadata.
defineProps<{
  title: string
  tag?: string
  icon?: string
  subtitle?: string
  meta?: string
  dot?: 'enabled' | 'disabled' | 'new'
}>()
const open = defineModel<boolean>('open', { default: false })
const panelId = useId()
</script>

<template>
  <article class="ui-accordion" :class="{'is-open':open}">
    <button type="button" class="ui-accordion-trigger" :aria-expanded="open" :aria-controls="panelId" @click="open=!open">
      <AppIcon v-if="icon" class="row-icon" :name="icon"/>
      <span v-else-if="dot" class="state-dot" :data-state="dot" :aria-label="dot==='disabled'?'未启用':dot==='new'?'本轮新增':'已启用'"></span>
      <AppIcon class="accordion-chevron" name="i-chevron"/>
      <span class="accordion-title">{{ title }}<small v-if="subtitle" class="row-subtitle">{{ subtitle }}</small></span>
      <span v-if="tag" class="slot-tag">{{ tag }}</span>
      <span v-if="meta" class="measure">{{ meta }}</span>
    </button>
    <div :id="panelId" class="ui-accordion-panel" :hidden="!open">
      <slot v-if="open"/>
    </div>
  </article>
</template>

<style scoped>
.ui-accordion {min-width:0;overflow:hidden;border:1px solid transparent;border-radius:6px;background:var(--raised)}
.ui-accordion.is-open {border-color:#333}
.ui-accordion-trigger {display:flex;align-items:center;gap:7px;width:100%;min-height:34px;padding:4px 10px;color:#e0e0e0;text-align:left;transition:background-color 140ms}
.ui-accordion-trigger:hover {background:var(--hover)}
.ui-accordion:has(> .ui-accordion-trigger:focus-visible) {border-color:var(--stage-marker)}
.ui-accordion-trigger:focus-visible {outline:0;background:var(--selected)}
.state-dot {width:5px;height:5px;border-radius:50%;background:#9eaa9b;flex:none}
.state-dot[data-state=disabled] {background:#5f5f5f}
.state-dot[data-state=new] {background:var(--stage-marker)}
.accordion-chevron {--ico:12px;color:#969696;transition:transform 140ms ease}
.ui-accordion.is-open > .ui-accordion-trigger .accordion-chevron {transform:rotate(90deg);color:var(--stage-marker)}
.row-icon {--ico:14px;color:#a8aea9}
.row-subtitle {margin-left:7px;color:#979797;font:400 11.5px/17px var(--sans)}
.is-open > .ui-accordion-trigger .accordion-title {white-space:normal;overflow-wrap:anywhere}
.accordion-title {flex:1;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font:400 13px/20px var(--sans)}
.slot-tag {flex:none;max-width:34%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0 6px;line-height:16px;border-radius:5px;background:#2d2d2d;color:#b6b6b6;font-size:11.5px}
.measure {flex:none;min-width:4.6ch;text-align:right;white-space:nowrap;font:400 11.5px/16px var(--mono);color:#858585;font-variant-numeric:tabular-nums}
.ui-accordion-panel {border-top:1px solid #2a2a2a;background:#151515;color:#c8c8c8}
@media (prefers-reduced-motion:reduce) {.accordion-chevron {transition:none}}
</style>
