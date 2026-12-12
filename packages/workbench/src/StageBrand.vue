<script setup lang="ts">
import AppIcon from './AppIcon.vue'
defineProps<{ busy: boolean; compact?: boolean }>()
</script>

<template>
  <div class="brand" :class="{ compact }" role="img" aria-label="Koma Stage" :aria-busy="busy">
    <AppIcon name="mk-stage"/>
    <span class="brand-word"><strong>Koma</strong><span>Stage</span></span>
  </div>
</template>

<style scoped>
.brand {
  display: flex;
  align-items: center;
  flex: none;
  gap: 7px;
  color: #e2e2e2;
}
.brand svg { width: 26px; height: 26px; }
.brand-word {
  display: flex;
  align-items: baseline;
  gap: 5px;
  font: 600 10px/1 'Fredoka Variable', var(--sans);
}
.brand-word strong { font-size: 22px; font-weight: 650; color: var(--fg); }
.brand-word span { color: var(--stage-amber); letter-spacing: .14em; text-transform: uppercase; }
.compact svg { width: 23px; height: 23px; }
.compact .brand-word { font-size: 9px; }
.compact strong { font-size: 19px; }
@media (max-width: 590px) {
  .brand:not(.compact) .brand-word { display: none; }
}
@media (prefers-reduced-motion: no-preference) {
  .brand[aria-busy=true] svg { animation: stage-breathe 1.6s ease-in-out infinite; }
}
</style>
