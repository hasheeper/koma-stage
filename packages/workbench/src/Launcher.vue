<script setup lang="ts">
import {computed,nextTick,onMounted,ref,shallowRef,watchEffect} from 'vue'
import type {Folio} from '@koma/protocol'
import {apiClient,client,workKey} from './surface'
import {hostModels} from './host-models'
import StageUpdates from './StageUpdates.vue'
import {setTabBrand} from './branding'
import type {UpdateStatus} from '@koma/server/updates'
import StageModelSettings from './StageModelSettings.vue'
import './launcher-rp.css'
import LibraryHome,{type Work,type Recent} from './LibraryHome.vue'
import AppIcon from './AppIcon.vue'
import SessionSidebar from './SessionSidebar.vue'
import PanelDivider from './PanelDivider.vue'
import BranchMap from './BranchMap.vue'
import PopoverMenu from './shared/ui/PopoverMenu.vue'

type Directory=Awaited<ReturnType<Awaited<ReturnType<typeof client.api.sessions.$get>>['json']>>
type Session=Directory['sessions'][number]
type Branch=Session['branches'][number]
type Saved=Folio['slots'][number]
type Dialog={title:string;action:string;destructive?:boolean;description?:string;value?:string;limit?:number;fork?:()=>void;submit:(value:string)=>Promise<void>|void}
const works=ref<Work[]>([])
const work=ref<Work>()
const directory=shallowRef<Directory>()
const sessionId=ref('')
const branchId=ref('')
const byId=(id:string)=>directory.value!.sessions.find(s=>s.id===id)!
function openRecord(id:string) {
  const item=byId(id)
  void run(()=>details(item,active(item)))
}
const session=computed(()=>directory.value?.sessions.find(s=>s.id===sessionId.value))
const branch=computed(()=>session.value?.branches.find(b=>b.id===branchId.value))
const slots=shallowRef<Saved[]>([])
const points=shallowRef<{id:string;label:string}[]>([])
const manual=ref(true)
const error=ref('')
const pending=ref(false)
const center=hostModels(client)
const settings=ref(false)
const sidebar=ref(true)
const timeline=ref(true)
const modelsEnabled=ref(false)
const updatesEnabled=ref(false)
const updatePanel=ref<InstanceType<typeof StageUpdates>>()
const updates=shallowRef<UpdateStatus>()
watchEffect(()=>setTabBrand(settings.value ? undefined : work.value))
const updateWork=computed(()=>{
  if (!updatesEnabled.value) return
  // A damaged single-work install can still be repaired using its installation record.
  if (works.value.length===1) return works.value[0]
  return works.value.find(item=>item.appId===updates.value?.appId)
})
const reopened=new URLSearchParams(location.search).has('updates')
const nextVersion=computed(()=>{
  const status=updates.value
  if (status?.pending) return status.pending
  if (status?.plan?.kind==='app_patch' || status?.plan?.kind==='full_required') return status.target?.release
})
const updateLabel=computed(()=>nextVersion.value ? '更新至 v'+nextVersion.value : '检查更新')
const dialog=ref<HTMLDialogElement>()
const form=shallowRef<Dialog>()
const draft=ref('')
const date=new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const when=(time:number)=>time ? date.format(time) : '时间未知'
const slotCards=computed(()=>directory.value?.slots.map((id,index)=>({id,index,slot:savedAt(id)})) ?? [])
const active=(s:Session)=>s.branches.find(b=>b.id===s.branchId)!
const rpc=computed(()=>apiClient(work.value?.key ?? '0').api.sessions)
const savedAt=(id:string)=>slots.value.find(slot=>slot.id===id)
function ask(input:Dialog) {
  form.value=input
  draft.value=input.value ?? ''
  error.value=''
  nextTick(()=>{
    dialog.value?.showModal()
    dialog.value?.querySelector('input')?.select()
  })
}
async function run(task:()=>Promise<void>) {
  if (pending.value) return
  pending.value=true
  error.value=''
  try { await task() }
  catch { error.value='无法完成操作，请检查会话是否正在运行或已在其他窗口更新。' }
  finally { pending.value=false }
}
async function submit() {
  if (!form.value) return
  await form.value.submit(draft.value.trim())
  dialog.value?.close()
}
function check(response:Response) {
  if (!response.ok) throw Error()
}
async function refresh() {
  const result=await rpc.value.$get()
  check(result)
  directory.value=await result.json()
  if (session.value) await details(session.value,branch.value ?? active(session.value))
}
async function choose(item:Work) {
  work.value=item
  sessionId.value=''
  directory.value=undefined
  settings.value=false
  window.history.replaceState(null,'','/?work='+item.key)
  if (!item.problem) await refresh()
}
async function details(s:Session,b:Branch) {
  const param={sid:s.id,bid:b.id}
  const api=rpc.value[':sid']
  const [history,folio]=await Promise.all([
    api.branches[':bid'].checkpoints.$get({param}),
    api.slots.$get({param}),
  ])
  check(history)
  check(folio)
  points.value=await history.json()
  slots.value=(await folio.json()).slots
  if (sessionId.value!==s.id) manual.value=!!directory.value?.slots.length
  sessionId.value=s.id
  branchId.value=b.id
}
type Target={
  branchId:string;expectedHead:string;checkpointId?:string;slot?:string;version?:string;fork?:boolean
}
function enter(key:string,id:string,target?:Target) {
  const params=new URLSearchParams({view:'play',work:key,session:id,resume:'1'})
  if (target) params.set('target',JSON.stringify(target))
  location.assign('/?'+params)
}
function play(id:string,branch:Branch) {
  enter(work.value!.key,id,{branchId:branch.id,expectedHead:branch.head})
}
function resume(item:Work,recent:Recent) {
  enter(item.key,recent.id,{branchId:recent.branchId,expectedHead:recent.head})
}
function create() {
  const clientRequestId=crypto.randomUUID()
  ask({title:'新建观测会话',value:'观测 '+((directory.value?.sessions.length ?? 0)+1),action:'创建并进入',
    async submit(name) {
      const response=await rpc.value.$post({json:{clientRequestId,name}})
      check(response)
      enter(work.value!.key,(await response.json()).id)
    }})
}
function edit(s:Session,b?:Branch,remove=false) {
  const noun=b ? '分支' : '会话'
  const name=b?.name ?? s.name
  const verb=b ? '隐藏' : '删除'
  ask({title:(remove ? verb : '重命名')+noun,action:remove ? verb : '保存',
    destructive:remove,
    value:remove ? undefined : name,
    description:remove ? '「'+name+'」将从存档目录移除。'+(b ? '可在「已隐藏」中恢复显示。' : '其中的分支与快照也会一同移除。') : undefined,
    async submit(value) {
      const api=rpc.value[':sid']
      const param={sid:s.id,bid:b?.id ?? ''}
      const input={param,json:{name:value}}
      if (b) {
        const target=api.branches[':bid']
        check(remove ? await target.$delete({param}) : await target.$patch(input))
      } else check(remove ? await api.$delete({param}) : await api.$patch(input))
      await refresh()
    }})
}
async function showBranch(sid:string,bid:string) {
  check(await rpc.value[':sid'].branches[':bid'].show.$post({param:{sid,bid}}))
  await refresh()
}
function restore(s:Session,b:Branch|undefined,id:string,save?:Saved,fork=false) {
  const branchId=save?.branchId ?? b?.id
  if (!branchId) return
  const target={branchId,expectedHead:b?.head ?? id,checkpointId:id,slot:save?.id,version:save?.version,fork}
  const open=()=>enter(work.value!.key,s.id,target)
  if (fork) return ask({title:'从这里新建分支？',description:'原分支的后续进度会保留。',action:'新建并进入',submit:open})
  if (b?.head===id) return open()
  ask({title:save ? '读取手动快照？' : '回到这个检查点？',
    description:'读取后，「'+(b?.name ?? save?.branchName)+'」将'+(b ? '' : '重新显示并')+'从这里继续，替换该分支的当前进度。',
    action:'读取',submit:open,
    fork:save ? ()=>enter(work.value!.key,s.id,{...target,fork:true}) : undefined})
}
function loadSlot(s:Session,slot:Saved) {
  restore(s,s.branches.find(b=>b.id===slot.branchId),slot.checkpointId,slot)
}
function changeSlot(s:Session,slot:string,operation:'save'|'note'|'delete') {
  const saved=savedAt(slot)
  const current=active(s)
  const save=operation==='save'
  ask({title:save ? (saved ? '覆盖手动快照' : '保存手动快照') : operation==='note' ? '编辑便签' : '删除手动快照',
    description:save ? current.name+' · '+current.label : saved?.summary.label,
    value:operation==='note' ? saved?.note : undefined,limit:28,
    action:operation==='delete' ? '删除' : '保存',destructive:operation==='delete',
    async submit(note) {
      const result=await rpc.value[':sid'].slots.$post({param:{sid:s.id},json:{
        operation,slot,version:saved?.version ?? null,note,expectedCheckpointId:current.head,
      }})
      check(result)
      slots.value=(await result.json()).slots
    }})
}
async function openModels() {
  await center.refresh()
  settings.value=true
}
async function home() {
  settings.value=false
  work.value=undefined
  sessionId.value=''
  directory.value=undefined
  window.history.replaceState(null,'','/')
  const result=await fetch('/api/apps')
  check(result)
  const catalog=await result.json()
  works.value=catalog.apps
  modelsEnabled.value=catalog.modelsEnabled
  updatesEnabled.value=catalog.updatesEnabled
  if (modelsEnabled.value) await center.refresh()
}
onMounted(()=>run(async()=>{
  const openWork=new URLSearchParams(location.search).has('work')
  await home()
  const initial=works.value.find(w=>w.key===workKey)
  if (openWork && initial) await choose(initial)
}))
</script>
<template>
  <div class="rp-root">
    <nav class="activity-rail" aria-label="作品导航">
      <div class="home-anchor">
        <button class="act-item" :class="{active:!settings && !work}" aria-label="作品库" :disabled="pending" @click="run(home)">
          <span class="act-pill"/><span class="act-box"><AppIcon name="i-home"/></span>
        </button>
      </div>
      <div class="rail-application-stack">
        <div v-if="works.length" class="application-shortcut-group">
          <button v-for="item in works" :key="item.key" class="act-item" :class="{active:!settings && work?.key===item.key}"
            :aria-label="item.title+' 会话'" :disabled="pending || !!item.problem" @click="run(()=>choose(item))">
            <span class="act-pill"/><span class="act-box"><img v-if="item.cover" :src="item.cover" alt=""/>
              <AppIcon v-else :name="item.problem ? 'i-alert' : 'i-book-open'"/></span>
            <span v-if="item.key===updateWork?.key && (nextVersion || updates?.broken)" class="update-dot"/>
          </button>
        </div>
      </div>
      <div class="tool-group" v-if="modelsEnabled || updatesEnabled">
        <button v-if="updatesEnabled" class="tool-btn update-tool" aria-label="Koma Stage 更新" @click="updatePanel?.show('stage')">
          <AppIcon name="i-refresh"/>
          <span v-if="updates?.host" class="update-dot"/>
        </button>
        <button v-if="modelsEnabled" class="tool-btn model-tool" :class="{'is-active':settings}" aria-label="模型与供应商" :disabled="pending"
          @click="run(openModels)"><AppIcon name="i-model"/></button>
      </div>
    </nav>
    <div class="workspace">
      <p v-if="error && !form" role="alert">{{error}} <button @click="run(work ? refresh : home)">重新加载</button></p>
      <p v-if="!settings && center.current.value?.providers.some(p=>p.needsApiKey)" role="status" class="key-notice">
        本机账户无法读取已保存的 API Key。<button class="ui-button" :disabled="pending" @click="run(openModels)">重新输入密钥</button>
      </p>
      <section v-if="settings && center.current.value" class="settings">
        <StageModelSettings wide :center="center" @back="settings=false"/>
      </section>
      <LibraryHome v-else-if="!work" :works="works" :target="nextVersion" :update-key="updateWork?.key" @update="updatePanel?.show('app')" :pending="pending" @select="item=>run(()=>choose(item))"
        @create="item=>run(async()=>{await choose(item);create()})" @resume="resume"/>
      <main v-else-if="directory && !session" class="work-intro">
        <div class="page">
          <header class="crumb"><button @click="run(home)">作品库</button><AppIcon name="i-chevron"/><span>{{work.title}}</span></header>
          <section class="hero">
            <img v-if="work.cover" :src="work.cover" alt=""/>
            <div class="hero-content">
              <h1>{{work.title}}</h1>
              <div class="hero-version">
                v{{work.release}}
                <span class="icon-action" role="img" tabindex="0" aria-label="校验通过" data-tip="校验通过">
                  <AppIcon name="i-verified"/>
                </span>
                <button v-if="work.key===updateWork?.key" class="icon-action hero-update"
                  :aria-label="updateLabel" :data-tip="updateLabel" @click="updatePanel?.show('app')">
                  <AppIcon :name="nextVersion ? 'i-down' : 'i-refresh'"/>
                  <span v-if="nextVersion">v{{nextVersion}}</span>
                </button>
              </div>
              <div class="actions">
                <button v-if="directory.sessions.length" class="btn stage-primary" :disabled="active(directory.sessions[0]).unavailable" @click="play(directory.sessions[0].id,active(directory.sessions[0]))">
                  <AppIcon name="i-play"/>继续最近观测
                </button>
                <button class="btn" :class="{'stage-primary':!directory.sessions.length}" @click="create"><AppIcon name="i-plus"/>新建观测会话</button>
              </div>
            </div>
          </section>
          <div v-for="(item,index) in directory.otherVersions" :key="index" class="row">
            <span>{{item.name}} · 请使用 v{{item.release}} 打开此存档</span>
            <button v-if="work.key===updateWork?.key" class="btn" @click="updatePanel?.show('app')">版本与更新</button>
          </div>
          <h2>观测会话 <small>{{directory.sessions.length}}</small></h2>
          <article v-for="s in directory.sessions" :key="s.id" class="row">
            <button class="summary records-hub-row" :aria-label="'查看 '+s.name+' 的谱系'" @click="openRecord(s.id)">
              <AppIcon name="i-layers"/>
              <span><b>{{s.name}}</b><small>{{active(s).name}} · {{active(s).label}}</small></span>
            </button>
            <time>{{when(s.lastPlayed)}}</time>
            <button class="icon-action" aria-label="重命名会话" data-tip="重命名" @click="edit(s)"><AppIcon name="i-annotate"/></button>
            <button class="icon-action" aria-label="删除会话" data-tip="删除" @click="edit(s,undefined,true)"><AppIcon name="i-trash"/></button>
            <button class="btn" :disabled="active(s).unavailable" @click="play(s.id,active(s))"><AppIcon name="i-play"/>继续</button>
          </article>
          <p v-if="!directory.sessions.length" class="empty">新建会话后，可在这里查看分支和手动快照。</p>
        </div>
      </main>
      <template v-else-if="directory && session && branch">
        <div class="topbar launcher-bar">
          <button class="icon-action" aria-label="切换会话侧栏" @click="sidebar=!sidebar"><AppIcon name="i-layers"/></button>
          <button @click="run(home)">作品库</button><AppIcon name="i-chevron"/>
          <button @click="sessionId=''">{{work.title}}</button><AppIcon name="i-chevron"/><span>{{session.name}}</span>
          <button v-if="work.key===updateWork?.key" class="work-version" :class="{available:nextVersion}"
            aria-label="版本与更新" :title="work.title+' · 版本与更新'" @click="updatePanel?.show('app')">
            v{{work.release}}<AppIcon :name="nextVersion ? 'i-down' : 'i-chevron'"/>
          </button>
          <button class="icon-action" aria-label="切换时间线" @click="timeline=!timeline"><AppIcon name="i-history"/></button>
        </div>
        <div class="workspace-body">
          <SessionSidebar v-if="sidebar && session" :work="work" :sessions="directory.sessions" :selected="sessionId"
            @back="sessionId=''" @create="create" @open="openRecord" @play="id=>play(id,active(byId(id)))"
            @rename="id=>edit(byId(id))" @remove="id=>edit(byId(id),undefined,true)"/>
          <PanelDivider v-if="sidebar && session" class="left-divider" label="调整会话侧栏宽度"
            setting="session-width" :initial="220" :min="152" :max="440"/>
          <main class="records-workspace-view">
            <div class="records-hub-shell">
              <header class="records-hub-head">
                <h1>{{session.name}}</h1>
                <div class="records-hub-actions">
                  <button class="ui-button" @click="sessionId=''"><AppIcon name="i-back"/>全部会话</button>
                  <PopoverMenu v-if="session.hiddenBranches?.length" id="hidden-branches" label="恢复显示分支" side="right" compact>
                    <template #trigger="{open,toggle}">
                      <button class="ui-button" aria-haspopup="menu" :aria-expanded="open" @click="toggle">
                        <AppIcon name="i-eye-off"/>已隐藏 {{session.hiddenBranches.length}}
                      </button>
                    </template>
                    <template #default="{close}">
                      <p class="menu-label">恢复显示分支</p>
                      <button v-for="item in session.hiddenBranches" :key="item.id" class="menu-item" role="menuitem"
                        @click="close();run(()=>showBranch(sessionId,item.id))"><AppIcon name="i-eye"/>{{item.name}}</button>
                    </template>
                  </PopoverMenu>
                  <button class="ui-button" @click="restore(session,branch,branch.head,undefined,true)"><AppIcon name="i-branch"/>新建分支</button>
                </div>
              </header>
              <BranchMap :key="session.id" :nodes="session.branches" :selected="branch.id" :current="session.branchId"
                @select="id=>run(()=>details(session!,session!.branches.find(b=>b.id===id)!))"/>
              <section class="records-hub-panel">
                <div class="row selected-branch">
                  <div class="summary">
                    <AppIcon name="i-branch"/>
                    <span><b>{{branch.name}}</b><small>{{branch.label}}</small></span>
                  </div>
                  <button class="icon-action" aria-label="重命名分支" data-tip="重命名" @click="edit(session,branch)"><AppIcon name="i-annotate"/></button>
                  <button class="icon-action" aria-label="隐藏分支" data-tip="隐藏分支" :disabled="session.branches.length===1" @click="edit(session,branch,true)"><AppIcon name="i-eye-off"/></button>
                  <button class="ui-button stage-continue" :disabled="branch.unavailable" @click="play(session.id,branch)"><AppIcon name="i-play"/>继续分支</button>
                </div>
                <div class="slot-body">
                  <header class="slot-toolbar">
                    <div class="tabs stage-segments">
                      <button v-if="directory.slots.length" :aria-pressed="manual" @click="manual=true">手动快照</button>
                      <button :aria-pressed="!manual" @click="manual=false">分支检查点</button>
                    </div>
                    <p v-if="manual && branch.id!==session.branchId" class="hint">保存自 {{active(session).name}}</p>
                  </header>
                  <template v-if="manual">
                    <article v-for="{id,index,slot} in slotCards" :key="id" class="row slot" :class="{vacant:!slot}">
                      <span class="number">{{String(index+1).padStart(2,'0')}}</span>
                      <template v-if="slot">
                        <button class="summary" @click="loadSlot(session,slot)">
                          <b>{{slot.note || slot.summary.excerpt || slot.summary.label}}</b>
                          <small v-if="slot.branchId!==branch.id" class="source">{{slot.branchName}}</small>
                          <small v-if="slot.note || slot.summary.excerpt" class="slot-location">{{slot.summary.label}}</small>
                        </button>
                        <time>{{when(slot.savedAt)}}</time>
                        <button class="icon-action" aria-label="编辑便签" data-tip="编辑便签" @click="changeSlot(session,id,'note')"><AppIcon name="i-annotate"/></button>
                        <button class="icon-action" aria-label="覆盖快照" data-tip="覆盖" @click="changeSlot(session,id,'save')"><AppIcon name="i-save"/></button>
                        <button class="icon-action" aria-label="删除快照" data-tip="删除" @click="changeSlot(session,id,'delete')"><AppIcon name="i-trash"/></button>
                        <button class="ui-button" @click="loadSlot(session,slot)">读取</button>
                      </template>
                      <template v-else>
                        <span class="summary blank">空槽位</span>
                        <button class="ui-button" @click="changeSlot(session,id,'save')"><AppIcon name="i-save"/>保存快照</button>
                      </template>
                    </article>
                  </template>
                  <template v-else>
                    <article v-for="point in points" :key="point.id" class="row checkpoint">
                      <button class="summary" @click="restore(session,branch,point.id)">
                        <AppIcon :name="point.id===branch.head ? 'i-history' : 'i-branch'"/>{{point.label}}
                      </button>
                      <button v-if="point.id===branch.head" class="ui-button" @click="play(session.id,branch)">继续</button>
                      <button class="ui-button" @click="restore(session,branch,point.id,undefined,true)">从此处分叉</button>
                    </article>
                  </template>
                </div>
              </section>
            </div>
          </main>
          <PanelDivider v-if="timeline && session && branch" class="right-divider" label="调整时间线宽度"
            setting="timeline-width" :initial="176" :min="135" :max="300" right/>
          <aside v-if="timeline && session && branch" class="sidebar-secondary">
            <div class="side-heading">时间线</div>
            <div class="track-name"><AppIcon name="i-branch"/>{{branch.name}}</div>
            <button v-for="point in points" :key="point.id" class="point" :aria-current="point.id===branch.head" @click="restore(session,branch,point.id)">
              {{point.label}}
            </button>
          </aside>
        </div>
      </template>
    </div>
    <StageUpdates v-if="updatesEnabled" ref="updatePanel" :work="updateWork"
      :reopened="reopened" @status="updates=$event"/>
    <dialog ref="dialog" class="stage-prompt" :aria-label="form?.title" @close="form=undefined;error=''">
      <form v-if="form" @submit.prevent="run(submit)">
        <h3>{{form.title}}</h3><p v-if="form.description">{{form.description}}</p>
        <input v-if="form.value!==undefined" v-model="draft" :aria-label="form.title" :maxlength="form.limit ?? 64" autofocus/>
        <p v-if="error" role="alert">{{error}}</p>
        <footer><button type="button" @click="dialog?.close()">取消</button>
          <button v-if="form.fork" type="button" :disabled="pending" @click="form.fork()">保留原进度并分叉</button>
          <button type="submit" :class="form.destructive ? 'danger' : 'stage-primary'"
            :disabled="pending || (form.value!==undefined && !form.limit && !draft.trim())">{{form.action}}</button></footer>
      </form>
    </dialog>
  </div>
</template>
<style>
.rp-root {display:flex;height:100dvh;background:var(--rp-bg-main)}
.update-tool {position:relative}
.activity-rail .update-tool svg {width:17px;height:17px;stroke-width:1.6}
.activity-rail .model-tool svg {width:22px;height:22px}
.update-dot {position:absolute;right:4px;top:4px;width:8px;height:8px;background:#87d8cd;border-radius:50%;box-shadow:0 0 0 2px var(--canvas)}
.update-tool .update-dot {background:var(--stage-amber)}
.rp-root .application-shortcut-group {display:flex;flex-direction:column;align-items:center;gap:6px}
.rp-root .rail-application-stack {overflow-y:auto;scrollbar-width:none}
.rp-root .act-box img,.identity img {object-position:79% center;object-fit:cover}
.rp-root .activity-rail button:focus-visible {outline:1px solid var(--rp-focus);outline-offset:-2px}
.rp-root .activity-rail button::after {
  content:attr(aria-label);position:fixed;left:52px;white-space:nowrap;
  padding:3px 9px;background:#292929;color:#ddd;font-size:12px;border-radius:5px;
  opacity:0;visibility:hidden;pointer-events:none;box-shadow:0 2px 10px #0004
}
.rp-root .activity-rail button:is(:focus-visible,:hover)::after {opacity:1;visibility:visible;transition:opacity .12s .25s}
.rp-root .icon-action {color:#929292}
.rp-root .icon-action:is(:hover,:focus-visible,[aria-expanded=true]) {background:#ffffff0f;color:#eee}
.rp-root .ui-button {display:inline-flex;align-items:center;gap:6px;min-height:28px;padding:4px 10px;white-space:nowrap;
  border-radius:6px;font-size:12px;line-height:18px;color:#d3d3d3;background:var(--ui-bg-control)}
.rp-root .ui-button:hover {color:#eee;background:var(--hover)}
.rp-root .ui-button .ico {width:14px;height:14px}
.rp-root .workspace,.rp-root .settings {display:flex;flex-direction:column;min-height:0;min-width:0;flex:1}
.rp-root .settings {width:100%}
.rp-root .key-notice {display:flex;align-items:center;gap:8px;margin:12px 20px;color:var(--stage-amber);font-size:13px}
.rp-root .topbar,.rp-root .workspace-body,.rp-root .identity,.rp-root .side-heading,.rp-root .track-name {display:flex}
.rp-root .topbar {gap:10px;font-size:12px;color:var(--rp-text-sub)}
.rp-root .topbar>.ico {width:12px;height:12px;color:#777}
.rp-root .topbar span,.rp-root .topbar button {overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.rp-root .topbar span {color:var(--rp-text-title)}
.rp-root .topbar .icon-action:last-child {margin-left:auto;margin-right:-6px}
.rp-root .topbar .work-version {display:flex;align-items:center;gap:4px;margin-left:auto;flex:none;font-size:12px}
.rp-root .topbar .work-version .ico {--ico:12px}
.rp-root .topbar .work-version.available {color:#87d8cd}
.rp-root .topbar .work-version + .icon-action {margin-left:0}
.rp-root .workspace-body {min-height:0;flex:1}
.rp-root aside {overflow:auto;flex:none;padding:0 10px;scrollbar-width:thin}
.rp-root .sidebar-primary {width:var(--session-width,220px);max-width:34vw;background:var(--rp-bg-sidebar)}
.rp-root .sidebar-secondary {width:var(--timeline-width,176px);max-width:25vw;background:var(--rp-bg-sidebar)}
.rp-root .identity {width:100%;align-items:center;gap:10px;text-align:left;border-bottom:1px solid var(--rp-border-dim);padding:17px 2px}
.rp-root .identity img {width:44px;height:54px;border-radius:6px}
.rp-root .identity span,.rp-root .session-record strong,.rp-root .session-record small,.rp-root .track-name {overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.rp-root .side-heading {justify-content:space-between;align-items:center;height:42px;padding-left:4px;font-size:12px;font-weight:550;color:#aaa}
.rp-root .session-record {position:relative;display:grid;width:100%;text-align:left;gap:3px;padding:7px 10px;line-height:1.4;border-radius:6px}
.rp-root .session-record[aria-current=true] {background:var(--ui-bg-row-selected);color:var(--fg)}
.rp-root .session-record[aria-current=true]:hover {background:var(--hover)}
.rp-root .point:hover,.rp-root .row:hover {background-color:var(--ui-bg-row-hover)}
.rp-root .track-name {align-items:center;gap:6px;font-size:12px;padding:6px 0;border-bottom:1px solid var(--rp-border-dim);margin-bottom:8px}
.rp-root .point {display:block;position:relative;width:100%;text-align:left;line-height:1.5;font-size:11.5px;color:#aaa;padding:6px 0 6px 18px}
.rp-root .point::before {content:"";position:absolute;top:12px;left:4px;width:5px;height:5px;border-radius:50%;background:#787878}
.rp-root .point[aria-current=true] {color:var(--fg)}
.rp-root .point[aria-current=true]::before {background:var(--fg-2)}
.rp-root .session-record strong {font-size:13px;font-weight:500}
.rp-root .row,.rp-root .summary,.rp-root .tabs {display:flex;align-items:center}
.rp-root .row {gap:4px;min-height:48px;padding:7px 0;border-top:1px solid var(--ui-border-section)}
.rp-root .row>.ui-button {margin-left:8px}
.rp-root .summary {flex:1;gap:12px;min-width:0;text-align:left;align-self:stretch}
.rp-root .summary>span,.rp-root .summary b,.rp-root .summary small {overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.rp-root .summary b,.rp-root .summary small,.rp-root .identity small {display:block}
.rp-root .summary b {font-weight:500;color:#e2e2e2;font-size:13px}
.rp-root .summary .ico {color:var(--rp-text-sub);flex:none}
.rp-root :is(.number,time,small,.hint,.empty,.blank) {font-size:12px;font-weight:400;color:var(--rp-text-sub)}
.rp-root :is(time,.number) {font-variant-numeric:tabular-nums}
.rp-root .selected-branch {padding:11px 14px;border-top:0;border-bottom:1px solid var(--ui-border-section)}
.rp-root .slot-body {padding:0 14px}
.rp-root .slot-toolbar {display:flex;align-items:center;gap:12px;padding:10px 0}
.rp-root .tabs {gap:2px;flex:none;border-radius:8px;padding:3px;background:var(--field-focus)}
.rp-root .tabs button {padding:3px 11px;border-radius:6px;font-size:12px}
.rp-root .hint {overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11.5px}
.rp-root .slot .number {width:28px;flex:none;font-size:11.5px}
.rp-root .slot time {margin-right:16px}
.rp-root .slot .summary {position:relative}
.rp-root .slot .source {flex:none;max-width:40%}
.rp-root .slot .slot-location {flex:1;min-width:0;font-size:11.5px;opacity:0;transition:opacity .12s}
.rp-root .slot:is(:hover,:focus-within) .slot-location {opacity:1}
@container (max-width:640px) {
  .rp-root .slot .slot-location {
    position:absolute;bottom:100%;left:0;padding:3px 8px;pointer-events:none;
    background:var(--ui-bg-control);border:1px solid var(--rp-border-dim);border-radius:5px
  }
}
.rp-root .vacant .ui-button {background:transparent;color:var(--rp-text-sub)}
.rp-root .vacant .ui-button:hover {background:var(--ui-bg-row-hover);color:#eee}
.rp-root .vacant :is(.number,.blank) {color:#858585}
@media(hover:hover) {
  .rp-root .row:not(:hover,:focus-within) .icon-action {opacity:0}
}
@container (max-width:540px) {
  .rp-root .slot-toolbar {flex-direction:column;align-items:flex-start;gap:4px}
  .rp-root .slot time {display:none}
  .rp-root .slot .number {width:20px}
  .rp-root .row>.ui-button {padding-inline:8px;margin-left:3px}
  .rp-root .records-hub-head {flex-wrap:wrap;gap:6px}
}
@container (max-width:410px) {
  .rp-root .slot-body {padding:0 8px}
  .rp-root .selected-branch {padding:10px 8px}
  .rp-root .records-hub-panel .row {gap:0}
  .rp-root .records-hub-panel .row .summary {gap:5px}
  .rp-root .slot .icon-action {--action-size:24px}
}
.rp-root .empty {padding:18px}
.rp-root [role=alert] {color:var(--err);margin:12px 20px}
@media(max-width:1040px) {.rp-root .sidebar-secondary,.rp-root .right-divider,.rp-root .topbar .icon-action:last-child {display:none}}
@media(max-width:820px) {
  .rp-root .sidebar-primary,.rp-root .left-divider,.rp-root .topbar .icon-action:first-child,.rp-root .row time {display:none}
  .rp-root .records-workspace-view:not(.home-workspace-view) {padding:12px}
  .rp-root .records-hub-head {margin:6px 0 14px}
  .rp-root .summary {gap:8px}
}
</style>
<style scoped>
.work-intro {flex:1;min-height:0;overflow:auto;background:var(--rp-bg-main)}
.work-intro .page {max-width:1100px;margin:auto;padding:0 28px 50px}
.crumb,.btn,.hero-version,.actions {display:flex;align-items:center}
.crumb {gap:10px;height:70px;color:var(--fg-3);white-space:nowrap}
.crumb span {overflow:hidden;text-overflow:ellipsis;color:#ddd}
.crumb .ico {width:12px;color:#666}
.hero {position:relative;isolation:isolate;overflow:hidden;display:flex;align-items:center;min-height:clamp(250px,24vw,336px);
  border-radius:14px;background:var(--ui-bg-section)}
.hero img,.hero::after {position:absolute;inset:0;width:100%;height:100%;z-index:-1}
.hero img {object-fit:cover;object-position:70% 25%}
.hero::after {content:"";background:linear-gradient(90deg,#181818f7 0%,#181818b8 30%,transparent 74%)}
.hero-content {padding:clamp(24px,3vw,46px)}
.hero h1 {margin:0;color:var(--fg);font-weight:600;letter-spacing:.03em;font-size:clamp(24px,2.55vw,36px);line-height:1.3}
.hero-version {margin:5px 0 14px;color:var(--fg-2);font-size:12px;line-height:1.5}
.hero-version .icon-action {--ico:17px;color:inherit}
.hero-version .icon-action:first-child {margin-left:3px}
.hero-version .hero-update {display:flex;justify-content:center;width:auto;min-width:28px;padding:0 5px;gap:4px;color:#87d8cd}
.actions {gap:10px;flex-wrap:wrap}
.btn {gap:6px;border-radius:7px;padding:6px 13px;white-space:nowrap;background:var(--ui-bg-control);color:#ddd;justify-content:center}
.btn:hover {background:var(--hover)}
.hero .btn {padding:9px 16px}
.hero .btn:not(.stage-primary) {background:#ffffff1c;color:white}
.hero .btn:not(.stage-primary):hover {background:#ffffff29}
.btn.stage-primary {font-weight:550}
h2 {font-size:16px;color:#eee;font-weight:550;margin:30px 0 12px}
h2 small {margin-left:5px;font-size:13px}

.work-intro .row {min-height:66px;padding:10px 12px;border-top:0;border-bottom:1px solid var(--rp-border-dim)}
.work-intro .summary b {font-weight:500;color:#e2e2e2;font-size:14px}
.work-intro .row>.btn {margin-left:10px}
.work-intro .row time {margin-right:12px}
.work-intro .summary .ico {color:#999}
.work-intro .records-hub-row {border:0;padding:0}
.work-intro .summary small,.work-intro .row time {font-size:12px;color:var(--rp-text-sub)}
@media(max-width:840px) {
  .work-intro .page {padding:0 16px 28px}
  .work-intro .row time {display:none}
  .crumb {height:52px}
}
@media(max-width:570px) {
  .hero {min-height:228px;align-items:flex-end}
  .hero-content {padding:18px}
  .hero img {object-position:76% 28%}
  .hero::after {background:linear-gradient(45deg,var(--canvas),#181818a8 48%,transparent)}
  .hero-version {margin:3px 0 10px}
  .btn,.hero .btn {padding:6px 9px;font-size:12px}
  .work-intro .row {padding:10px 0;gap:0}
  .work-intro .summary .ico {display:none}
}
</style>
