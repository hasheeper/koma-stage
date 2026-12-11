<script setup lang="ts">
import {onMounted,onBeforeUnmount,ref,watchEffect} from 'vue'
import {mountRp,type InitialPane} from './reference/rp-screen'
import type {StageCatalog} from './reference/rp-data'
const p=defineProps<{catalog:StageCatalog;initial:InitialPane;restore:boolean;returnToRoom?:()=>void}>()
const el=ref<HTMLElement>()
let cleanup:(()=>void)|undefined
onMounted(()=>{const rp=mountRp(el.value!,p.initial,p.restore,p.returnToRoom);const stop=watchEffect(()=>{
 // React owns the reference components. Vue only publishes the current in-memory projection.
 const s=p.catalog
 for(const session of s.sessions){void session.title;void session.lastBranch;void session.branches.length}
 void s.branch.points.length;rp.update(s)
});cleanup=()=>{stop();rp.dispose()}})
onBeforeUnmount(()=>cleanup?.())
</script><template><div ref="el" style="height:100dvh"></div></template>
