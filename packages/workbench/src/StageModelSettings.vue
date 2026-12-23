<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import PanelDivider from './PanelDivider.vue'
import ModelSelect from './ModelSelect.vue'
import AppIcon from './AppIcon.vue'
import {
  draftFrom,
  modelShortName,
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
const props = defineProps<{ center: ModelCenter; wide?:boolean }>()
const emit = defineEmits<{ back: [] }>()
const draft = ref(draftFrom(props.center.current.value!))
const selected=ref('')
const showRoles=ref(false)
const tuningRole=ref<Role>()
const modelField=ref<HTMLInputElement>()
function openPage(bindings:boolean) {
  selected.value=''
  showRoles.value=bindings
}
function editProvider(id:string,models=false) {
  selected.value=id
  showRoles.value=false
  if (models) void nextTick(()=>modelField.value?.focus())
}
function address(baseUrl:string) {
  if (!baseUrl) return ''
  try { return new URL(baseUrl).host } catch { return '地址待补全' }
}
function connectionInfo(p: Connection & { name: string }) {
  const host = address(p.baseUrl)
  const format = protocolLabel[p.protocol]
  return host && host.toLowerCase() !== p.name.trim().toLowerCase() ? format + ' · ' + host : format
}
const initial=computed(()=>draftFrom(props.center.current.value!))
const dirty=computed(()=>JSON.stringify(initial.value)!==JSON.stringify(draft.value))
const protocolIcon={openai:'v-openai',google:'v-gemini-c',anthropic:'v-claude-c','openai-compatible':'i-model'}
const protocols=Object.entries(protocolLabel).map(([id,label])=>({
  label,value:id as Connection['protocol'],icon:protocolIcon[id as Connection['protocol']],
}))
const roleIcon={gm:'i-clapper',writer:'i-annotate',fast:'i-wave'}
const transports = [
  { value: 'text_compat', label: '文本兼容' },
  { value: 'native', label: '原生调用' },
]
const roleHint={gm:'导演与工具调用',writer:'剧场正文',fast:'轻量调用'}
const hasModels=computed(()=>draft.value.providers.some(p=>p.models.length))
const overview=computed(()=>!selected.value)
const bindings=computed(()=>draft.value.providers.flatMap(p=>p.models.map(modelId=>({
  label:modelId,
  group:p.name || '新供应商',
  value:bindingKey({providerId:p.id,modelId}),
}))))
const provider = computed(() => draft.value.providers.find((p) => p.id === selected.value))
const saved = computed(() =>
  props.center.current.value?.providers.find((p) => p.id === selected.value),
)
function needsKey(p: Connection) {
  return !p.apiKey && props.center.current.value?.providers.some(item => item.id === p.id && item.needsApiKey)
}
const changedElsewhere = computed(
  () => draft.value.expectedRevision !== props.center.current.value?.revision,
)
const manual = ref(''),
  probeModel = ref(''),
  candidates = ref<string[]>([]),
  savedNotice = ref(''),
  problem = ref('')
const working = ref<'' | 'test' | 'gm' | 'list' | 'save'>('')
const providerName = ref<HTMLInputElement>()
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
  () => [provider.value?.protocol, provider.value?.baseUrl, provider.value?.apiKey, provider.value?.toolTransport],
  () => {
    if (working.value === 'save') return
    serial++
    working.value = ''
    candidates.value = []
    clearMessages()
  },
)

onUnmounted(() => {
  serial++
})
function addProvider() {
  const id = crypto.randomUUID()
  draft.value.providers.push({
    id,
    name: '',
    protocol:'openai-compatible',
    toolTransport:'text_compat',
    baseUrl: '',
    apiKey: '',
    models: [],
  })
  editProvider(id)
  void nextTick(() => providerName.value?.select())
}
function deleteProvider() {
  draft.value.providers = draft.value.providers.filter((p) => p.id !== selected.value)
  for (const r of roles)
    if (draft.value.slots[r]?.providerId === selected.value) draft.value.slots[r] = null
  openPage(false)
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
  p.capacities=p.capacities?.filter(item=>item.modelId!==id)
  for (const role of roles) {
    const v = draft.value.slots[role]
    if (v?.providerId === p.id && v.modelId === id) draft.value.slots[role] = null
  }
  if (probeModel.value === id) probeModel.value = p.models[0] ?? ''
}
const effortOptions={default:'默认不传',none:'关闭 (none)',low:'low',medium:'medium',high:'high'} as const
const slotProvider=(role:Role)=>draft.value.providers.find(p=>p.id===draft.value.slots[role]?.providerId)
const bindingKey=(binding:Slots[Role])=>binding ? JSON.stringify([binding.providerId,binding.modelId]) : ''
const efforts=Object.entries(effortOptions).map(([value,label])=>({value,label}))
const endpoints=[{value:'chat',label:'/v1/chat/completions'},{value:'responses',label:'/v1/responses'}]
const limits={contextWindow:'上下文窗口',maxOutputTokens:'最大输出'} as const
function limitFor(role:Role) {
  const slot=draft.value.slots[role]
  const limit=slotProvider(role)?.capacities?.find(item=>item.modelId===slot?.modelId)
  return {...limit,...slot}
}
function setLimit(role:Role,key:keyof typeof limits,event:Event) {
  const slot=draft.value.slots[role], provider=slotProvider(role)
  if (!slot || !provider) return
  const raw=(event.target as HTMLInputElement).value.trim()
  const entries=provider.capacities ?? []
  const current=limitFor(role)
  const updated={modelId:slot.modelId,contextWindow:current.contextWindow,
    maxOutputTokens:current.maxOutputTokens,[key]:raw ? Number(raw) : undefined}
  provider.capacities=[...entries.filter(entry=>entry.modelId!==slot.modelId),updated]
  for (const selected of Object.values(draft.value.slots)) {
    if (selected?.providerId!==slot.providerId || selected.modelId!==slot.modelId) continue
    delete selected.contextWindow
    delete selected.maxOutputTokens
  }
  clearMessages()
}
function setTuning(role:Role,key:'endpoint'|'reasoningEffort',value:string) {
  const slot=draft.value.slots[role]
  if (!slot) return
  if (key==='endpoint') slot.endpoint=value==='responses' ? 'responses' : 'chat'
  else slot.reasoningEffort=value as keyof typeof effortOptions
  clearMessages()
}
function setProtocol(value:string) {
  const p=provider.value
  if (!p) return
  p.protocol=value as Connection['protocol']
  for (const role of roles) {
    const slot=draft.value.slots[role]
    if (slot?.providerId===p.id && !usesOpenAI(p.protocol)) delete slot.endpoint
  }
}
function selectBinding(role:Role,value:string) {
  const [providerId,modelId]=value ? JSON.parse(value) as [string,string] : []
  const selected=providerId && modelId ? {providerId,modelId} : null
  draft.value.slots[role]=changeBinding(draft.value.slots[role],selected,draft.value.providers.find(p=>p.id===providerId)?.protocol)
  if (!selected && tuningRole.value === role) tuningRole.value = undefined
  clearMessages()
}
async function probe(action: 'list' | 'test' | 'gm') {
  const p = action==='gm' ? slotProvider('gm') : provider.value
  if (!p || working.value) return
  const gm=action==='gm' ? draft.value.slots.gm : null
  const connection: Connection = {
    id: p.id,
    protocol: p.protocol,
    toolTransport: p.toolTransport,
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
      const modelId = gm?.modelId ?? (manual.value.trim() || probeModel.value).trim()
      const limit = gm ? limitFor('gm') : p.capacities?.find(item => item.modelId === modelId)
      const ms = await props.center.test(connection, modelId, {
        maxOutputTokens: limit?.maxOutputTokens ?? null,
        ...(gm && { role:'gm', reasoningEffort:gm.reasoningEffort ?? 'default',
          endpoint:usesOpenAI(p.protocol) ? gm.endpoint ?? 'chat' : undefined }),
      })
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
  const unnamed=draft.value.providers.find(p=>!p.name.trim())
  if (unnamed) {
    editProvider(unnamed.id)
    problem.value='请填写供应商名称'
    void nextTick(()=>providerName.value?.focus())
    return
  }
  for (const p of draft.value.providers) for (const limit of p.capacities ?? []) {
    const {contextWindow, maxOutputTokens} = limit
    const invalidWindow = contextWindow !== undefined && (!Number.isSafeInteger(contextWindow) || contextWindow < 2)
    const invalidOutput = maxOutputTokens !== undefined && (!Number.isSafeInteger(maxOutputTokens) || maxOutputTokens <= 0 ||
      (contextWindow !== undefined && maxOutputTokens >= contextWindow))
    if (invalidWindow || invalidOutput) {
      problem.value=limit.modelId+' 的窗口和输出须为正整数，最大输出须小于窗口'
      return
    }
  }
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
  openPage(false)
  resetProbe()
}
function leave() {
  if (working.value==='save') return
  if (selected.value) openPage(false)
  else emit('back')
}
</script>
<template>
  <section class="model-editor" :class="{wide}" aria-label="模型与供应商" @keydown.esc.stop.prevent="leave">
    <header class="editor-head" :class="{'launcher-bar':wide}">
      <button class="icon-action" :aria-label="selected ? '返回模型设置' : wide ? '返回启动器' : '返回观测记录'" @click="leave">
        <AppIcon name="i-back"/>
      </button>
      <h2>{{!wide && selected ? '编辑供应商' : '模型与供应商'}}</h2>
      <div class="segmented stage-segments" aria-label="运行模式">
        <button v-for="m in ['mock','live'] as const" :key="m" :aria-pressed="draft.mode===m" :disabled="!!working"
          @click="draft.mode=m">{{m==='live' ? 'Live' : 'Mock'}}</button>
      </div>
      <button class="save stage-primary" :disabled="!!working || changedElsewhere || !dirty" @click="save">
        {{working==='save' ? '正在保存…' : '保存设置'}}
      </button>
    </header>
    <div class="interface-provider-manager">
      <div v-if="wide" class="provider-sidebar">
        <button class="nav-row" :aria-current="overview && !showRoles" :disabled="!!working" @click="openPage(false)">
          <AppIcon name="i-model"/>供应商
        </button>
        <button class="nav-row" :aria-current="overview && showRoles" :disabled="!!working" @click="openPage(true)">
          <AppIcon name="i-layers"/>角色绑定
        </button>
        <div v-if="draft.providers.length" class="provider-pane-head">
          <h3>连接</h3><small>{{draft.providers.length}}</small>
          <button type="button" class="icon-action" aria-label="新建连接" data-tip="新建连接" :disabled="!!working" @click="addProvider()">
            <AppIcon name="i-plus"/>
          </button>
        </div>
        <div class="provider-list">
          <button v-for="p in draft.providers" :key="p.id" class="provider-row" :disabled="!!working"
            :aria-pressed="p.id===selected" @click="editProvider(p.id)">
            <span class="initial">{{p.name.trim().slice(0,1).toUpperCase() || '…'}}</span>
            <span class="provider-row-main">
              <b>{{p.name || '未命名连接'}}</b><small>{{protocolLabel[p.protocol]}}</small>
            </span>
            <span class="count">{{p.models.length}}</span>
          </button>
        </div>
      </div>
      <PanelDivider v-if="wide" label="调整供应商侧栏宽度" setting="provider-width" :initial="242" :min="186" :max="360"/>
      <div class="provider-workbench">
        <fieldset v-if="provider" class="provider-workbench-grid" :disabled="working==='save'">
          <div class="provider-editor-head">
            <div class="provider-title-cluster">
              <span class="mark"><AppIcon name="i-model"/></span>
              <div><input ref="providerName" v-model="provider.name" class="provider-name-input" aria-label="名称" placeholder="供应商名称"/>
                <small>{{provider.models.length}} 个模型</small>
              </div>
            </div>
            <button class="icon-action" aria-label="移除供应商" data-tip="移除供应商" @click="deleteProvider"><AppIcon name="i-trash"/></button>
          </div>
          <section class="provider-editor-section">
            <div class="provider-section-head"><h3>连接</h3>
              <span v-if="needsKey(provider)" role="status">请重新输入密钥，使用真实模型时切回 Live</span>
              <span v-else-if="saved?.hasApiKey && !provider.apiKey" class="key-status"><AppIcon name="i-check"/>已配置密钥</span>
            </div>
            <div class="provider-form-grid">
              <div class="fld"><span>API 格式</span>
                <ModelSelect label="API 格式" :value="provider.protocol" :options="protocols" @change="setProtocol"/>
              </div>
              <div class="fld"><span>GM 工具传输</span>
                <ModelSelect label="GM 工具传输" :value="provider.toolTransport ?? 'native'" :options="transports"
                  @change="provider.toolTransport = $event === 'native' ? 'native' : 'text_compat'"/>
              </div>
              <label class="fld full">Base URL
                <input v-model.trim="provider.baseUrl" type="url" spellcheck="false"
                  :placeholder="provider.protocol==='openai-compatible' ? 'https://…/v1' : '留空使用协议默认地址'"/>
              </label>
              <label class="fld full">API Key
                <input v-model="provider.apiKey" type="password" autocomplete="new-password" spellcheck="false"
                  :placeholder="saved?.hasApiKey ? '已设置 '+(saved.keySuffix ? '····'+saved.keySuffix : '')+' · 同一地址和协议可留空' : '输入密钥'"/>
              </label>
            </div>
          </section>
          <section class="provider-editor-section">
            <div class="provider-section-head"><h3>模型</h3>
              <button class="quiet" :disabled="!!working" @click="probe('list')">
                <AppIcon name="i-down"/>{{working==='list' ? '正在获取…' : '获取模型列表'}}
              </button>
            </div>
            <div class="model-input">
              <input ref="modelField" v-model="manual" spellcheck="false" aria-label="模型 ID" placeholder="手动输入模型 ID" @keydown.enter.prevent="addModel(manual)"/>
              <button class="quiet" :disabled="!manual.trim()" @click="addModel(manual)"><AppIcon name="i-plus"/>添加</button>
            </div>
            <div v-if="candidates.length" class="candidates" aria-label="候选模型">
              <button v-for="id in candidates" :key="id" :disabled="provider.models.includes(id)" @click="addModel(id)">
                <AppIcon :name="provider.models.includes(id) ? 'i-check' : 'i-plus'"/>{{id}}
              </button>
            </div>
            <div v-if="provider.models.length" class="sp-group model-list">
              <div v-for="id in provider.models" :key="id" class="s-row">
                <label><input v-model="probeModel" type="radio" :value="id" name="probe-model"/>{{id}}</label>
                <button class="icon-action" :aria-label="'移除模型 '+id" @click="removeModel(id)"><AppIcon name="i-close"/></button>
              </div>
            </div>
            <div class="probe-actions">
              <button class="quiet" :disabled="!!working || !(manual.trim() || probeModel)" @click="probe('test')">
                <AppIcon name="i-activity"/>{{working==='test' ? '正在测试…' : '测试连接'}}
              </button>
              <button v-if="hasModels" class="quiet" :disabled="!!working" @click="openPage(true)">角色绑定<AppIcon name="i-chevron"/></button>
            </div>
          </section>
        </fieldset>
        <section v-if="overview && (!wide || !showRoles)" class="connections">
          <div class="provider-pane-head">
            <h3>供应商连接</h3>
            <button v-if="draft.providers.length" class="quiet" @click="addProvider"><AppIcon name="i-plus"/>添加供应商</button>
          </div>
          <div v-if="!draft.providers.length" class="conn-empty">
            <span class="mark"><AppIcon name="i-model"/></span>
            <div><b>添加第一个连接</b><p>自定义名称，选择 API 格式并填写连接信息。</p></div>
            <button class="quiet" :class="{'stage-primary':!dirty}" @click="addProvider"><AppIcon name="i-plus"/>添加供应商</button>
          </div>
          <div v-else class="conn-list sp-group">
            <article v-for="p in draft.providers" :key="p.id" class="conn-card">
              <button class="edit-connection" :aria-label="'编辑连接 '+p.name" @click="editProvider(p.id)">
                <span class="connection-avatar initial">{{p.name.trim().slice(0,1).toUpperCase() || '…'}}</span>
                <span class="conn-name"><b>{{p.name || '未命名连接'}}</b><small>{{needsKey(p) ? '本机需重新输入 API Key' : connectionInfo(p)}}</small></span>
              </button>
              <button class="conn-models" :aria-label="'管理 '+p.name+' 的模型'" @click="editProvider(p.id,true)">
                {{p.models.length}} 个模型<AppIcon name="i-chevron"/>
              </button>
            </article>
          </div>
        </section>
        <section v-if="overview && (wide ? showRoles : hasModels)" class="roles">
          <div class="provider-pane-head">
            <h3>角色绑定</h3>
            <button v-if="draft.slots.gm" class="quiet" :disabled="!!working" @click="probe('gm')">
              <AppIcon name="i-activity"/>{{working==='gm' ? '正在测试…' : '测试 GM 工具调用'}}
            </button>
          </div>
          <div v-if="hasModels" class="sp-group">
            <div v-for="r in roles" :key="r" class="role">
              <div class="s-row">
                <AppIcon :name="roleIcon[r]"/>
                <div class="role-title"><b>{{roleLabel[r]}}</b><p>{{r === 'gm' && draft.slots.gm
                  ? (slotProvider('gm')?.toolTransport === 'text_compat' ? '文本兼容' : '原生调用')
                  : roleHint[r]}}</p></div>
                <ModelSelect class="binding-select" :label="roleLabel[r]" :value="bindingKey(draft.slots[r])" :disabled="!!working"
                  :show-group="draft.providers.length>1"
                  :display-label="draft.slots[r] ? modelShortName(draft.slots[r].modelId) : undefined"
                  :options="[{value:'',label:r==='fast' ? '跟随 Writer' : '选择模型'},...bindings]" @change="selectBinding(r,$event)"/>
                <button class="icon-action tune" :aria-label="roleLabel[r]+' 参数'" :data-tip="roleLabel[r]+' 参数'"
                  :aria-expanded="tuningRole===r && !!draft.slots[r]" :disabled="!draft.slots[r]"
                  @click="tuningRole=tuningRole===r ? undefined : r">
                  <AppIcon name="i-sliders"/>
                </button>
              </div>
              <div v-if="tuningRole===r && draft.slots[r]" class="options">
                <div class="binding-source">
                  <span v-if="draft.providers.length===1">{{slotProvider(r)?.name || '新供应商'}}</span>
                  <code>{{draft.slots[r].modelId}}</code>
                </div>
                <div class="fld"><span>推理档位</span>
                  <ModelSelect :label="roleLabel[r]+' 推理档位'" :value="draft.slots[r].reasoningEffort ?? 'default'"
                    :options="efforts" :disabled="!!working" @change="setTuning(r,'reasoningEffort',$event)"/>
                </div>
                <div v-if="usesOpenAI(slotProvider(r)?.protocol)" class="fld"><span>接口</span>
                  <ModelSelect :label="roleLabel[r]+' 接口'" :value="draft.slots[r].endpoint ?? 'chat'" :options="endpoints"
                    :display-label="draft.slots[r].endpoint === 'responses' ? 'Responses' : 'Chat Completions'"
                    :disabled="!!working" @change="setTuning(r,'endpoint',$event)"/>
                </div>
                <div class="limits">
                  <label v-for="(label,key) in limits" :key="key" class="fld">
                    <span>{{ label }}</span>
                    <input type="number" inputmode="numeric" min="1" step="1" :aria-label="roleLabel[r]+' '+label"
                      :value="limitFor(r)?.[key]" :placeholder="key==='contextWindow' && r==='gm' ? '默认 '+center.current.value?.defaultGmWindow : '自动'"
                      :disabled="!!working" @input="setLimit(r,key,$event)"/>
                  </label>
                </div>
              </div>
            </div>
          </div>
          <button v-else-if="draft.providers.length" class="quiet" @click="editProvider(draft.providers[0].id,true)"><AppIcon name="i-plus"/>先为供应商添加模型</button>
          <button v-else class="quiet" @click="addProvider"><AppIcon name="i-plus"/>添加供应商</button>
        </section>
      </div>
    </div>
    <div v-if="problem || savedNotice || changedElsewhere" class="editor-footer">
      <p v-if="savedNotice" role="status">{{savedNotice}}</p>
      <p v-if="problem" role="alert">{{problem}}</p>
      <button v-if="changedElsewhere" class="quiet" @click="reload">载入最新设置</button>
    </div>
  </section>
</template>
<style scoped>
/* RP ProviderCenter layout, with Koma Image settings groups and ASK pickers. */
.model-editor {
  --card-bg:var(--raised);--hairline:#ffffff0e;
  display:flex;flex:1;flex-direction:column;min-height:0;width:100%;background:var(--panel);color:var(--fg-2);
  font:400 13px/1.5 var(--sans);container-type:inline-size
}
.model-editor.wide {
  --hairline:var(--rp-border-dim);
  background:var(--rp-bg-main);
}
.wide .editor-head {gap:10px}
.wide .editor-head h2 {color:var(--rp-text-title);font-weight:550;white-space:nowrap}
.wide .save {height:30px}
.wide .sp-group {border-color:var(--rp-border-dim)}
.wide .provider-sidebar .provider-pane-head {padding-left:10px;border-top:1px solid var(--hairline);padding-top:10px}
.wide .provider-sidebar .provider-pane-head h3 {color:var(--rp-text-sub);font-size:12px}
.wide .provider-section-head h3 {font-size:14px;font-weight:550;color:var(--rp-text-title)}
.wide .provider-name-input {color:var(--rp-text-title)}
.wide .fld,.wide .key-status {color:var(--rp-text-sub)}
.wide .model-list label,.wide .model-input input:not(:placeholder-shown) {font-family:var(--mono)}
.editor-head,.provider-pane-head,.provider-section-head,.provider-row,.provider-title-cluster,.quiet,
.nav-row,.model-input,.probe-actions,.key-status,.segmented,.s-row,.model-list label,.editor-footer {display:flex;align-items:center}
.editor-head {flex:none;gap:8px;min-height:48px;padding:7px 12px;background:var(--topbar);border-bottom:1px solid var(--line)}
.editor-head h2 {font-size:14px;font-weight:550;color:var(--fg)}
h3,b {margin:0;font-size:13px;font-weight:500;color:#ddd}
small,.count,.key-status {color:var(--fg-3);font-size:11.5px}
button {font:inherit}
button:disabled {opacity:.5}
button:focus-visible {outline-offset:1px}
.segmented {margin-left:auto;border-radius:7px;padding:3px;gap:2px}
.segmented button {height:24px;font-size:12px;padding:0 10px;border-radius:5px}
.save {height:29px;padding:0 12px;font-size:12px;font-weight:550;border-radius:6px}
.save:disabled {opacity:1;background:var(--selected);box-shadow:inset 0 0 0 1px var(--hairline);color:var(--fg-4)}
.interface-provider-manager {flex:1;min-height:0;overflow:auto;scrollbar-width:thin}
.provider-sidebar,.provider-workbench {padding:14px 18px;min-width:0;min-height:0}
.provider-workbench {padding-bottom:38px}
.provider-sidebar+.provider-workbench {padding-top:0}
.nav-row,.provider-row {position:relative;padding:9px 10px;gap:10px;width:100%;border-radius:6px;text-align:left}
.nav-row {margin-bottom:4px}
.nav-row+.nav-row {margin-bottom:14px}
.provider-pane-head .icon-action {margin-left:auto}
.initial {display:grid;place-items:center;flex:none;width:26px;height:26px;border-radius:7px;background:#ffffff08;box-shadow:inset 0 0 0 1px var(--line);color:#d8d8d8;font-weight:500}
.conn-empty {display:flex;align-items:center;flex-wrap:wrap;gap:14px;padding:20px;background:var(--card-bg);border:1px solid var(--line);border-radius:12px}
.conn-empty p {margin:3px 0 0;color:#999;font-size:12px}
.conn-empty button {margin-left:auto}
.conn-empty button:not(.stage-primary) {background:var(--selected);color:#ddd;border:1px solid var(--line-2)}
.conn-card {display:flex;align-items:center;gap:8px;padding-right:10px}
.edit-connection {display:flex;flex:1;align-items:center;min-width:0;gap:12px;text-align:left;padding:15px 0 15px 14px}
.edit-connection:focus-visible {outline-offset:-4px;border-radius:8px}
.connection-avatar {width:32px;height:32px;border-radius:9px;font-size:15px;background:var(--hover)}
.conn-name {display:grid;min-width:0;gap:3px}
.conn-name b,.conn-name small {white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.conn-name b {color:var(--fg);font-size:14px}
.conn-card:has(.edit-connection:hover) {background:#ffffff04}
.conn-models {display:flex;align-items:center;gap:6px;flex:none;padding:6px;border-radius:6px;font-size:12px;color:var(--fg-3)}
.conn-models:hover {background:var(--hover)}
.conn-models .ico {--ico:12px}
.connections+.roles {margin-top:22px}
@container (max-width:759px) {
  .resize-handle {display:none}
  .wide .provider-list,.wide .provider-pane-head:has(.icon-action) {display:none}
  .wide .provider-sidebar {display:flex;gap:6px}
  .wide .nav-row {margin:0}
}
.provider-pane-head {gap:8px;min-height:34px;margin-bottom:6px}
.provider-pane-head .quiet {margin-left:auto;margin-right:-6px}
.quiet {gap:5px;min-height:28px;padding:4px 8px;border-radius:6px;color:#aaa;font-size:12px;white-space:nowrap}
.quiet .ico,.key-status .ico {--ico:14px}
.quiet:not(.stage-primary):enabled:hover,.nav-row:hover,.provider-row:hover,.candidates button:hover {background:#ffffff0b}
.provider-row[aria-pressed=true],.nav-row[aria-current=true] {background:var(--selected);color:var(--fg)}
.provider-row[aria-pressed=true]:hover,.nav-row[aria-current=true]:hover {background:var(--hover)}
.provider-row[aria-pressed=true]::before,.nav-row[aria-current=true]::before {
  content:"";position:absolute;inset:7px auto 7px 0;width:2px;background:var(--stage-marker);border-radius:2px
}
.provider-row-main {display:grid;min-width:0;gap:2px;flex:1}
.provider-row-main b,.provider-row-main small {overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.provider-row>.ico,.s-row>.ico {flex:none;--ico:18px}
.provider-row>.ico:last-child,.onboard .s-row .ico:last-child {--ico:13px;color:#888;margin-left:auto}
.count {font-variant-numeric:tabular-nums}
.provider-workbench-grid {margin:0 auto;display:grid;min-width:0;gap:24px;padding:0;border:0}
.provider-editor-section {display:block;min-width:0}
.provider-editor-head {display:grid;min-width:0;align-items:center;grid-template-columns:minmax(0,1fr) auto;gap:16px}
.provider-title-cluster {display:grid;grid-template-columns:40px minmax(0,1fr);align-items:center;gap:12px;min-width:0}
.mark {width:40px;height:40px;display:grid;place-items:center;background:#ffffff09;border:1px solid var(--hairline);border-radius:8px}
.mark .ico {--ico:23px}
input {font:inherit;color:#ddd}
.provider-name-input {display:block;width:100%;border:0;padding:0;background:none;font-size:16px;font-weight:550;outline:none}
.provider-name-input:focus {box-shadow:0 1px var(--stage-marker)}
.provider-section-head {justify-content:space-between;gap:10px;min-height:34px;padding-bottom:6px;margin-bottom:12px;border-bottom:1px solid var(--hairline)}
.key-status {gap:6px}
.key-status .ico {color:#8da789}
.provider-form-grid {display:grid;gap:12px;grid-template-columns:minmax(0,1fr)}
.fld {display:grid;gap:5px;min-width:0;color:#999;font-size:12px}
.fld :deep(.popover-menu-host),.s-row :deep(.popover-menu-host) {display:block;min-width:0}
.fld input,.model-input input {
  height:32px;background:var(--field);border:1px solid #ffffff12;border-radius:6px;
  padding:0 10px;outline:none;min-width:0;width:100%;font-size:12.5px
}
.fld input:focus,.model-input input:focus {border-color:var(--stage-marker);background:var(--field-focus)}
input::placeholder {color:#777}
.model-input,.candidates,.probe-actions {gap:8px}
.model-input input {flex:1}
.candidates {display:flex;flex-wrap:wrap;margin-top:12px;max-height:160px;overflow-y:auto}
.candidates button {display:flex;align-items:center;gap:4px;font-size:12px;overflow-wrap:anywhere;text-align:left;padding:5px 8px;
  border-radius:6px;background:#242424}
.candidates .ico {flex:none;--ico:13px}
.probe-actions {justify-content:space-between;margin-top:10px}
.sp-group,.provider-list:not(:empty) {overflow:hidden;border:1px solid #303030;border-radius:9px;background:var(--card-bg)}
.provider-list .provider-row+.provider-row,.sp-group>*+* {border-top:1px solid var(--hairline)}
.s-row {width:100%;min-width:0;text-align:left;gap:14px;padding:12px 12px 12px 14px}
.s-row p {margin-top:2px;font-size:12px;line-height:1.55;color:#969696}
.model-list {margin-top:12px}
.model-list .s-row {gap:6px;padding:4px 8px 4px 12px}
.model-list label {flex:1;gap:9px;cursor:pointer;overflow-wrap:anywhere;font-size:12.5px;min-width:0}
.model-list input {appearance:none;flex:none;margin:0;width:13px;height:13px;border-radius:50%;border:1px solid #777}
.model-list input:checked {background:var(--stage-amber);box-shadow:inset 0 0 0 3px var(--card-bg);border-color:var(--stage-marker)}
.model-list input:focus-visible {outline:1px solid var(--stage-amber);outline-offset:2px}
.role .s-row {gap:10px;padding:14px 10px 14px 16px}
.role .s-row>.ico {--ico:16px;color:var(--fg-3)}
.role-title {flex:none;min-width:84px}
.role-title b {color:var(--fg)}
.role-title p {font-size:11.5px;color:var(--fg-3)}
.role .binding-select {flex:1;min-width:0}
.binding-select :deep(.ask-model) {justify-content:flex-end;gap:8px;padding:0 7px;box-shadow:none;background:transparent;font-size:13px;text-align:right}
.binding-select :deep(.ask-model:has(small)) {height:44px}
.binding-select :deep(.ask-model:is(:hover,[aria-expanded=true])) {background:var(--hover)}
.binding-select :deep(.ask-model-chev) {margin-left:0}
.tune.icon-action {color:var(--fg-3)}
.tune.icon-action:is(:hover,[aria-expanded=true]):enabled {color:var(--fg);background:var(--hover)}
.tune.icon-action::after {top:calc(100% + 3px);bottom:auto;left:auto;right:0;transform:none}
.role:last-child .tune.icon-action::after {top:auto;bottom:calc(100% + 3px)}
.options {display:flex;flex-wrap:wrap;gap:12px;background:var(--topbar);padding:14px 16px 16px;border-top:1px solid var(--hairline)}
.binding-source {flex-basis:100%;display:flex;flex-wrap:wrap;gap:3px 10px;align-items:baseline;overflow-wrap:anywhere;font-size:12px;color:var(--fg-3)}
.binding-source code {font-size:11.5px;color:var(--fg-2)}
.limits {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;width:100%}
.limits input {width:100%;min-width:0;font-variant-numeric:tabular-nums}
.options .fld {flex:1 0 100px}
.options .fld:last-child {flex-basis:146px}
.editor-footer {flex:none;font-size:12px;padding:10px 16px;gap:10px;color:#bebebe;border-top:1px solid var(--line);overflow-wrap:anywhere}
.editor-footer p {max-height:75px;overflow:auto}
.editor-footer [role=alert] {color:var(--err)}
@container (min-width:760px) {
  .wide .interface-provider-manager {display:grid;grid-template-columns:var(--provider-width,242px) 1px minmax(0,1fr);overflow:hidden}
  .wide .provider-sidebar {background:var(--rp-bg-sidebar);padding:16px 12px;overflow:auto}
  .wide .provider-list {background:none;border:0}
  .wide .provider-row+.provider-row {border:0}
  .wide .provider-workbench {overflow:auto;background:var(--rp-bg-main);padding:24px clamp(24px,4vw,60px) 48px}
  .wide .provider-workbench>* {max-width:920px;margin:0 auto}
  .wide .provider-form-grid {grid-template-columns:repeat(2,minmax(0,1fr));column-gap:16px}
  .wide .full {grid-column:1/-1}
  .wide .connections h3 {font-size:16px}
  .wide .connections .provider-pane-head {margin-bottom:14px}
  .wide .role .s-row {padding:16px 14px 16px 20px}
  .wide .options {padding:16px 18px 18px 46px}
  .wide .roles h3 {font-size:16px}
}
@container (max-width:390px) {
  .editor-head,.wide .editor-head {gap:4px;padding-inline:6px}
  .wide .editor-head>.icon-action:first-child {margin-left:0}
  .editor-head h2 {font-size:13px}
  .segmented button,.save {padding-inline:6px}
  .provider-sidebar,.provider-workbench {padding-inline:12px}
  .role .s-row {gap:6px;padding-inline:12px 8px}
  .role .s-row>.ico {display:none}
}
@container (max-width:340px) {
  .editor-head h2 {font-size:12px}
  .segmented button,.save {padding-inline:4px}
  .options {gap:10px;padding-inline:10px}
  .binding-select :deep(.ask-model) {gap:4px;padding:0 3px;font-size:12px}
}
</style>
