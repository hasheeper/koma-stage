<script setup lang="ts">
import {computed,ref,useId} from 'vue'
import DeckTextWell from './DeckTextWell.vue'
import AppIcon from './AppIcon.vue'
import {textMeasure} from './text-measure'
import type {RuleField,DeckRow} from './stage-deck'

const props=defineProps<{row:DeckRow; openIds:ReadonlySet<string>}>()
const emit=defineEmits<{expand:[id:string,open:boolean]}>()
const open=computed(()=>props.openIds.has(props.row.id))
const bodyId=useId(), showWire=ref(false)
const icons:Partial<Record<DeckRow['kind'],string>>={world:'i-book-open',scene:'i-clapper',history:'i-messages',note:'i-annotate',current:'i-chat'}
const icon=computed(()=>props.row.children || props.row.kind==='current' ? icons[props.row.kind] ?? 'i-chevron' : undefined)
const tag=computed(()=>{
  const short=props.row.tag?.split(' · ')[0]
  if(short?.startsWith('@D')) return short
  if(props.row.children) return String(props.row.children.length)
  return short==='USER' || short==='ASST'?short:undefined
})
const fields=computed<RuleField[]>(()=>{
  const text=props.row.children?.map(child=>child.text).join('') ?? props.row.text
  return [...props.row.fields,['篇幅',textMeasure(text)]]
})
function toggle() {
  showWire.value=false
  emit('expand',props.row.id,!open.value)
}
</script>
<template>
  <li class="prompt-entry" :data-kind="row.kind">
    <button type="button" class="prompt-toggle" :aria-expanded="open" :aria-controls="bodyId" @click="toggle">
      <AppIcon v-if="icon" :name="icon"/><i v-else class="leaf-dot" aria-hidden="true"/>
      <span class="prompt-name">{{ row.title }}</span>
      <small v-if="tag" class="slot-tag">{{ tag }}</small>
    </button>
    <Transition name="unfold">
      <div v-if="open" :id="bodyId" class="prompt-body">
        <DeckTextWell :label="row.title" :text="row.children?undefined:row.text" :fields="fields" :raw="false"/>
        <ul v-if="row.children?.length" class="tree-guide">
          <StagePromptRow v-for="child in row.children" :key="child.id" :row="child" :open-ids="openIds" @expand="(id,on)=>emit('expand',id,on)"/>
        </ul>
        <template v-if="row.wire?.length">
          <button type="button" class="wire-toggle" :aria-expanded="showWire" @click="showWire=!showWire"><AppIcon name="i-code"/>查看完整实发消息</button>
          <template v-if="showWire">
            <DeckTextWell v-for="w in row.wire" :key="w.index" :label="'实发消息 '+(w.index+1)" :text="JSON.stringify(w.message,null,2)"
              :fields="[['位置','#'+(w.index+1)]]" raw/>
          </template>
        </template>
      </div>
    </Transition>
    <ul v-if="row.mounts?.length" class="tree-guide mounts" aria-label="当轮输入的挂载项">
      <StagePromptRow v-for="child in row.mounts" :key="child.id" :row="child" :open-ids="openIds" @expand="(id,on)=>emit('expand',id,on)"/>
    </ul>
  </li>
</template>
<style scoped>
.prompt-entry{min-width:0;list-style:none}
.prompt-toggle{display:flex;width:100%;min-height:25px;align-items:center;gap:8px;padding:3px 6px;border:0;border-radius:4px;background:transparent;text-align:left;color:#d2d2d2;font:400 13px/18px var(--sans)}
.prompt-toggle:hover,.prompt-toggle[aria-expanded=true]{background:#262626}
.prompt-toggle .ico{--ico:13px;flex:none;color:#a5aaa7}
.leaf-dot{width:5px;height:5px;flex:none;margin:0 4px;border-radius:50%;background:#939994}
.prompt-name{min-width:0;overflow-wrap:anywhere}.slot-tag{margin-left:auto;flex:none;color:#939393;font:400 11.5px/16px var(--mono)}
.prompt-body{margin:2px 2px 5px 6px;min-width:0}
.prompt-body :deep(.text-well){background:#191919;border-radius:4px}
.prompt-body :deep(.well-fields){flex-wrap:nowrap;overflow-x:auto;scrollbar-width:thin;white-space:nowrap;padding:6px 34px 5px 9px}
.prompt-body :deep(.well-fields div){flex:none}
.tree-guide{margin:1px 0 2px 12px;padding:0 0 0 9px;border-left:1px solid #2a2a2a;list-style:none}
.wire-toggle{display:inline-flex;align-items:center;gap:6px;padding:5px 9px;color:#aaa;font-size:12px}.wire-toggle .ico{--ico:13px}
.unfold-enter-active,.unfold-leave-active{transition:opacity 120ms,transform 120ms}
.unfold-enter-from,.unfold-leave-to{opacity:0;transform:translateY(-2px)}
@media(prefers-reduced-motion:reduce){.unfold-enter-active,.unfold-leave-active{transition:none}}
</style>
