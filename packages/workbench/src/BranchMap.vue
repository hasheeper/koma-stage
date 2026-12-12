<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import AppIcon from './AppIcon.vue'
type Node={id:string;name:string;source:string|null;floors:number}
const props=defineProps<{nodes:Node[];selected:string;current:string}>()
const emit=defineEmits<{select:[id:string]}>()
// rp-style-lab · BranchManagerView
const size={width:190,height:48,gap:18,row:64,pad:22}
const graph=ref<HTMLElement>()
const scale=ref(1)
const layout=computed(()=>{
  const byId=new Map(props.nodes.map(node=>[node.id,node]))
  const nodes:{node:Node;x:number;y:number;parent?:string}[]=[]
  const edges:{id:string;path:string}[]=[]
  const path=new Set<string>()
  let current=byId.get(props.selected)
  while (current) {
    path.add(current.id)
    current=current.source ? byId.get(current.source) : undefined
  }

  function place(node:Node,depth:number) {
    const x=size.pad+depth*(size.width+size.gap)
    const y=size.pad+nodes.length*size.row
    nodes.push({node,x,y,parent:byId.get(node.source ?? '')?.name})
    for (const child of props.nodes.filter(item=>item.source===node.id)) {
      const to=size.pad+nodes.length*size.row+size.height/2
      const half=size.gap/2
      edges.push({id:child.id,path:`M${x+size.width} ${y+size.height/2} h${half} V${to} h${half}`})
      place(child,depth+1)
    }
  }
  for (const node of props.nodes) if (!node.source || !byId.has(node.source)) place(node,0)
  return {
    nodes,edges,path,
    width:Math.max(...nodes.map(n=>n.x))+size.width+size.pad,
    height:size.pad*2+(nodes.length-1)*size.row+size.height,
  }
})
function center() {
  const el=graph.value
  const node=layout.value.nodes.find(n=>n.node.id===props.selected)
  if (!el || !node) return
  el.scrollLeft=(node.x+size.width/2)*scale.value-el.clientWidth/2
  el.scrollTop=(node.y+size.height/2)*scale.value-el.clientHeight/2
}
watch([graph,()=>props.selected,scale],center,{flush:'post'})
function zoom(step:number) {
  scale.value=Math.min(1.6,Math.max(.7,Math.round((scale.value+step)*10)/10))
}
let drag:{x:number;y:number}|undefined
function pan(event:PointerEvent) {
  if (!graph.value || (event.target as HTMLElement).closest('button') || event.button!==0) return
  graph.value.setPointerCapture(event.pointerId)
  drag={x:event.clientX+graph.value.scrollLeft,y:event.clientY+graph.value.scrollTop}
}
function move(event:PointerEvent) {
  if (!graph.value || !drag) return
  graph.value.scrollLeft=drag.x-event.clientX
  graph.value.scrollTop=drag.y-event.clientY
}
</script>
<template>
  <section class="records-hub-panel branch-map-panel" aria-label="分支谱系">
    <div class="branch-map-panel-head">
      <h2>分支谱系 <small>{{nodes.length}} 条</small></h2>
      <div class="branch-map-tools">
        <button aria-label="缩小" data-tip="缩小" class="icon-action" :disabled="scale<=.7" @click="zoom(-.1)"><AppIcon name="i-zoom-out"/></button>
        <button aria-label="定位当前分支" data-tip="定位当前分支" class="icon-action" @click="scale=1;center()"><AppIcon name="i-focus"/></button>
        <button aria-label="放大" data-tip="放大" class="icon-action" :disabled="scale>=1.6" @click="zoom(.1)"><AppIcon name="i-zoom-in"/></button>
      </div>
    </div>
    <div ref="graph" class="branch-map-viewport" @pointerdown="pan" @pointermove="move" @lostpointercapture="drag=undefined">
      <div class="branch-map-frame" :style="{width:layout.width*scale+'px',height:layout.height*scale+'px'}">
        <div class="branch-map-canvas" :style="{transform:'scale('+scale+')'}">
          <svg class="branch-map-lines" :width="layout.width" :height="layout.height" aria-hidden="true">
            <path v-for="edge in layout.edges" :key="edge.id" :d="edge.path" class="branch-map-line" :class="{'is-path':layout.path.has(edge.id)}"/>
          </svg>
          <button v-for="{node,x,y,parent} in layout.nodes" :key="node.id" class="branch-map-node"
            :style="{'--branch-map-x':x+'px','--branch-map-y':y+'px'}"
            :aria-pressed="node.id===selected" @click="emit('select',node.id)">
            <span class="branch-tree-dot" aria-hidden="true"/>
            <span class="branch-map-copy"><strong>{{node.name}}</strong>
              <em>{{node.id===current ? '最近游玩' : parent ? '来自 '+parent : '独立开局'}}</em>
            </span>
            <span v-if="node.floors" class="branch-map-count">{{node.floors}} 层</span>
          </button>
        </div>
      </div>
    </div>
  </section>
</template>
<style scoped>
.branch-map-panel {margin-bottom:10px}
.branch-map-panel-head,.branch-map-tools,h2 {display:flex;align-items:center}
.branch-map-panel-head {justify-content:space-between;padding:4px 11px 4px 12px}
h2 {gap:8px;font-size:12px;font-weight:550;color:#d4d4d4}
.branch-map-tools {gap:3px}
.branch-map-viewport {
  position:relative;
  overflow:auto;
  max-height:clamp(196px,30vh,332px);
  scrollbar-width:thin;
  border-top:1px solid var(--ui-border-section);
  border-radius:0 0 7px 7px;
  background-color:var(--rp-bg-main);
  cursor:grab;
  touch-action:none;
  user-select:none;
}
.branch-map-viewport:active {cursor:grabbing}
.branch-map-frame {position:relative;overflow:hidden}
.branch-map-canvas {position:absolute;inset:0;transform-origin:0 0}
.branch-map-lines {position:absolute;inset:0;pointer-events:none}
.branch-map-line {fill:none;stroke:#454545;stroke-width:1}
.branch-map-line.is-path {stroke:#707070}
.branch-map-node {
  position:absolute;
  top:var(--branch-map-y);
  left:var(--branch-map-x);
  display:flex;
  align-items:center;
  gap:11px;
  width:v-bind('size.width+"px"');
  height:v-bind('size.height+"px"');
  padding:0 11px;
  text-align:left;
  line-height:1.4;
  border:1px solid #ffffff16;
  border-radius:6px;
  background:var(--raised);
  transition:var(--ui-transition-fast);
}
.branch-map-node[aria-pressed=true] {border-color:#484848;background:var(--selected)}
.branch-map-node:hover {border-color:#ffffff38;background:var(--hover)}
.branch-tree-dot {width:5px;height:5px;flex:none;border-radius:50%;border:1px solid #686868}
.branch-map-node[aria-pressed=true] .branch-tree-dot {background:var(--stage-marker);border:0}
.branch-map-copy {flex:1;min-width:0}
.branch-map-copy strong,.branch-map-copy em {display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.branch-map-copy strong {font-size:12px;font-weight:550;color:#dedede}
.branch-map-copy em,.branch-map-count {font:400 11.5px/1.5 var(--sans);color:var(--rp-text-sub)}
.branch-map-node[aria-pressed=true] em {color:#aaa}
</style>
