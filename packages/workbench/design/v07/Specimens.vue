<script setup lang="ts">
import {onBeforeUnmount,ref} from 'vue'
import Mark from '../../src/AskMark.vue'
import Icon from '../../src/AppIcon.vue'
const selected=ref('杯底的倒影'), run=ref(false), name=ref('窗边的浅杯')
let timer:number|undefined
function change(){window.clearTimeout(timer);run.value=!run.value;if(run.value)timer=window.setTimeout(()=>{run.value=false},12000)}
onBeforeUnmount(()=>window.clearTimeout(timer))
</script>
<template><main class="specimens"><a href="/">← 启动器设计稿</a><h1>共用控件样张</h1>
 <div class="spec-grid"><section class="surface"><header class="section-head"><h2>对象行与尾勾</h2></header><div class="spec-body">
 <button v-for="row in ['主分支','杯底的倒影','留在观察窗']" class="sample-row object" :aria-pressed="selected===row" @click="selected=row"><span>{{ row }}</span><Icon v-if="selected===row" name="i-check"/></button></div></section>
 <section class="surface"><header class="section-head"><h2>名称输入与键盘焦点</h2></header><div class="spec-body"><label for="sample-name">观测会话</label><input id="sample-name" v-model="name"><small>Tab 定位 · 中性细线</small></div></section>
 <section class="surface"><header class="section-head"><h2>执行指示</h2></header><div class="spec-body"><div class="mark-sample active-mark"><Mark :thinking="run"/>{{ run?'Writer 正在生成':'等待玩家输入' }}</div><button class="action" @click="change">{{ run?'停止样例执行':'运行 12 秒样例' }}</button></div></section>
 <section class="surface"><header class="section-head"><h2>故障定格</h2></header><div class="spec-body"><div class="error-note"><Icon name="i-alert"/><div><strong>餐厨回应未完成</strong><p>写手等待超时，查星记录已保留。</p></div></div></div></section></div></main></template>
