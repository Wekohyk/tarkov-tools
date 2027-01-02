<script setup lang="ts">
import { Search } from '@lucide/vue'
import TextInput from './TextInput.vue'
const text = defineModel<string>({ required: true })
defineProps<{ placeholder: string }>()
</script>
<template>
  <TextInput v-model="text" type="search" clearable :aria-label="placeholder" :placeholder="placeholder"
    ><template #prefix><Search :size="17" /></template
  ></TextInput>
</template>
