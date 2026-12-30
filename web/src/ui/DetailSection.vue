<script setup lang="ts">
defineProps<{ title: string }>()
</script>

<template>
  <section class="section-block last:pb-0">
    <h3 class="mb-13px">{{ title }}</h3>
    <slot />
  </section>
</template>
