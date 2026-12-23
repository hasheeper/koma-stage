<script setup lang="ts">
import { ref, computed, nextTick, watch, watchEffect, onMounted, onBeforeUnmount } from 'vue'
import { inspectorKey,identity } from '@koma/protocol'
import StageInspector from './StageInspector.vue'
import { surface,client,workKey } from './surface'
import { setTabBrand } from './branding'
const frame = ref<HTMLIFrameElement | null>(null),
  panel = ref<HTMLDialogElement | null>(null),
  ear = ref<HTMLButtonElement | null>(null)
const hiddenEar = ref(false)
const closing = ref(false)
const inspector = ref<InstanceType<typeof StageInspector>>()
function backOrClose() {
  if (!inspector.value?.returnOneLevel()) void close()
}
const open = ref(false),
  source = ref<'game' | 'ear'>('ear')
const narrow = matchMedia('(max-width:600px)')
const desk = surface(
  () => frame.value,
  () => toggle('game'),
  async () => {
    await show('game')
    return inspector.value?.configureModels() ?? false
  },
  ()=>void leave(),
)
const exitDialog=ref<HTMLDialogElement>()
const leaving=ref(false)
function lobby() {
  stop()
  location.replace('/?work='+encodeURIComponent(workKey))
}
async function leave(confirmed=false) {
  if (!current.value || leaving.value) return
  leaving.value=true
  try {
    const response=await client.api.unmount.$post({json:{...identity.parse(current.value),confirmed}})
    if (!response.ok) throw Error()
    if ((await response.json()).left) lobby()
    else exitDialog.value?.showModal()
  } catch {
    exitDialog.value?.close()
    error.value='无法确认当前进度，请重新打开会话。'
  } finally {
    leaving.value=false
  }
}
const { config, current, ready, error, records, start, stop, restore } = desk
watchEffect(() => {
  const value = config.value
  if (value) setTabBrand({ appId: value.appId, title: value.vocabulary.title || value.appId })
})
const busy = computed(() =>
  [...records.value.values()].some((es) => {
    const last = es.at(-1)
    return (
      last &&
      last.mountEpoch === current.value?.mountEpoch &&
      !['done', 'failed', 'cancelled'].includes(last.kind)
    )
  }),
)
const params = new URLSearchParams(location.search)
let requested = params.get('inspector') === 'open' || params.get('view') === 'runtime'
watch(ready, (v) => {
  if (v && requested) {
    requested = false
    void show('ear')
  }
})
const active = computed(
  () => current.value?.branches.find((b) => b.id === current.value?.branchId)?.name,
)
async function show(origin: 'ear' | 'game') {
  if (!ready.value || !config.value?.capabilities.inspector) return
  source.value = origin
  open.value = true
  const d = panel.value!
  if (!d.open) {
    if (narrow.matches) d.showModal()
    else d.show()
  }
  await nextTick()
  d.focus({ preventScroll: true })
}
async function close() {
  const dialog = panel.value
  if (!open.value || closing.value || !dialog) return
  closing.value = true
  dialog.inert = true
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    await dialog
      .animate([{ transform: getComputedStyle(dialog).transform }, { transform: 'translateX(100%)' }], {
        duration: 160,
        easing: 'ease-in',
      })
      .finished.catch(() => {})
  }
  dialog.close()
  dialog.inert = false
  open.value = false
  closing.value = false
  await nextTick()
  if (source.value === 'game' || hiddenEar.value) {
    frame.value?.focus()
    restore()
  } else ear.value?.focus()
  desk.finishModelRecovery()
}
function toggle(origin: 'ear' | 'game') {
  if (open.value) close()
  else void show(origin)
}
function keys(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing || document.querySelector('.ask-debug[open]')) return
  if (inspectorKey(e, /Mac/.test(navigator.platform)) && config.value?.capabilities.inspector) {
    e.preventDefault()
    toggle('ear')
  } else if (open.value && e.key === 'Escape' && !document.querySelector(':popover-open')) {
    e.preventDefault()
    backOrClose()
  }
}
function reload() {
  location.reload()
}
function resize() {
  const drawer = panel.value
  if (!open.value || !drawer || drawer.matches(':modal') === narrow.matches) return
  // Reopening the drawer while its audit dialog is active would cover the dialog.
  const audit = drawer.querySelector('.ask-debug[open]')
  if (audit) {
    audit.addEventListener('close', resize, { once: true })
    return
  }
  drawer.close()
  if (narrow.matches) drawer.showModal()
  else drawer.show()
  drawer.focus()
}
onMounted(() => {
  void start()
  window.addEventListener('keydown', keys)
  narrow.addEventListener('change', resize)
})
onBeforeUnmount(() => {
  stop()
  window.removeEventListener('keydown', keys)
  narrow.removeEventListener('change', resize)
})
</script>
<template>
  <iframe
    v-if="config && !(error && !ready)"
    ref="frame"
    :src="config.surface"
    title="游戏观察舱"
    allow="autoplay; fullscreen"
  ></iframe>
  <button
    v-if="config?.capabilities.inspector && ready && !open && !hiddenEar"
    class="ear"
    ref="ear"
    aria-label="打开观测工作台"
    @click="show('ear')"
  >
    <i :class="{ busy }"></i>{{ active }}
  </button>
  <dialog ref="panel" class="panel" tabindex="-1" aria-label="观测工作台" @cancel.prevent="backOrClose">
    <StageInspector v-if="open && ready"
      ref="inspector"
      :desk="desk"
      :active="open"
      :hidden-ear="hiddenEar"
      @close="close"
      @launcher="leave()"
      @ear="hiddenEar = !hiddenEar"
      @models-closed="desk.hasModelRecovery() && close()"
    />
  </dialog>
  <dialog ref="exitDialog" class="stage-prompt" aria-label="返回启动器">
    <h3>停止当前演算并返回启动器？</h3>
    <p>已提交的进度会保留。待办结算将在下次进入时继续。</p>
    <footer><button @click="exitDialog?.close()">留在游戏</button><button class="stage-primary" @click="leave(true)">停止并返回</button></footer>
  </dialog>
  <div v-if="error" class="error" role="alert">
    {{ error }} <button @click="lobby">返回启动器</button> <button @click="reload">重新打开</button>
  </div>
</template>
