<script setup lang="ts">
import UiButton from './UiButton.vue'
import { ArrowDown, ArrowUp, ArrowUpDown } from '@lucide/vue'
defineProps<{ active: boolean; desc: boolean }>()
</script>

<template>
  <UiButton
    variant="link"
    class="justify-end"
    :class="{ 'text-amber': active }"
    :aria-pressed="active"
    :tooltip="active && desc ? '切换为升序' : '切换为降序'"
  >
    <slot />
    <component :is="active ? (desc ? ArrowDown : ArrowUp) : ArrowUpDown" :size="13" />
  </UiButton>
</template>
