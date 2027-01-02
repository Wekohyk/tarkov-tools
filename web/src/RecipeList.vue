<script setup lang="ts">
import Tooltip from './ui/Tooltip.vue'
import type { RecipeItem } from './types'
defineProps<{ items: RecipeItem[] }>()
</script>

<template>
  <ul class="list-none">
    <li
      v-for="(item, i) in items"
      :key="i"
      class="flex items-baseline gap-5px sm:gap-9px justify-between mb-6px text-12px sm:text-13px [overflow-wrap:anywhere]"
    >
      <Tooltip :text="item.englishName"
        ><span>{{ item.name }}</span></Tooltip
      >
      <b class="digits whitespace-nowrap flex-none text-11px sm:text-12px text-amber">× {{ item.count }}</b>
    </li>
  </ul>
</template>
