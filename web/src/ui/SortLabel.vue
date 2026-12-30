<script setup lang="ts">
import { ArrowDown, ArrowUp, ArrowUpDown } from '@lucide/vue'
defineProps<{ active: boolean; desc: boolean }>()
</script>

<template>
  <button
    class="link justify-end"
    :class="{ 'text-amber': active }"
    :aria-pressed="active"
    :title="active && desc ? '切换为升序' : '切换为降序'"
  >
    <slot />
    <component :is="active ? (desc ? ArrowDown : ArrowUp) : ArrowUpDown" :size="13" />
  </button>
</template>
