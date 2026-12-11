<script setup lang="ts">
import Icon from '../../src/AppIcon.vue'
import Menu from '../../src/shared/ui/PopoverMenu.vue'
import {ref} from 'vue'
import type {Job,Review,Sample,Scene} from './model'
import {sceneName} from './model'
defineProps<{header?:boolean;scene:Scene;job:Job|null;pending:boolean;review?:Review}>()
const emit=defineEmits<{start:[kind:Job];finish:[];begin:[];example:[kind:Sample]}>()
const menu=ref<InstanceType<typeof Menu>>()
defineExpose({escape:()=>menu.value?.escape()??false})
const samples:[Job,string][]=[['gm','开始 GM 查询'],['writer','开始 Writer 生成'],['settlement','确认末页，等待场结算']]
</script>
<template>
 <Menu ref="menu" :id="header?'demo-head-state':'demo-state'" label="看稿状态" side="up" compact>
  <template #trigger="{open,toggle}"><button class="sample-picker" aria-label="看稿状态" aria-haspopup="menu" :aria-expanded="open" @click="toggle">示例<Icon name="i-chevron"/></button></template>
  <template #default="{close}"><div class="menu-label">内存样例 · {{ sceneName[scene] }}取景</div>
   <button v-if="scene==='title'" class="menu-item" role="menuitem" @click="close(true);emit('begin')">开始观测</button>
   <button v-if="review?.kind==='scene'" role="menuitem" class="menu-item" :disabled="!!job" @click="close(true);emit('start','season-read')">确认结束本季</button>
   <button v-for="[kind,title] in (scene==='dining'&&!review?samples:[])" :key="kind" role="menuitem" class="menu-item" :disabled="!!job || (pending && kind!=='settlement')" @click="close(true);emit('start',kind)">{{ kind==='settlement'&&pending?'恢复待结算手记':title }}</button>
   <button v-if="job" role="menuitem" class="menu-item" @click="close(true);emit('finish')">让当前执行立即完成</button>
   <button role="menuitem" class="menu-item" :disabled="!!job" @click="close(true);emit('example','replay')">回放餐厨收尾</button>
   <button role="menuitem" class="menu-item" :disabled="!!job" @click="close(true);emit('example','formats')">对照玩家来源与回复格式</button>
   <button role="menuitem" class="menu-item" :disabled="!!job" @click="close(true);emit('example','failure')">查看写手超时样例</button>
  </template>
 </Menu>
</template>
<style scoped>
.sample-picker { display:inline-flex; align-items:center; gap:3px; padding:4px 3px; color:var(--ui-text-soft); font-size:var(--meta-size); white-space:nowrap; }
.sample-picker .ico { width:10px; height:10px; transform:rotate(-90deg); }
</style>
