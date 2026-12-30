<script setup lang="ts">
import { Inbox, LoaderCircle } from '@lucide/vue'
withDefaults(defineProps<{ text?: string; loading?: boolean }>(), { text: '没有符合条件的结果' })
</script>

<template>
  <div
    role="status"
    class="grid justify-items-center py-80px px-18px gap-14px text-muted text-14px text-center [overflow-wrap:anywhere]"
  >
    <LoaderCircle v-if="loading" :size="26" class="text-faint animate-spin" />
    <Inbox v-else :size="26" class="text-faint" />
    <span>{{ text }}</span>
    <slot />
  </div>
</template>
