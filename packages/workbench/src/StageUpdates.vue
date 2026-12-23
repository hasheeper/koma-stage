<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue'
import type { UpdateStatus } from '@koma/server/updates'
import AppIcon from './AppIcon.vue'
import type { Work } from './LibraryHome.vue'
import { productBrand } from './branding'

type Scope = 'stage' | 'app'
type Action = 'check' | 'download' | 'restart' | 'rollback'
const props = defineProps<{ work?: Work; reopened: boolean }>()
const emit = defineEmits<{ status: [value: UpdateStatus] }>()
const dialog = ref<HTMLDialogElement>()
const scope = ref<Scope>('app')
const state = shallowRef<UpdateStatus>()
const message = ref('')
const requesting = ref<Action>()
const reading = ref(false)
const rollback = ref(false)
const expanded = ref(false)
const showResult = ref(props.reopened)

const isWork = computed(() => scope.value === 'app')
const brand = computed(() => {
  if (!isWork.value) return productBrand()
  const appId = state.value?.appId ?? props.work?.appId ?? ''
  const title = props.work?.problem ? '' : props.work?.title
  return productBrand({ appId, title: title || appId || '作品' })
})
const currentVersion = computed(() => isWork.value ? state.value?.release : state.value?.stageVersion)
const target = computed(() => isWork.value ? state.value?.target : undefined)
const plan = computed(() => isWork.value ? state.value?.plan : undefined)
const host = computed(() => isWork.value ? undefined : state.value?.host)
const available = computed(() => {
  if (!isWork.value) return host.value?.version
  if (plan.value?.kind !== 'up_to_date') return target.value?.release
})
const notes = computed(() => {
  if (!isWork.value) return host.value?.notes ?? state.value?.stageNotes
  if (available.value || target.value?.release === currentVersion.value) return target.value?.notes
})
const page = computed(() => host.value?.releasePageUrl ??
  (plan.value?.kind === 'full_required' ? target.value?.releasePageUrl : undefined))
const pending = computed(() => isWork.value && state.value?.pending)
const downloading = computed(() => isWork.value && state.value?.downloading)
const restarting = computed(() => requesting.value === 'restart' || requesting.value === 'rollback')
const result = computed(() => {
  if (isWork.value && (showResult.value || state.value?.broken)) return state.value?.result
})
// A failed download leaves the signed feed available. Only the work reports that failure.
const failure = computed(() => {
  if (message.value) return message.value
  if (isWork.value || !state.value?.plan) return state.value?.error
})
const checking = computed(() => requesting.value === 'check' ||
  (!failure.value && (!state.value?.ready || state.value.checking)))
const status = computed(() => {
  if (restarting.value) return '正在重启…'
  if (rollback.value) return '回退到 v' + state.value?.previous + '？'
  if (pending.value) return 'v' + pending.value + ' 已通过校验'
  if (downloading.value) return state.value?.received === target.value?.sizeBytes ? '正在校验补丁…' : '正在下载补丁'
  if (checking.value) return '正在检查更新…'
  if (failure.value) return target.value && available.value ? '补丁下载失败' : '检查更新失败'
  if (state.value?.offline) return '联网检查已关闭'
  if (plan.value?.kind === 'repair') return '当前版本需要修复'
  if (available.value) return '发现新版本 v' + available.value
  if (isWork.value && state.value?.broken) return '当前版本无法启动'
  return state.value?.plan ? '已是最新版本' : '尚未检查更新'
})
const lastCheck = computed(() => {
  const time = state.value?.checkedAt
  if (!time) return
  const date = new Date(time)
  const day = date.toDateString() === new Date().toDateString() ? '今天' : date.toLocaleDateString('zh-CN')
  return day + ' ' + date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
})
const canCheck = computed(() => !state.value?.offline && !pending.value && !downloading.value && !rollback.value && !restarting.value)
const canDownload = computed(() => plan.value?.kind === 'app_patch' || plan.value?.kind === 'repair')
const busy = computed(() => reading.value || !!requesting.value || state.value?.downloading ||
  state.value?.checking || (state.value?.ready === false && !message.value))
const mb = (value: number) => (value / 1000000).toFixed(1) + ' MB'
const endpoint = '/api/updates/'
let timer: ReturnType<typeof setTimeout>
let mounted = true

async function read(): Promise<UpdateStatus> {
  const response = await fetch(endpoint + 'status', { cache: 'no-store', signal: AbortSignal.timeout(2500) })
  if (!response.ok) throw Error('本地服务连接失败')
  return response.json()
}

function display(status: UpdateStatus) {
  if (!mounted) return
  state.value = status
  emit('status', status)
  clearTimeout(timer)
  if (status.downloading || status.checking || !status.ready) {
    timer = setTimeout(refresh, 400)
  }
}

async function refresh() {
  if (reading.value) return
  reading.value = true
  try {
    display(await read())
  } catch {
    message.value = '暂时无法连接本地服务，请稍后重试。'
    state.value = undefined
  } finally {
    reading.value = false
  }
}

async function waitForBoot(previous: string) {
  const deadline = Date.now() + 90000
  while (mounted && Date.now() < deadline) {
    await new Promise(done => setTimeout(done, 500))
    const status = await read().catch(() => undefined)
    // A fallback also has a new boot id, even when the old release is still running.
    if (status?.ready && status.bootId !== previous) {
      location.replace('/?updates=done')
      return
    }
  }
  throw Error('等待重启超时，请重新打开启动器。')
}

async function request(action: Action) {
  if (requesting.value) return
  message.value = ''
  requesting.value = action
  rollback.value = false
  clearTimeout(timer)
  try {
    const response = await fetch(endpoint + action, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appId: state.value?.appId }), signal: AbortSignal.timeout(8000),
    })
    const data = await response.json()
    if (!response.ok) {
      if (data.code === 'BUSY') throw Error('还有任务正在执行，请在本轮结束后重试。')
      throw Error(data.message ?? '操作未完成，请重新检查更新。')
    }
    if (restarting.value) await waitForBoot(data.bootId)
    else display(data)
  } catch (error) {
    if (action === 'check' || isWork.value) {
      message.value = error instanceof Error ? error.message : '请稍后重试'
    }
    await refresh()
  } finally {
    requesting.value = undefined
  }
}

function open(view: Scope) {
  scope.value = view
  expanded.value = false
  rollback.value = false
  dialog.value?.showModal()
}
function show(view: Scope) {
  open(view)
  message.value = ''
  if (!requesting.value) void refresh()
}
defineExpose({ show })
onMounted(async () => {
  await refresh()
  if (props.reopened || state.value?.broken) open('app')
  if (state.value && !state.value.offline && !state.value.pending && !state.value.downloading) {
    void request('check')
  }
})
onUnmounted(() => {
  mounted = false
  clearTimeout(timer)
})
</script>

<template>
  <dialog ref="dialog" class="updates" :class="{ work: isWork }" aria-labelledby="updates-title"
    @cancel="restarting && $event.preventDefault()" @close="showResult = false">
    <header>
      <img v-if="brand.icon" :key="brand.icon" class="mark" :src="brand.icon" alt=""
        @error="($event.target as HTMLImageElement).hidden = true"/>
      <div class="product">
        <div class="title-row">
          <h2 id="updates-title" tabindex="-1" autofocus>{{ brand.title }}</h2>
          <a v-for="link in brand.links" :key="link.url" class="icon-action" :href="link.url"
            target="_blank" rel="noopener noreferrer" :aria-label="brand.title + ' · ' + link.label + '（在新标签页打开）'"
            :data-tip="link.label" data-tip-below>
            <AppIcon :name="'i-' + link.icon"/>
          </a>
        </div>
        <div class="meta">
          <span v-if="currentVersion" class="version">v{{ currentVersion }}</span>
          <span role="status">
            <AppIcon v-if="checking || restarting" name="i-refresh" class="spin"/>
            <AppIcon v-else-if="failure || plan?.kind === 'repair' || (isWork && state?.broken)" name="i-alert" class="alert"/>
            <AppIcon v-else-if="rollback" name="i-history"/>
            <AppIcon v-else-if="pending || (!available && state?.plan)" class="success" name="i-check"/>
            <AppIcon v-else-if="available" name="i-down"/>
            <AppIcon v-else name="i-info"/>
            {{ status }}
          </span>
        </div>
      </div>
      <button class="icon-action" aria-label="关闭" :disabled="restarting" @click="dialog?.close()">
        <AppIcon name="i-close"/>
      </button>
    </header>
    <p v-if="failure" role="alert">{{ failure }}</p>
    <p v-if="result && !restarting" :class="{ alert: state?.broken || result.includes('失败') }">{{ result }}</p>
    <template v-if="!restarting">
      <template v-if="rollback">
        <p>保留当前存档和模型设置。</p>
        <footer>
          <button class="action" @click="rollback = false">取消</button>
          <button class="action primary" :disabled="busy" @click="request('rollback')">确认回退并重启</button>
        </footer>
      </template>
      <footer v-else-if="pending">
        <button class="action" @click="dialog?.close()">稍后重启</button>
        <button class="action primary" :disabled="busy" @click="request('restart')">应用并重启</button>
      </footer>
      <template v-else-if="downloading && state && target">
        <progress :value="state.received" :max="target.sizeBytes" aria-label="下载补丁"/>
        <p class="bytes">{{ mb(state.received) }} / {{ mb(target.sizeBytes) }}</p>
      </template>
      <template v-else>
        <p v-if="plan?.kind === 'full_required'" class="warning">{{ plan.reason }}，请下载完整包。</p>
        <template v-if="available">
          <p v-for="note in target?.migrationNotes" :key="note">{{ note }}</p>
        </template>
        <section v-if="notes?.length" class="log">
          <button aria-label="更新日志" :aria-expanded="expanded" aria-controls="update-notes" @click="expanded = !expanded">
            <span class="log-title">
              更新日志
              <span v-if="expanded || available" class="version">v{{ available ?? currentVersion }}</span>
              <span class="toggle">{{ expanded ? '收起' : '展开' }}<AppIcon name="i-chevron"/></span>
            </span>
            <span v-if="!expanded" class="preview">{{ notes.slice(0, 2).join('\n') }}</span>
          </button>
          <ul id="update-notes" v-show="expanded">
            <li v-for="(note, index) in notes" :key="index">{{ note }}</li>
          </ul>
        </section>
        <footer v-if="canCheck || (isWork && state?.previous) || page || canDownload">
          <button v-if="isWork && state?.previous" class="back" :disabled="busy" @click="rollback = true">
            <AppIcon name="i-history"/>回退到上一版
          </button>
          <span v-else-if="lastCheck && canCheck" class="last-check">
            <AppIcon name="i-reset"/>上次检查<time>{{ lastCheck }}</time>
          </span>
          <button v-if="canCheck" class="check" :disabled="busy || !!state?.pending" @click="request('check')">
            <AppIcon name="i-refresh"/>检查更新
          </button>
          <a v-if="page" class="action primary" :href="page" target="_blank" rel="noopener noreferrer">
            {{ isWork ? '下载完整包与迁移说明' : '下载 Koma Stage' }}<AppIcon name="i-arrow-up-right"/>
          </a>
          <button v-else-if="canDownload && target" class="action primary" :disabled="busy"
            :aria-label="plan?.kind === 'repair' ? '重新下载修复' : '下载补丁'" @click="request('download')">
            <AppIcon name="i-down"/>{{ plan?.kind === 'repair' ? '重新下载修复' : '下载补丁' }} · {{ mb(target.sizeBytes) }}
          </button>
        </footer>
      </template>
    </template>
  </dialog>
</template>

<style scoped>
.updates {
  --accent: var(--stage-amber);
  width: min(512px, calc(100vw - 32px));
  max-height: calc(100dvh - 40px);
  padding: 25px 28px 16px;
  font: 400 13px/1.65 var(--sans);
  font-variant-numeric: tabular-nums;
  color: var(--fg);
  background: var(--raised);
  border: 1px solid var(--line-2);
  border-radius: 12px;
  box-shadow: 0 12px 36px #0005;
  overflow: auto;
  overscroll-behavior: contain;
}
.updates.work { --accent: #87d8cd }
.updates::backdrop { background: #0007 }
header, .title-row, .meta, [role=status], footer, .log-title, .toggle, .action, .back, .check, .last-check {
  display: flex;
  align-items: center;
  gap: 8px;
}
header { gap: 15px }
.mark { flex: none; width: 40px; height: 40px; object-fit: contain }
.product { min-width: 0 }
.title-row { flex-wrap: wrap; gap: 4px 2px }
h2 { margin-right: 4px; font-size: 16px; font-weight: 500; line-height: 1.5; outline: none; overflow-wrap: anywhere }
.icon-action { color: var(--fg-3); --ico: 16px }
.title-row .icon-action { margin-block: -2px; text-decoration: none }
header > .icon-action { align-self: flex-start; margin: -8px -9px 0 auto }
.meta { flex-wrap: wrap; gap: 4px 12px; margin-top: 4px; font-size: 12px }
.version, .bytes { color: var(--fg-3); font-size: 12px; font-weight: 400; line-height: 1.5; overflow-wrap: anywhere }
.meta .version { border-right: 1px solid var(--line-2); padding-right: 12px; line-height: 13px }
[role=status] { gap: 5px; color: var(--fg-2); overflow-wrap: anywhere }
[role=status] .ico { --ico: 14px; color: var(--accent) }
[role=status] .success { color: #8ad3ae; stroke-width: 1.8 }
p { margin-top: 16px; color: var(--fg-2); overflow-wrap: anywhere }
.warning { color: var(--stage-amber) }
[role=alert], .updates .alert { color: var(--err) }
.log { margin-top: 21px; padding-top: 17px; border-top: 1px solid var(--line) }
.log button { display: block; width: 100%; text-align: left }
.log-title { font-size: 13px; font-weight: 500; min-height: 22px }
.toggle { margin-left: auto; gap: 4px; flex: none; font-size: 12px; font-weight: 400; color: var(--fg-3); --ico: 13px }
.log button:is(:hover,:focus-visible) .toggle { color: var(--fg) }
.toggle .ico { transform: rotate(90deg) }
.log [aria-expanded=true] .ico { transform: rotate(-90deg) }
.preview, ul { margin: 8px 0 0; color: var(--fg-2); white-space: pre-line; text-wrap: pretty; overflow-wrap: anywhere; line-height: 1.8 }
.preview { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden }
ul { padding-left: 18px }
li + li { margin-top: 6px }
li::marker { color: var(--accent) }
footer { flex-wrap: wrap; justify-content: flex-end; margin-top: 20px; gap: 8px 14px }
.last-check, .back { --ico: 14px; gap: 6px; margin-right: auto; color: var(--fg-3); font-size: 12px }
.back, .check { min-height: 32px }
.check { --ico: 14px; gap: 6px; color: var(--fg-2) }
.check:is(:hover,:focus-visible):enabled { color: var(--accent) }
.action {
  --ico: 14px;
  gap: 6px;
  justify-content: center;
  padding: 5px 13px;
  line-height: 20px;
  border-radius: 6px;
  border: 1px solid #ffffff15;
  background: #ffffff09;
  color: #e3e3e3;
  text-decoration: none;
}
.action:hover:enabled { background: var(--hover) }
.primary { background: var(--accent); color: var(--canvas) }
.updates .primary:is(:hover,:focus-visible):not(:disabled) { background: color-mix(in srgb, var(--accent) 80%, white); color: var(--canvas) }
progress { display: block; width: 100%; height: 6px; margin: 22px 0 6px; accent-color: var(--accent) }
.bytes { text-align: right; margin: 4px 0 0 }
@media (prefers-reduced-motion: no-preference) {
  .spin { animation: rotate 1.2s linear infinite }
}
@keyframes rotate { to { transform: rotate(360deg) } }
@media (max-width: 470px) {
  .updates { padding: 22px 18px 14px }
  header { gap: 12px }
  .mark { width: 34px; height: 34px }
  .last-check:has(~ .primary), .back:has(~ .primary) { flex-basis: 100% }
  .action { padding-inline: 10px }
}
</style>
