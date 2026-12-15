<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { RunInspection } from '@koma/server/api'
import AppIcon from './AppIcon.vue'
import StageStatePath from './StageStatePath.vue'
import { containsPath, display, operations, pathName, relatedMemories, treeRows,
  type StateTree, type TreeNode, type VariableLink, type VariableView } from './state-tree'

const props = defineProps<{
  run:RunInspection; tree?:StateTree; links:VariableLink[]; failed:boolean
}>()
const view = defineModel<VariableView>({required:true})
const emit = defineEmits<{memory:[link:VariableLink]; retry:[]}>()
const current = computed(() => props.run.checkpoints.findIndex(p => p.id === view.value.checkpointId))
const previous = computed(() => props.run.checkpoints[current.value+1])
const active = computed(() => view.value.mode === 'linked'
  ? props.links.filter(link => link.episode.episodeId === view.value.scope?.episodeId) : props.links)
const paths = computed(() => new Set(active.value.map(link => link.path)))
const scopedDeltas = computed(() => {
  const deltas = new Map<string,string>()
  if (view.value.mode === 'linked') {
    for (const link of active.value) if (link.delta) deltas.set(link.path,link.delta)
  }
  return deltas
})
const related = computed(() => relatedMemories(active.value,view.value.path))
const showAll = ref(false)
const open = ref(new Set<string>())
const more = ref(new Set<string>())
const expandedValue = ref<string>()
const list = ref<HTMLElement>()
const rows = computed(() => props.tree && treeRows(props.tree,view.value,paths.value,open.value,more.value))
const selected = computed(() => props.tree?.nodes.get(view.value.path))

function choose(checkpointId: string) {
  const mode = view.value.mode === 'diff' && checkpointId !== props.run.checkpoints.at(-1)?.id ? 'diff' : 'all'
  view.value = {checkpointId,mode,path:''}
}
function toggle(set:Set<string>, path:string) {
  if (!set.delete(path)) set.add(path)
}
function select(node:TreeNode) {
  view.value.path = node.path
  if (node.children.length) toggle(open.value,node.path)
  else expandedValue.value = expandedValue.value === node.path ? undefined : node.path
}
function reveal(node:TreeNode) {
  for (let i=1;i<node.parts.length;i++) open.value.add(pathName(node.parts.slice(0,i)))
}
watch(() => view.value.path, () => { showAll.value = false })
watch([() => props.tree, () => view.value.mode, () => view.value.scope], async ([tree,mode]) => {
  if (!tree) return
  more.value.clear()
  expandedValue.value = undefined
  const changes = [...tree.nodes.values()].filter(node => node.action)
  if (mode === 'linked') {
    open.value.clear()
    for (const path of paths.value) {
      const node = tree.nodes.get(path)
      if (node) reveal(node)
    }
    if (!selected.value?.path || !active.value.some(l => containsPath(l.path,view.value.path))) {
      view.value.path = active.value.find(l => l.mutation.op === 'update')?.path ?? active.value[0]?.path ?? ''
    }
  } else {
    if (mode === 'diff') {
      open.value.clear()
      changes.forEach(reveal)
    }
    if (!selected.value?.path || (mode === 'diff' && !selected.value.count)) view.value.path = changes[0]?.path ?? ''
    if (selected.value) reveal(selected.value)
    if (!view.value.path && tree.root.children.length === 1) open.value.add(tree.root.children[0].path)
  }
  await nextTick()
  list.value?.querySelector('[aria-current="true"]')?.scrollIntoView({block:'nearest'})
}, {immediate:true})

function badge(node:TreeNode) {
  if (view.value.mode === 'linked') {
    const ops = active.value.filter(link => link.path === node.path).map(link => operations[link.mutation.op])
    return [...new Set(ops)].join(' · ')
  }
  if (node.action) return operations[node.action]
  return node.count ? node.count+' 处变化' : ''
}
</script>

<template>
  <section class="variables inspector-page" aria-label="检查点变量">
    <div class="filter-bar">
      <div class="filters stage-segments" :class="{compact:view.scope}" role="group" aria-label="变量范围">
        <button aria-label="全部变量" :aria-pressed="view.mode==='all'" @click="view.mode='all'">全部<span>变量</span></button>
        <button aria-label="仅看变化" :aria-pressed="view.mode==='diff'" :disabled="!previous" @click="view.mode='diff'"><span>仅看</span>变化</button>
        <button v-if="view.scope" aria-label="本幕关联" :aria-pressed="view.mode==='linked'" @click="view.mode='linked'">本幕<span>关联</span></button>
      </div>
      <div class="picker">
        <button :disabled="!previous" aria-label="上一个检查点" @click="previous && choose(previous.id)"><AppIcon class="prev" name="i-chevron"/></button>
        <label class="point">
          <span>{{ run.checkpoints[current]?.label }}</span><AppIcon name="i-chevron"/>
          <select aria-label="检查点" :value="view.checkpointId" @change="choose(($event.target as HTMLSelectElement).value)">
            <option v-for="(point,i) in run.checkpoints" :key="point.id" :value="point.id">{{ run.checkpoints.length-i }} · {{ point.label }}</option>
          </select>
        </label>
        <button :disabled="current<=0" aria-label="下一个检查点" @click="choose(run.checkpoints[current-1].id)"><AppIcon name="i-chevron"/></button>
      </div>
    </div>
    <p v-if="failed" class="empty">无法读取检查点。<button @click="emit('retry')">重新读取</button></p>
    <p v-else-if="!tree" class="empty" role="status">正在读取检查点…</p>
    <template v-else>
      <div class="path"><StageStatePath :path="view.path || '$'"/><span>{{ selected?.action==='remove' ? '已移除' : selected?.type }}</span></div>
      <div class="related">
        <AppIcon name="i-link"/>{{ related.nested?'下级关联记忆':'关联记忆' }}
        <span v-if="!related.links.length">暂无关联分幕</span>
        <button v-for="link in related.links.slice(0,showAll ? undefined : 3)" :key="link.episode.episodeId" @click="emit('memory',link)">
          {{ link.episode.title }}<AppIcon name="i-arrow-up-right"/>
        </button>
        <button v-if="related.links.length>3" @click="showAll=!showAll">{{ showAll?'收起':'另 '+(related.links.length-3)+' 幕' }}</button>
      </div>
      <div ref="list" class="state-scroll" aria-label="变量树">
        <p v-if="!rows?.length" class="empty">{{ view.mode==='linked' ? '「'+view.scope?.title+'」没有可定位的变量' : view.mode==='diff' ? '本次没有变化' : '当前状态为空' }}</p>
        <div v-for="{node,depth,extra} in rows" :key="(extra?'more:':'row:')+node.path" class="line" :style="{'--level': Math.min(depth,6)}">
          <button v-if="extra" class="more" :aria-expanded="more.has(node.path)" @click="toggle(more,node.path)">
            {{ more.has(node.path) ? '收起其余项' : '展开其余 '+extra+' 项' }}
          </button>
          <button v-else class="node" :data-path="node.path" :aria-current="view.path===node.path || undefined"
            :aria-expanded="node.children.length ? open.has(node.path) : undefined" @click="select(node)">
            <AppIcon v-if="node.children.length" name="i-chevron" class="arrow"/>
            <span v-else class="symbol" :class="node.action">{{ node.action && {add:'+',remove:'−',update:'~'}[node.action] }}</span>
            <span class="pair" :class="{clamped:expandedValue!==node.path}">
              <span class="key">{{ node.label }}</span><span class="separator">{{ ['object','array'].includes(node.type) ? ' ' : ': ' }}</span>
              <span v-if="scopedDeltas.has(node.path)" :class="node.type">{{ scopedDeltas.get(node.path) }}</span>
              <template v-else>
                <span v-if="node.action==='update' && view.mode!=='linked'" class="before">{{ display(node.before!) }} → </span><span :class="node.type">{{ display(node.value) }}</span>
              </template>
            </span>
            <AppIcon v-if="paths.has(node.path)" name="i-link" class="linked"/>
            <span class="badge" :class="node.action">{{ badge(node) }}</span>
          </button>
        </div>
      </div>
      <footer class="state-footer">
        <span v-if="view.mode==='linked'">{{ view.scope?.title }} · {{ paths.size }} 个关联变量</span>
        <span v-else-if="previous">对比「{{ previous.label }}」 · {{ tree.root.count }} 处变化</span>
        <span v-else>首个检查点</span>
        <button :disabled="!open.size" @click="open.clear()">全部收起</button>
      </footer>
    </template>
  </section>
</template>

<style scoped>
.picker,.point,.picker button,.related,.related button,.path,.node {display:flex;align-items:center}
.picker {margin-left:auto;gap:3px;max-width:100%;color:var(--fg-2)}
.picker button {justify-content:center;width:25px;height:28px;border-radius:5px}
.picker button:enabled:hover,.point:hover {background:var(--hover)}
.prev {transform:rotate(180deg)}
.point {position:relative;gap:6px;border-radius:5px;min-height:28px;padding:0 3px;max-width:154px}
.point span {overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.point .ico,.node[aria-expanded=true] .arrow {transform:rotate(90deg)}
.point select {position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer}
.point:focus-within {outline:1px solid var(--stage-amber)}
.path {gap:10px;padding:7px 10px;background:var(--field);border-radius:6px;color:var(--fg-3)}
.path code {flex:1}
.related {gap:5px 8px;flex-wrap:wrap;margin:5px 3px 8px;min-height:28px;color:var(--fg-3)}
.related span {color:var(--fg-4)}
.related button {gap:4px;max-width:100%;overflow-wrap:anywhere;color:var(--stage-amber);padding-block:4px}
.related .ico,.node .ico {--ico:14px}
.line {--indent:17px;position:relative;padding-left:calc(var(--level)*var(--indent))}
.line::before {content:"";position:absolute;inset:0 auto 0 10px;width:calc(var(--level)*var(--indent));background:repeating-linear-gradient(to right,#333 0 1px,transparent 1px var(--indent));pointer-events:none}
.node,.more {min-height:29px;padding:4px 6px;border-radius:5px;text-align:left}
.node {width:100%;gap:7px;font:12px/19px var(--mono);color:var(--fg-2)}
.node:hover,.more:hover {background:var(--raised)}
.node[aria-current=true] {background:#382f23;box-shadow:inset 2px 0 var(--stage-amber)}
.arrow,.symbol,.separator,.before,.array,.object,.null,.more {color:var(--fg-3)}
.symbol {width:14px;flex:none;text-align:center}
.pair {min-width:0;white-space:pre-wrap;overflow-wrap:anywhere}
.pair.clamped {display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.number {color:#a8c7ed}.boolean {color:#c8b2e0}
.linked,.update,.badge {color:var(--stage-amber)}
.badge {margin-left:auto;flex:none;font:11px/17px var(--sans)}
.badge:empty {display:none}
.string,.add {color:#a9c8ac}.remove {color:var(--err)}
.more {padding-left:27px}
@container (max-width:380px) {.line{--indent:12px}.node{font-size:11.5px;gap:6px}}
@container (max-width:350px) {.compact button span{display:none}.compact + .picker .point{max-width:calc(100cqw - 200px)}}
@media(pointer:coarse) {.node,.more,.picker button,.point,.related button{min-height:40px}}
</style>
