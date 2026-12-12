<script setup lang="ts">
import {computed,useId} from 'vue'
import AppIcon from './AppIcon.vue'
import PopoverMenu from './shared/ui/PopoverMenu.vue'
const props=defineProps<{
  label:string
  value:string
  options:{value:string;label:string;icon?:string;group?:string}[]
  displayLabel?:string
  showGroup?:boolean
  disabled?:boolean
}>()
const emit=defineEmits<{change:[value:string]}>()
const id=useId()
const current=computed(()=>props.options.find(row=>row.value===props.value))
function fullLabel(option: {label:string;group?:string}) {
  return option.group ? option.group + ' / ' + option.label : option.label
}
</script>
<template>
  <PopoverMenu :id="id" :label="label" side="right" compact menu-class="model-options">
    <template #trigger="{open,toggle}">
      <button type="button" class="ask-model" :aria-label="label" :aria-expanded="open" :aria-description="current && fullLabel(current)"
        aria-haspopup="menu" :disabled="disabled" @click="toggle">
        <AppIcon v-if="current?.icon" :name="current.icon"/>
        <span class="ask-model-name">
          {{ displayLabel || current?.label }}
          <small v-if="showGroup && current?.group">{{ current.group }}</small>
        </span>
        <AppIcon name="i-chevron" class="ask-model-chev"/>
      </button>
    </template>
    <template #default="{close}">
      <template v-for="(option, index) in options" :key="option.value">
        <p v-if="option.group && option.group !== options[index-1]?.group" class="menu-label">{{option.group}}</p>
        <button role="menuitemradio" class="menu-item" :aria-label="fullLabel(option)"
          :aria-checked="option.value===value" @click="emit('change',option.value);close(true)">
          <AppIcon v-if="option.icon" :name="option.icon"/>
          <span>{{option.label}}</span>
          <AppIcon v-if="option.value===value" name="i-check" class="trailing"/>
        </button>
      </template>
    </template>
  </PopoverMenu>
</template>
<style scoped>
.ask-model {display:flex;width:100%;align-items:center;gap:7px;min-width:0;height:32px;padding:0 9px;
  color:var(--fg-2);background:var(--selected);box-shadow:inset 0 0 0 1px var(--rp-border-dim,#ffffff12);border-radius:6px;font:400 12px/1 var(--sans);transition:background .12s}
.ask-model:hover,.ask-model[aria-expanded=true] {color:var(--fg);background:var(--hover)}
.ask-model[aria-expanded=true] {box-shadow:inset 0 0 0 1px var(--stage-marker)}
.ask-model-name {min-width:0;overflow:hidden;line-height:1.4;text-overflow:ellipsis;white-space:nowrap}
.ask-model-name small {display:block;margin-top:2px;overflow:hidden;text-overflow:ellipsis;color:var(--fg-3);font-size:11.5px}
.ask-model-chev {margin-left:auto;flex:none;--ico:12px;color:var(--fg-4);transform:rotate(90deg)}
.menu-item span,.menu-label {min-width:0;overflow-wrap:anywhere}
.menu-label {margin-top:4px;border-top:1px solid var(--line)}
.menu-item .ico {flex:none}
</style>
<style>
.menu.popover-menu.model-options {max-width:min(360px,calc(100vw - 24px));max-height:min(320px,50dvh);overflow-y:auto}
</style>
