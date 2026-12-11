<script setup lang="ts">
defineProps<{ name: string }>();
</script>
<template>
  <svg :class="name.startsWith('mk-') ? undefined : 'ico'" aria-hidden="true" focusable="false">
    <use :href="`/stage-icons.svg#${name}`" />
  </svg>
</template>
