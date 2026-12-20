<script setup lang="ts">
import type {ContextControl} from './gm-context'
import type { Snapshot } from '@koma/protocol'
import StageBrand from './StageBrand.vue'
import AppIcon from './AppIcon.vue'
import PopoverMenu from './shared/ui/PopoverMenu.vue'
const props = defineProps<{
  current: Snapshot
  archived?: boolean
  titleScreen?: boolean
  title: string
  busy: boolean
  hiddenEar: boolean
  allAnchors: boolean
  manageModels: boolean
  hasDeck: boolean
  audit: boolean
  compact?:ContextControl
  sending:boolean
}>()
const emit = defineEmits<{
  close: []
  launcher: []
  switch: [id: string]
  reset: []
  fork: [id: string]
  ear: []
  anchors: []
  compact: []
  settings: []
  deck: []
  debug: []
}>()
type CloseMenu = (restoreFocus?: boolean) => void
function selectBranch(close: CloseMenu, id: string) {
  close(true)
  if (id !== props.current.branchId) emit('switch', id)
}
function choose(close: CloseMenu, action: () => void) {
  close(true)
  action()
}
</script>
<template>
  <header class="ask-head">
    <slot name="location"><StageBrand :busy="busy" compact/></slot>
    <div class="ask-head-actions">
      <PopoverMenu v-if="!archived" id="stage-session" label="开局与分支" side="right" compact pointer-focus="menu">
        <template #trigger="{open,toggle}">
          <button type="button" class="icon-action" aria-label="当前分支" :data-tip="current.branches.find(branch=>branch.id===current.branchId)?.name ?? '开局与分支'"
            aria-haspopup="menu" :aria-expanded="open" @click="toggle"><AppIcon name="i-branch"/></button>
        </template>
        <template #default="{close}">
          <p class="menu-label">{{ title }}</p>
          <button v-for="b in current.branches" :key="b.id" class="menu-item" role="menuitemradio"
            :aria-checked="b.id===current.branchId" @click="selectBranch(close,b.id)">
            <AppIcon name="i-branch"/>{{ b.name }}<AppIcon v-if="b.id===current.branchId" class="trailing" name="i-check"/>
          </button>
          <hr/>
          <button role="menuitem" class="menu-item" @click="choose(close,()=>emit('fork',current.checkpointId))"><AppIcon name="i-branch"/>从当前处分叉</button>
          <button role="menuitem" class="menu-item" @click="choose(close,()=>emit('reset'))"><AppIcon name="i-reset"/>从本轮起点分叉</button>
        </template>
      </PopoverMenu>
      <PopoverMenu id="stage-more" label="工作台选项" side="right" compact pointer-focus="menu">
        <template #trigger="{ open, toggle }"
          ><button
            class="icon-action" data-tip="更多"
            aria-label="工作台选项"
            aria-haspopup="menu"
            :aria-expanded="open"
            @click="toggle"
          >
            <AppIcon name="i-more" /></button
        ></template>
        <template #default="{ close }">
          <button v-if="!titleScreen && (!archived || hasDeck)" class="menu-item deck-menu-item" role="menuitem" @click="choose(close, () => emit('deck'))">
            <AppIcon name="i-layers"/><span>{{ hasDeck ? '本场装配台' : '变量与记忆' }}</span>
          </button>
          <button v-if="compact" class="menu-item" role="menuitem" :disabled="sending || !!compact.disabled"
            :title="compact.disabled" @click="choose(close,()=>emit('compact'))">
            <AppIcon :name="compact.action==='stop'?'i-stop':'i-messages'"/>
            {{ compact.label }}<small v-if="compact.disabled" class="trailing">{{ compact.disabled }}</small>
          </button>
          <button v-if="manageModels" class="menu-item" role="menuitem" @click="choose(close, () => emit('settings'))"><AppIcon name="i-model"/>模型与供应商</button>
          <button
            role="menuitem"
            class="menu-item"
            :disabled="!audit"
            @click="choose(close, () => emit('debug'))"
          >
            <AppIcon name="i-file" />最近一次调用
          </button>
          <button
            role="menuitemcheckbox"
            :aria-checked="allAnchors"
            class="menu-item"
            @click="choose(close, () => emit('anchors'))"
          >
            <AppIcon name="i-branch" />显示全部可分叉楼层<AppIcon
              v-if="allAnchors"
              name="i-check"
              class="trailing"
            />
          </button>
          <button
            role="menuitem"
            class="menu-item"
            @click="choose(close, () => emit('ear'))"
          >
            <AppIcon :name="hiddenEar ? 'i-eye' : 'i-eye-off'" />{{
              hiddenEar ? '显示' : '隐藏'
            }}边缘入口
          </button>
          <button role="menuitem" class="menu-item" @click="choose(close,()=>emit('launcher'))">
            <AppIcon name="i-back"/>返回启动器
          </button>
        </template>
      </PopoverMenu>
      <button class="icon-action" aria-label="收起工作台" data-tip="收起工作台" @click="emit('close')">
        <AppIcon name="i-close" />
      </button>
    </div>
  </header>
</template>
<style scoped>
.ask-head {
  display: flex;
  flex: none;
  align-items: center;
  gap: 7px;
  height: 48px;
  padding: 0 12px 0 18px;
  background: var(--topbar);
  border-bottom: 1px solid var(--line);
}
.ask-head-actions {margin-left:auto;display:flex;align-items:center;gap:4px;flex:none}
.ask-head .icon-action:not(:hover, :focus-visible, [aria-expanded=true]) {color:var(--fg-3)}
.deck-menu-item {white-space:nowrap}
</style>
