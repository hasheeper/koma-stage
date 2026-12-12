<script setup lang="ts">
import {onMounted,ref} from 'vue'
const props=defineProps<{label:string;setting:string;initial:number;min:number;max:number;right?:boolean}>()
const handle=ref<HTMLElement>()
const width=ref(props.initial)
let origin:{x:number;width:number}|undefined
const key='koma.layout.'+props.setting
const direction=props.right ? -1 : 1
function resize(value:number,save=true) {
  if (!Number.isFinite(value)) return
  width.value=Math.round(Math.min(props.max,Math.max(props.min,value)))
  handle.value?.parentElement?.style.setProperty('--'+props.setting,width.value+'px')
  if (save) {
    try { localStorage.setItem(key,String(width.value)) } catch { /* In-memory layout only. */ }
  }
}
onMounted(()=>{
  let stored:number=props.initial
  try { stored=Number(localStorage.getItem(key)) || props.initial } catch { /* Default width. */ }
  resize(stored,false)
})
function start(event:PointerEvent) {
  if (event.button!==0) return
  origin={x:event.clientX,width:width.value}
  handle.value?.setPointerCapture(event.pointerId)
}
function move(event:PointerEvent) {
  if (origin) resize(origin.width+direction*(event.clientX-origin.x),false)
}
function end() {
  if (!origin) return
  origin=undefined
  resize(width.value)
}
</script>
<template>
  <div ref="handle" class="resize-handle" role="separator" tabindex="0" aria-orientation="vertical"
    :aria-label="label" :aria-valuemin="min" :aria-valuemax="max" :aria-valuenow="width"
    @pointerdown.prevent="start" @pointermove="move" @lostpointercapture="end"
    @dblclick="resize(initial)" @keydown.home.prevent="resize(initial)"
    @keydown.left.prevent="resize(width-direction*12)" @keydown.right.prevent="resize(width+direction*12)">
  </div>
</template>
<style scoped>
.resize-handle {
  z-index:3;position:relative;width:9px;flex:0 0 9px;margin-inline:-4px;
  cursor:col-resize;touch-action:none;user-select:none;outline:none
}
.resize-handle::before {content:"";position:absolute;inset:0 4px;background:var(--rp-border-dim,#2a2a2a);transition:background .14s}
.resize-handle:is(:hover,:focus-visible,:active)::before {inset-inline:3px;background:#666}
</style>
