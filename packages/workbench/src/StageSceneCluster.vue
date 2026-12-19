<script setup lang="ts">
import {computed} from 'vue'
import type {SceneZone} from './zones'
import StageZoneCard from './StageZoneCard.vue'
import StageToolGroup from './StageToolGroup.vue'
import StageRecoveryActions from './StageRecoveryActions.vue'

const props=defineProps<{zone:SceneZone; active:boolean; speakers:Record<string,string>;busy:boolean;canConfigure:boolean}>()
const emit=defineEmits<{enter:[id?:string];debug:[id:string,call?:string];interact:[];retry:[id:string,mode:'retry'|'resume'];models:[]}>()
const settlement=computed(()=>props.zone.settlement)
const report=computed(()=>settlement.value?.floor?.presentation)
const failed=computed(()=>settlement.value?.status==='failed' || settlement.value?.status==='cancelled')
</script>
<template>
  <div class="scene-cluster">
    <StageZoneCard :zone="zone" :active="active" :speakers="speakers" @enter="id=>emit('enter',id)">
      <template #status>
        <div v-if="zone.closing && !report?.recap" class="edge-status" role="status">
          <StageRecoveryActions v-if="failed && settlement" :turn="settlement" :busy="busy" :can-configure="canConfigure"
            @retry="(id,mode)=>emit('retry',id,mode)" @models="emit('models')" @debug="id=>emit('debug',id)"/>
          <span v-else :class="{'stage-working':settlement?.status==='running'}">
            {{ settlement?.status==='done' ? '等待离场确认' : '正在核对本场结算' }}
          </span>
        </div>
      </template>
      <template #audit>
        <StageToolGroup v-if="report?.recap && settlement" :turn="settlement" :in-zone="false" headline="已核对本场结算"
          @interact="emit('interact')" @debug="call=>emit('debug',settlement!.id,call)"/>
      </template>
    </StageZoneCard>
  </div>
</template>
<style scoped>
.edge-status{padding:5px 13px;border-top:1px solid #303030;color:#999;font:400 12px/18px var(--sans)}
</style>
