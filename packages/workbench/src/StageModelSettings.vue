<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import {
  draftFrom,
  protocolLabel,
  roles,
  roleLabel,
  changeBinding,
  usesOpenAI,
  type Role,
  type Slots,
  type ModelCenter,
  type Connection,
} from './host-models'
const props = defineProps<{ center: ModelCenter }>()
const emit = defineEmits<{ back: [] }>()
const draft = ref(draftFrom(props.center.current.value!))
const selected = ref(draft.value.providers[0]?.id ?? '')
const provider = computed(() => draft.value.providers.find((p) => p.id === selected.value))
const saved = computed(() =>
  props.center.current.value?.providers.find((p) => p.id === selected.value),
)
const changedElsewhere = computed(
  () => draft.value.expectedRevision !== props.center.current.value?.revision,
)
const manual = ref(''),
  probeModel = ref(''),
  candidates = ref<string[]>([]),
  savedNotice = ref(''),
  problem = ref('')
const working = ref<'' | 'test' | 'gm' | 'list' | 'save'>('')
const back = ref<HTMLButtonElement>(),
  providerName = ref<HTMLInputElement>()
let serial = 0
function clearMessages() {
  savedNotice.value = ''
  problem.value = ''
}
function resetProbe() {
  serial++
  working.value = ''
  clearMessages()
  candidates.value = []
  manual.value = ''
  probeModel.value = provider.value?.models[0] ?? ''
}
watch(selected, resetProbe, { immediate: true, flush: 'sync' })
watch(
  () => [provider.value?.protocol, provider.value?.baseUrl, provider.value?.apiKey],
  () => {
    if (working.value === 'save') return
    serial++
    working.value = ''
    candidates.value = []
    clearMessages()
  },
)
onMounted(() => back.value?.focus({ preventScroll: true }))
onUnmounted(() => {
  serial++
})
function addProvider() {
  const id = crypto.randomUUID()
  draft.value.providers.push({
    id,
    name: '',
    protocol: 'openai-compatible',
    baseUrl: '',
    apiKey: '',
    models: [],
  })
  selected.value = id
  void nextTick(() => providerName.value?.focus())
}
function deleteProvider() {
  draft.value.providers = draft.value.providers.filter((p) => p.id !== selected.value)
  for (const r of roles)
    if (draft.value.slots[r]?.providerId === selected.value) draft.value.slots[r] = null
  selected.value = draft.value.providers[0]?.id ?? ''
}
function addModel(id: string) {
  const p = provider.value
  id = id.trim()
  if (!p || !id) return
  if (!p.models.includes(id)) p.models.push(id)
  probeModel.value = id
  manual.value = ''
}
function removeModel(id: string) {
  const p = provider.value!
  p.models = p.models.filter((m) => m !== id)
  for (const role of roles) {
    const v = draft.value.slots[role]
    if (v?.providerId === p.id && v.modelId === id) draft.value.slots[role] = null
  }
  if (probeModel.value === id) probeModel.value = p.models[0] ?? ''
}
const effortOptions={default:'默认不传',none:'关闭 (none)',low:'low',medium:'medium',high:'high'} as const
const slotProvider=(role:Role)=>draft.value.providers.find(p=>p.id===draft.value.slots[role]?.providerId)
const bindingKey=(binding:Slots[Role])=>binding ? JSON.stringify([binding.providerId,binding.modelId]) : ''
function setEffort(role:Role,event:Event) {
  const slot=draft.value.slots[role]
  if (slot) slot.reasoningEffort=(event.currentTarget as HTMLSelectElement).value as keyof typeof effortOptions
  clearMessages()
}
function selectBinding(role:Role,event:Event) {
  const value=(event.currentTarget as HTMLSelectElement).value
  const [providerId,modelId]=value ? JSON.parse(value) as [string,string] : []
  const selected=providerId && modelId ? {providerId,modelId} : null
  draft.value.slots[role]=changeBinding(draft.value.slots[role],selected,draft.value.providers.find(p=>p.id===providerId)?.protocol)
  clearMessages()
}
async function probe(action: 'list' | 'test' | 'gm') {
  const p = action==='gm' ? slotProvider('gm') : provider.value
  if (!p || working.value) return
  const gm=action==='gm' ? draft.value.slots.gm : null
  const connection: Connection = {
    id: p.id,
    protocol: p.protocol,
    baseUrl: p.baseUrl,
    apiKey: p.apiKey,
  }
  const ticket = ++serial
  working.value = action
  clearMessages()
  try {
    if (action === 'list') {
      const ids = await props.center.discover(connection)
      if (ticket === serial) {
        candidates.value = ids
        savedNotice.value = '发现 ' + ids.length + ' 个候选模型'
      }
    } else {
      const ms = await props.center.test(
        connection,
        gm?.modelId ?? (manual.value.trim() || probeModel.value).trim(),
        gm ? {role:'gm',reasoningEffort:gm.reasoningEffort ?? 'default',endpoint:usesOpenAI(p.protocol)?gm.endpoint ?? 'chat':undefined} : {},
      )
      if (ticket === serial) savedNotice.value = (gm?'GM 工具调用成功':'文本连接成功') + ' · ' + ms + ' ms'
    }
  } catch (e) {
    if (ticket === serial) problem.value = e instanceof Error ? e.message : '操作未完成'
  } finally {
    if (ticket === serial) working.value = ''
  }
}
async function save() {
  if (working.value) return
  working.value = 'save'
  clearMessages()
  try {
    await props.center.save(draft.value)
    emit('back')
  } catch (e) {
    problem.value = e instanceof Error ? e.message : '保存失败'
    working.value = ''
  }
}
function reload() {
  draft.value = draftFrom(props.center.current.value!)
  selected.value = draft.value.providers[0]?.id ?? ''
  resetProbe()
}
function leave() {
  if (working.value !== 'save') emit('back')
}
</script>
<template>
  <section class="model-editor" aria-label="模型与供应商" @keydown.esc.stop.prevent="leave">
    <header class="editor-head">
      <button ref="back" class="ibtn" aria-label="返回观测记录" @click="leave">
        <AppIcon class="back" name="i-chevron" />
      </button>
      <h2>模型与供应商</h2>
    </header>
    <div class="settings-scroll">
      <section class="settings-group">
        <div class="section-head">
          <h3>供应商</h3>
          <button type="button" class="quiet" @click="addProvider"><AppIcon name="i-plus"/>添加供应商</button>
        </div>
        <p v-if="!draft.providers.length" class="empty">添加连接后，即可分配导演与写手模型。</p>
        <div v-else class="provider-list">
          <button
            v-for="p in draft.providers"
            :key="p.id"
            type="button"
            :aria-pressed="p.id === selected"
            @click="selected = p.id"
          >
            {{ p.name || '新供应商' }}<span>{{ protocolLabel[p.protocol] }}</span>
          </button>
        </div>
        <fieldset v-if="provider" class="fields" :disabled="working === 'save'">
          <label
            >名称<input ref="providerName" v-model="provider.name" placeholder="供应商名称"
          /></label>
          <label
            >协议<span class="select-field"><select v-model="provider.protocol">
              <option v-for="(label, id) in protocolLabel" :key="id" :value="id">
                {{ label }}
              </option>
            </select><AppIcon name="i-chevron"/></span></label
          >
          <label
            >Base URL<input
              v-model.trim="provider.baseUrl"
              type="url"
              spellcheck="false"
              :placeholder="
                provider.protocol === 'openai-compatible' ? 'https://…/v1' : '留空使用协议默认地址'
              "
          /></label>
          <label
            >API Key<input
              v-model="provider.apiKey"
              type="password"
              autocomplete="new-password"
              spellcheck="false"
              :placeholder="
                saved?.hasApiKey
                  ? '已设置 ' + (saved.keySuffix ? '····' + saved.keySuffix : '') + ' · 留空保留'
                  : '输入密钥'
              "
          /></label>
          <div class="list-actions">
            <button class="quiet" :disabled="!!working" @click="probe('list')">
              {{ working === 'list' ? '正在获取…' : '获取模型列表' }}</button
            ><button class="quiet danger" @click="deleteProvider">移除供应商</button>
          </div>
          <div v-if="candidates.length" class="candidates" aria-label="候选模型">
            <button
              v-for="id in candidates"
              :key="id"
              type="button"
              :disabled="provider.models.includes(id)"
              @click="addModel(id)"
            >
              <AppIcon :name="provider.models.includes(id) ? 'i-check' : 'i-plus'"/>{{ id }}
            </button>
          </div>
          <label class="model-input"
            >模型 ID<span
              ><input
                v-model="manual"
                spellcheck="false"
                placeholder="手动输入模型 ID"
                @keydown.enter.prevent="addModel(manual)"
              /><button
                type="button"
                class="quiet"
                :disabled="!manual.trim()"
                @click="addModel(manual)"
              >
                添加
              </button></span
            ></label
          >
          <div v-if="provider.models.length" class="model-list">
            <div v-for="id in provider.models" :key="id">
              <label
                ><input v-model="probeModel" type="radio" :value="id" name="probe-model" />{{
                  id
                }}</label
              ><button class="remove" :aria-label="'移除模型 ' + id" @click="removeModel(id)">
                <AppIcon name="i-close"/>
              </button>
            </div>
          </div>
          <button
            class="probe"
            :disabled="!!working || !(manual.trim() || probeModel)"
            @click="probe('test')"
          >
            {{ working === 'test' ? '正在测试…' : '测试连接' }}
          </button>
        </fieldset>
      </section>
      <section class="settings-group">
        <div class="section-head"><h3>角色绑定</h3></div>
        <div v-for="r in roles" :key="r" class="fields binding-fields">
          <label
            >{{ roleLabel[r]
            }}<span class="select-field"><select :value="bindingKey(draft.slots[r])" :disabled="!!working" @change="selectBinding(r,$event)">
              <option value="">{{ r === 'fast' ? '跟随 Writer' : '选择模型' }}</option>
              <optgroup v-for="p in draft.providers" :key="p.id" :label="p.name || '新供应商'">
                <option v-for="m in p.models" :key="m" :value="bindingKey({providerId:p.id,modelId:m})">
                  {{ p.name }} / {{ m }}
                </option>
              </optgroup>
            </select><AppIcon name="i-chevron"/></span></label
          >
          <template v-if="draft.slots[r]">
            <label>推理档位<span class="select-field"><select :value="draft.slots[r].reasoningEffort ?? 'default'" :aria-label="roleLabel[r]+' 推理档位'" :disabled="!!working" @change="setEffort(r,$event)">
              <option v-for="(label,e) in effortOptions" :key="e" :value="e">{{ label }}</option>
            </select><AppIcon name="i-chevron"/></span></label>
            <label v-if="usesOpenAI(slotProvider(r)?.protocol)">接口<span class="select-field"><select v-model="draft.slots[r].endpoint" :aria-label="roleLabel[r]+' 接口'" :disabled="!!working" @change="clearMessages">
              <option :value="undefined">/v1/chat/completions</option><option value="responses">/v1/responses</option>
            </select><AppIcon name="i-chevron"/></span></label>
            <button v-if="r==='gm'" type="button" class="quiet probe" :disabled="!!working" @click="probe('gm')">{{ working==='gm'?'正在测试…':'测试 GM 工具调用' }}</button>
          </template>
        </div>
      </section>
      <section class="settings-group mode-row">
        <h3>运行模式</h3>
        <div class="segmented">
          <button
            v-for="m in ['mock', 'live'] as const"
            :key="m"
            :aria-pressed="draft.mode === m"
            @click="draft.mode = m"
          >
            {{ m === 'live' ? 'Live' : 'Mock' }}
          </button>
        </div>
      </section>
    </div>
    <div class="editor-footer">
      <p v-if="savedNotice" class="feedback" role="status">{{ savedNotice }}</p>
      <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
      <button v-if="changedElsewhere" class="quiet" @click="reload">载入最新设置</button>
      <button class="save" :disabled="!!working || changedElsewhere" @click="save">
        {{ working === 'save' ? '正在保存…' : '保存设置' }}
      </button>
    </div>
  </section>
</template>
<style scoped>
.model-editor {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  background: var(--panel);
  color: var(--fg-2);
  font: 13px/1.55 var(--sans);
}
.editor-head,
.section-head,
.mode-row,
.list-actions,
.model-input span,
.model-list > div,
.editor-footer,
.segmented {
  display: flex;
  align-items: center;
}
.editor-head {
  height: 48px;
  flex: none;
  gap: 8px;
  padding: 0 12px;
  border-bottom: 1px solid var(--line);
  background: #202020;
}
.back {
  transform: rotate(180deg);
}
h2,
h3 {
  font-weight: 550;
  color: var(--fg);
}
h2 {
  font-size: 14px;
}
h3 {
  font-size: 13px;
}
.settings-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 0 17px;
}
.settings-group {
  padding: 15px 0;
  border-bottom: 1px solid var(--line);
}
.section-head,
.mode-row,
.list-actions,
.model-list > div {
  justify-content: space-between;
  gap: 8px;
}
.empty,
.feedback {
  padding: 8px 0;
  color: var(--fg-3);
  font-size: 12px;
}
.quiet,
.probe,
.save,
.segmented button,
.remove {
  border-radius: 5px;
  padding: 4px 8px;
  font-size: 12px;
}
.quiet,
.remove {
  color: var(--fg-3);
}
.quiet:hover,
.remove:hover,
.provider-list button:hover {
  background: var(--hover);
}
.danger:hover {
  color: var(--err);
}
.provider-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 7px 0;
}
.provider-list button {
  display: flex;
  align-items: center;
  gap: 9px;
  border-radius: 6px;
  min-height: 30px;
  padding: 4px 8px;
  text-align: left;
  overflow-wrap: anywhere;
}
.provider-list button[aria-pressed='true'],
.segmented button[aria-pressed='true'] {
  background: #343434;
  color: var(--fg);
}
.provider-list span {
  margin-left: auto;
  color: var(--fg-3);
  font-size: 11px;
}
.fields {
  display: grid;
  gap: 8px;
  min-width: 0;
  border: 0;
  padding: 0;
  margin: 10px 0 0;
}
.fields > label {
  display: grid;
  align-items: center;
  grid-template-columns: 62px minmax(0, 1fr);
  gap: 6px;
  color: var(--fg-2);
}
.fields input:not([type='radio']),
.fields select {
  box-sizing: border-box;
  height: 30px;
  min-width: 0;
  width: 100%;
  padding: 0 8px;
  background: #232323;
  border: 1px solid var(--line-2);
  border-radius: 5px;
  font: 12px var(--sans);
  color: var(--fg);
}
.fields input:focus-visible,
.fields select:focus-visible {
  outline: 1px solid #888;
  outline-offset: 1px;
}
.candidates,
.model-list {
  max-height: 138px;
  overflow: auto;
}
.candidates {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.candidates button {
  font-size: 11px;
  background: var(--raised);
  padding: 3px 6px;
  border-radius: 4px;
  overflow-wrap: anywhere;
}
.model-input span {
  gap: 5px;
}
.model-list label {
  overflow-wrap: anywhere;
  min-width: 0;
  font-size: 12px;
}
.model-list input {
  accent-color: #aaa;
}
.probe {
  justify-self: end;
  border: 1px solid var(--line-2);
}
.segmented {
  padding: 2px;
  background: var(--canvas);
  border-radius: 6px;
}
.segmented button {
  min-width: 50px;
}
.editor-footer {
  gap: 8px;
  justify-content: flex-end;
  flex-wrap: wrap;
  padding: 10px 15px;
  border-top: 1px solid var(--line);
}
.save {
  background: #d3d3d3;
  color: #181818;
  font-weight: 550;
}
.save:hover:not(:disabled) {
  background: #eee;
  color: #111;
}
.problem {
  width: 100%;
  color: var(--err);
  font-size: 12px;
}
.quiet:has(.ico),.candidates button,.remove {display:inline-flex;align-items:center;gap:5px}
.quiet .ico,.candidates .ico,.remove .ico {--ico:14px}
.select-field {position:relative;display:block;min-width:0}
.select-field select {width:100%;appearance:none;padding-inline-end:28px}
.select-field>.ico {--ico:14px;position:absolute;right:8px;top:50%;transform:translateY(-50%) rotate(90deg);pointer-events:none;color:var(--fg-3)}
</style>
