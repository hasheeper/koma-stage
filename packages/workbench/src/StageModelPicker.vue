<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import PopoverMenu from './shared/ui/PopoverMenu.vue'
import AppIcon from './AppIcon.vue'
import { changeBinding, draftFrom, roles, roleLabel, type Role, type ModelCenter, type Slots } from './host-models'
const props = defineProps<{ center: ModelCenter }>()
const emit = defineEmits<{ manage: [] }>()
const settings = computed(() => props.center.current.value!)
const picking = ref<Role>(),
  busy = ref(false),
  error = ref('')
const title = computed(() =>
  settings.value.mode === 'mock'
    ? 'Mock · GM / Writer'
    : roles
        .slice(0, 2)
        .map((r) => roleLabel[r] + ' · ' + settings.value.slots[r]?.modelId)
        .join(' / '),
)
type Close = (focus?: boolean) => void
function opened() {
  picking.value = undefined
  error.value = ''
}
async function pickRole(role?: Role) {
  picking.value = role
  await nextTick()
  document
    .querySelector<HTMLElement>('#stage-model-picker button:not(:disabled)')
    ?.focus({ preventScroll: true })
}
async function commit(close: Close, change: (d: ReturnType<typeof draftFrom>) => void) {
  if (busy.value) return
  const d = draftFrom(settings.value)
  change(d)
  busy.value = true
  error.value = ''
  try {
    await props.center.save(d)
    close(true)
  } catch (e) {
    error.value = e instanceof Error ? e.message : '保存未成功'
  } finally {
    busy.value = false
  }
}
function choose(close: Close, role: Role, selected: Slots[Role]) {
  void commit(close, (d) => {
    d.slots[role] = changeBinding(d.slots[role],selected,d.providers.find(p=>p.id===selected?.providerId)?.protocol)
  })
}
function setMode(close: Close, mode: 'mock' | 'live') {
  void commit(close, (d) => {
    d.mode = mode
  })
}
function manage(close: Close) {
  close(true)
  emit('manage')
}
</script>
<template>
  <PopoverMenu
    id="stage-model-picker"
    label="模型快速切换"
    side="up"
    compact
    pointer-focus="menu"
    @opened="opened"
  >
    <template #trigger="{ open, toggle }">
      <button
        class="ask-model"
        type="button"
        aria-label="模型快速切换"
        :aria-description="title"
        aria-haspopup="menu"
        :aria-expanded="open"
        @click="toggle"
      >
        <AppIcon name="i-model" /><span>{{ title }}</span
        ><AppIcon class="chev" name="i-down" />
      </button>
    </template>
    <template #default="{ close }">
      <template v-if="!picking">
        <p class="menu-label">运行模式</p>
        <button
          v-for="m in ['live', 'mock'] as const"
          :key="m"
          class="menu-item"
          role="menuitemradio"
          :aria-checked="settings.mode === m"
          :disabled="busy"
          @click="setMode(close, m)"
        >
          {{ m === 'live' ? 'Live · 真实模型' : 'Mock · 调试替身'
          }}<AppIcon v-if="settings.mode === m" class="trailing" name="i-check" />
        </button>
        <hr />
        <button v-for="r in roles" :key="r" class="menu-item" role="menuitem" @click="pickRole(r)">
          {{ roleLabel[r]
          }}<span class="selection">{{
            settings.slots[r]?.modelId || (r === 'fast' ? '跟随 Writer' : '未绑定')
          }}</span
          ><AppIcon name="i-chevron" />
        </button>
      </template>
      <template v-else>
        <button role="menuitem" class="menu-item" @click="pickRole()">
          <AppIcon name="i-back"/>返回 · {{ roleLabel[picking] }}
        </button>
        <button
          v-if="picking === 'fast'"
          class="menu-item"
          role="menuitemradio"
          :aria-checked="!settings.slots.fast"
          :disabled="busy"
          @click="choose(close, 'fast', null)"
        >
          跟随 Writer
        </button>
        <template v-for="p in settings.providers" :key="p.id"
          ><p class="menu-label">{{ p.name }}</p>
          <button
            v-for="m in p.models"
            :key="m"
            class="menu-item"
            role="menuitemradio"
            :disabled="busy"
            :aria-checked="
              settings.slots[picking]?.providerId === p.id && settings.slots[picking]?.modelId === m
            "
            @click="choose(close, picking, { providerId: p.id, modelId: m })"
          >
            {{ m }}
          </button>
        </template>
      </template>
      <p v-if="error" class="picker-error" role="alert">{{ error }}</p>
      <hr />
      <button class="menu-item" role="menuitem" @click="manage(close)">管理模型</button>
    </template>
  </PopoverMenu>
</template>
<style scoped>
.ask-model {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 27px;
  min-width: 0;
  max-width: 100%;
  padding: 0 6px;
  color: var(--fg-3);
  border-radius: 5px;
}
.ask-model:hover {
  background: var(--hover);
  color: var(--fg);
}
.ask-model span,
.selection {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.ask-model .ico {
  width: 14px;
  flex: none;
}
.ask-model .chev {
  width: 11px;
  transform: rotate(180deg);
}
.selection {
  margin-left: auto;
  color: var(--fg-3);
  font-size: 11px;
}
.picker-error {
  max-width: 215px;
  padding: 4px 10px;
  color: var(--err);
  font-size: 12px;
}
:deep(#stage-model-picker) {
  max-height: min(65vh, 480px);
  overflow-y: auto;
  min-width: 215px;
}
</style>
