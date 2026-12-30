<script setup lang="ts">
defineProps<{ title: string; detail?: string }>()
</script>

<template>
  <header class="between gap-10px md:gap-16px lt-xs:flex-wrap mb-17px md:mb-20px xl:mb-24px">
    <div class="grid gap-2px sm:flex sm:items-baseline sm:gap-9px md:gap-15px">
      <h1 class="text-21px md:text-25px tracking-[.015em]">{{ title }}</h1>
      <span v-if="detail" class="muted">{{ detail }}</span>
    </div>
    <slot />
  </header>
</template>
