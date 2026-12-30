<script setup lang="ts">
import { ChevronDown } from '@lucide/vue'

const value = defineModel<string>({ required: true })
defineProps<{ label: string; titleStyle?: boolean; disabled?: boolean }>()
</script>

<template>
  <label class="relative flex items-center min-w-0">
    <select
      v-model="value"
      :aria-label="label"
      :disabled="disabled"
      class="appearance-none text-ellipsis w-full"
      :class="
        titleStyle
          ? 'bg-panel pr-31px text-25px compact:text-22px font-650 tracking-[.02em]'
          : 'field pr-32px lt-md:pl-9px'
      "
    >
      <slot />
    </select>
    <ChevronDown
      :size="titleStyle ? 20 : 15"
      class="absolute pointer-events-none"
      :class="titleStyle ? 'right-0 text-amber' : 'right-11px text-muted'"
    />
  </label>
</template>
