<script setup lang="ts">
import {computed,ref} from 'vue'
import type {AssemblyEntry,LoreBook} from '@koma/protocol'
import AppIcon from './AppIcon.vue'
import StageLoreNodes from './StageLoreNodes.vue'
import {loreRoles,loreTree} from './lore-tree'
import type {LoreMatch} from './inspection'

const props=defineProps<{books:LoreBook[]; entries:AssemblyEntry[]; revision?:string; match?:LoreMatch}>()
const all=ref(false)
const overrides=ref(new Map<string,boolean>())
const groups=computed(()=>props.books.map(book=>({book,tree:loreTree(book.entries,all.value)})))
const active=computed(()=>groups.value.reduce((n,g)=>n+g.tree.active,0))
const total=computed(()=>props.books.reduce((n,b)=>n+b.entries.length,0))
const roles=computed(()=>loreRoles(props.entries))
function filter(value:boolean) {
  if(all.value===value) return
  overrides.value.clear()
  all.value=value
}
function open(id:string,count:number) {return overrides.value.get(id) ?? (all.value || count>0)}
</script>
<template>
  <section class="lore-library" aria-label="当轮世界书">
    <div class="lore-filter stage-segments" role="group" aria-label="词条筛选">
      <button :aria-pressed="!all" @click="filter(false)">本轮激活 <span>{{ active }}</span></button>
      <button :aria-pressed="all" @click="filter(true)">全部词条 <span>{{ total }}</span></button>
    </div>
    <section v-for="{book,tree} in groups" :key="book.bookId" class="lore-book" :data-book="book.bookId">
      <button class="book-head" :aria-label="book.name+' · '+(book.enabled===false?'已停用':'已启用')+' · '+tree.active+'/'+book.entries.length" :aria-expanded="open(book.bookId,tree.active)" :disabled="!all && !tree.active"
        @click="overrides.set(book.bookId,!open(book.bookId,tree.active))">
        <AppIcon name="i-book-open"/><strong>{{ book.name }}</strong>
        <span class="scope">{{ book.scope==='primary'?'主世界书':'辅助世界书' }}</span>
        <span v-if="book.enabled===false" class="scope">停用</span>
        <small>{{ tree.active }}/{{ book.entries.length }}</small>
        <AppIcon name="i-chevron" class="fold" :class="{on:open(book.bookId,tree.active)}"/>
      </button>
      <StageLoreNodes v-if="open(book.bookId,tree.active)" :key="String(all)" :folder="tree" :all="all" :book-id="book.bookId" :roles="roles" :revision="revision"
        :match="match?.bookId===book.bookId ? match : undefined"/>
    </section>
  </section>
</template>
<style scoped>
.lore-filter {display:inline-flex;align-items:center;gap:2px;margin:2px 0 12px;padding:3px;border-radius:7px}
.lore-filter button {display:flex;align-items:baseline;gap:6px;padding:4px 9px;border-radius:5px;font:400 12px/18px var(--sans)}
.lore-filter span {color:var(--fg-3);font-variant-numeric:tabular-nums}
.lore-book + .lore-book {margin-top:10px}
.book-head {width:100%;display:flex;align-items:center;gap:7px;text-align:left;min-height:33px;padding:5px 7px;border-radius:6px;background:var(--raised)}
.book-head:hover:enabled {background:var(--hover)}.book-head:disabled{opacity:1}
.book-head .ico {--ico:15px;flex:none;color:#ababab}.book-head strong {min-width:0;font:500 13px/18px var(--sans);color:#dedede;overflow-wrap:anywhere}
.scope {flex:none;padding:0 4px;border:1px solid #3a3a3a;border-radius:4px;color:#a7a7a7;font:400 10.5px/15px var(--sans)}
.book-head small {flex:none;margin-left:auto;color:#909090;font:400 12px/16px var(--mono);font-variant-numeric:tabular-nums}
.book-head .fold {--ico:12px}.fold.on {transform:rotate(90deg)}
@media(max-width:400px) {.book-head{gap:5px;padding-inline:5px}}
</style>
