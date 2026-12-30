<script setup lang="ts">
import { Search, X } from '@lucide/vue'

const text = defineModel<string>({ required: true })
defineProps<{ placeholder: string }>()
</script>

<template>
  <div class="input-frame">
    <Search :size="17" />
    <input
      v-model="text"
      type="search"
      class="plain-input"
      :aria-label="placeholder"
      :placeholder="placeholder"
    />
    <button
      v-if="text"
      type="button"
      aria-label="清空搜索"
      class="icon-btn size-28px -mr-8px"
      @click="text = ''"
    >
      <X :size="15" />
    </button>
  </div>
</template>
