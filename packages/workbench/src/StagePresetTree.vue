<script setup lang="ts">
import {computed,ref,useId} from 'vue'
import type {DeckRow} from './stage-deck'
import {presetSections,type presetHeader} from './preset-tree'
import StagePromptRow from './StagePromptRow.vue'
import AppIcon from './AppIcon.vue'

const props=defineProps<{rows:DeckRow[]; header:ReturnType<typeof presetHeader>; openIds:ReadonlySet<string>}>()
const emit=defineEmits<{debug:[];expand:[id:string,open:boolean]}>()
const sections=computed(()=>presetSections(props.rows))
const collapsed=ref(new Set<string>())
const treeId=useId()
function fold(id:string) {if(!collapsed.value.delete(id)) collapsed.value.add(id)}
</script>
<template>
  <section class="preset-tree" aria-label="当前预设">
    <header class="preset-head">
      <AppIcon name="i-layers"/><strong>{{ header.title }}</strong><span v-if="header.policy" class="policy">{{ header.policy }}</span>
      <button v-if="header.hasRequest" type="button" class="icon-action" aria-label="查看最终报文" data-tip="查看最终报文" @click="emit('debug')"><AppIcon name="i-code"/></button>
    </header>
    <div class="preset-branches">
      <section v-for="section in sections" :key="section.id" :data-section="section.id">
        <button type="button" class="section-toggle" :aria-expanded="!collapsed.has(section.id)" :aria-controls="treeId+section.id" @click="fold(section.id)">
          <AppIcon name="i-chevron"/>{{ section.title }}
        </button>
        <ul v-show="!collapsed.has(section.id)" :id="treeId+section.id" class="tree-guide" :aria-label="section.title">
          <StagePromptRow v-for="row in section.rows" :key="row.id" :row="row" :open-ids="openIds" @expand="(id,on)=>emit('expand',id,on)"/>
        </ul>
      </section>
    </div>
  </section>
</template>
<style scoped>
.preset-head{position:sticky;top:0;z-index:1;display:flex;align-items:center;gap:7px;min-height:33px;padding:3px 5px 3px 8px;border-radius:6px;background:var(--raised)}
.preset-head>.ico{--ico:15px;flex:none;color:#ababab}.preset-head strong{min-width:0;overflow-wrap:anywhere;font:500 13px/18px var(--sans);color:#dedede}
.policy{flex:none;padding:0 4px;border:1px solid #3a3a3a;border-radius:4px;color:#a7a7a7;font:400 10.5px/15px var(--sans)}
.preset-head .icon-action{margin-left:auto;--action-size:26px;--ico:14px}
.preset-head .icon-action::after{top:calc(100% + 3px);bottom:auto;left:auto;right:0;transform:none}
.preset-branches,.tree-guide{margin:2px 0 2px 12px;padding:0 0 0 9px;border-left:1px solid #2a2a2a;list-style:none}
.preset-branches>section+section{margin-top:4px}
.section-toggle{display:flex;align-items:center;gap:8px;width:100%;min-height:25px;padding:3px 6px;border-radius:4px;color:#aaa;text-align:left;font:400 12px/18px var(--sans)}
.section-toggle:hover{background:#262626}.section-toggle .ico{--ico:12px;flex:none;color:#909090;transition:transform 120ms}
.section-toggle[aria-expanded=true] .ico{transform:rotate(90deg)}
@media(prefers-reduced-motion:reduce){.section-toggle .ico{transition:none}}
</style>
