<script lang="ts">
export type Recent={id:string;name:string;lastPlayed:number;branch:string;branchId:string;head:string}
export type Work={
  key:string;appId:string;release:string;saveLine?:string;title:string;cover?:string;problem?:string;count:number;recent:Recent[]
}
</script>
<script setup lang="ts">
import {computed,ref} from 'vue'
import AppIcon from './AppIcon.vue'
import StageBrand from './StageBrand.vue'
const props=defineProps<{works:Work[];pending:boolean;target?:string;updateKey?:string}>()
const emit=defineEmits<{update:[];select:[item:Work];create:[item:Work];resume:[item:Work,record:Recent]}>()
const search=ref('')
const visible=computed(()=>props.works.filter(w=>(w.title+' '+w.appId).toLowerCase().includes(search.value.trim().toLowerCase())))
const recent=computed(()=>visible.value.flatMap(item=>item.recent.map(record=>({item,record})))
  .sort((a,b)=>b.record.lastPlayed-a.record.lastPlayed).slice(0,10))
const date=new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
</script>
<template>
  <section class="records-workspace-view home-workspace-view" aria-label="作品库">
    <div class="home-console-shell">
      <header class="home-command-bar launcher-bar">
        <label class="home-command-field">
          <AppIcon name="i-search"/><input v-model="search" aria-label="搜索作品" placeholder="搜索作品…"/>
        </label>
        <StageBrand :busy="pending"/>
      </header>
      <section v-if="recent.length" class="home-cockpit">
        <header class="home-section-head"><h2>最近观测</h2></header>
        <div class="home-timeline-strip">
          <button v-for="({item,record},index) in recent" :key="record.id" class="home-timeline-module"
            :class="{'is-active':index===0}" :aria-label="'继续 '+record.name" @click="emit('resume',item,record)">
            <span class="home-timeline-head">
              <span class="home-timeline-identity">
                <img v-if="item.cover" class="home-console-avatar home-timeline-avatar" :src="item.cover" alt=""/>
                <span class="home-timeline-application">{{item.title}}</span>
              </span>
              <AppIcon name="i-play"/>
            </span>
            <span class="home-timeline-title">{{record.name}}</span>
            <span class="home-timeline-footer">
              <span class="home-timeline-branch"><AppIcon name="i-branch"/><span>{{record.branch}}</span></span>
              <time class="home-timeline-time">{{record.lastPlayed ? date.format(record.lastPlayed) : ''}}</time>
            </span>
          </button>
        </div>
      </section>
      <section class="home-library">
        <div class="home-library-main">
          <header class="home-data-toolbar"><h2>作品库</h2><small>{{visible.length}} 部作品</small></header>
          <div v-if="visible.length" class="home-data-table-container">
            <div class="home-data-table">
              <div class="home-table-row home-table-header">
                <span class="home-table-cell">作品</span>
                <span class="home-table-cell status">状态</span>
                <span class="home-table-cell version">版本</span>
                <span class="home-table-cell">会话</span>
                <span class="home-table-cell"/>
              </div>
              <div v-for="item in visible" :key="item.key" class="home-table-row home-application-row">
                <button class="home-table-cell home-cell-name" :disabled="!!item.problem" @click="emit('select',item)">
                  <img v-if="item.cover" class="home-console-avatar" :src="item.cover" alt=""/>
                  <AppIcon v-else name="i-book-open"/><span class="home-application-name">{{item.title}}</span>
                </button>
                <span class="home-table-cell status"><AppIcon :name="item.problem ? 'i-alert' : 'i-check'"/>{{item.problem || '校验通过'}}</span>
                <button v-if="item.key===updateKey" class="home-table-cell version" :class="{available:target || item.problem}"
                  :title="item.title+' · 版本与更新'" @click="emit('update')">
                  <span>{{item.release || '修复作品'}}<template v-if="target && item.release"> → {{target}}</template></span>
                  <AppIcon v-if="!target" name="i-chevron"/>
                </button>
                <span v-else class="home-table-cell version">{{item.release}}</span>
                <button class="home-table-cell count" :disabled="!!item.problem" :aria-label="'查看 '+item.title+' 的会话'" @click="emit('select',item)">
                  {{item.count}}<AppIcon name="i-chevron"/>
                </button>
                <div v-if="!item.problem" class="home-table-cell is-right actions">
                  <button class="ui-button" aria-label="新建观测会话" @click="emit('create',item)"><AppIcon name="i-plus"/><span>新建观测会话</span></button>
                  <button v-if="item.recent.length" class="ui-button" :class="item.key===recent[0]?.item.key ? 'primary-resume' : 'stage-continue'"
                    aria-label="继续最近观测" @click="emit('resume',item,item.recent[0])">
                    <AppIcon name="i-play"/><span>继续</span>
                  </button>
                </div>
                <span v-else class="problem">{{item.problem}}</span>
              </div>
            </div>
          </div>
          <p v-else-if="!pending" class="empty">{{search ? '没有匹配的作品' : '作品库为空，启动时可用 --app 指定作品包目录。'}}</p>
        </div>
      </section>
    </div>
  </section>
</template>
<style scoped>
.home-workspace-view {--home-table-cols:minmax(180px,1.6fr) minmax(118px,1fr) 122px 80px 240px}
.home-table-cell.version.available {color:#87d8cd}
button.version {gap:4px}
button.version .ico {--ico:12px}
button.version:is(:hover,:focus-visible) {color:var(--fg)}
.home-command-bar {justify-content:space-between;gap:24px}
h2 {font-size:14px;font-weight:550;color:var(--rp-text-title)}
small,.status,.version,.count {font-size:12px;color:var(--rp-text-sub)}
.home-timeline-title {font-size:14px;color:var(--rp-text-title)}
.home-timeline-footer,.home-timeline-time,.home-timeline-application {font:400 11.5px/1.5 var(--sans);color:var(--rp-text-sub)}
.home-timeline-head>.ico {color:var(--rp-text-sub);width:14px}
.home-timeline-module:is(:hover,:focus-visible) .home-timeline-head>.ico {color:var(--stage-amber-hover)}
.home-data-table-container {padding:0}
.home-table-cell:first-child {padding-left:var(--rp-inset);text-align:left}
.home-application-row:hover {background:var(--ui-bg-row-hover)}
.home-application-row .home-table-cell {min-height:58px}
.home-application-row img {width:34px;height:34px}
.home-console-avatar {object-fit:cover;object-position:79% 30%}
.status,.count,.actions {gap:6px}
.actions .ui-button:not(:last-child) {background:transparent;color:var(--rp-text-main)}
.actions .ui-button:not(:last-child):is(:hover,:focus-visible) {background:var(--hover);color:var(--rp-text-title)}
.actions .ui-button:last-child {font-weight:500}
.actions .ui-button.primary-resume {background:var(--stage-amber);color:var(--rp-bg-main)}
.actions .ui-button.primary-resume:is(:hover,:focus-visible) {background:var(--stage-amber-hover)}
.status .ico,.count .ico {width:13px;height:13px}
.problem {display:none}
.empty {padding:24px;color:#aaa}
@media(max-width:810px) {
  .home-workspace-view {--home-table-cols:minmax(120px,1fr) 72px 75px 105px}
  .status,.actions span {display:none}
  .problem {display:block;align-self:center;color:var(--err)}
}
@media(max-width:590px) {
  .home-workspace-view {--home-table-cols:minmax(0,1fr) 68px 38px 72px}
  .version span {white-space:normal;line-height:1.4;text-align:left}
  .home-command-bar {gap:12px}
  .home-table-cell,.home-table-cell:first-child,.home-table-cell.is-right {padding:0 6px}
  .home-cell-name {gap:6px}
  .home-application-row img {width:26px;height:26px}
  .home-timeline-module {flex-basis:min(100%,280px)}
}
</style>
