<script setup lang="ts">
import UiButton from './UiButton.vue'
import { computed } from 'vue'
import { ChevronLeft, ChevronRight } from '@lucide/vue'
import { number } from '../format'

const props = defineProps<{ total: number; size: number }>()
const page = defineModel<number>({ required: true })
const count = computed(() => Math.ceil(props.total / props.size))
function to(value: number) {
  page.value = value
  document.querySelector('.page')?.scrollTo({ top: 0 })
}
</script>

<template>
  <nav
    v-if="count > 1"
    aria-label="分页"
    class="align-row digits justify-end gap-10px sm:gap-16px text-13px mt-18px text-muted"
  >
    <span class="mr-auto">共 {{ number(total) }} 条</span>
    <UiButton
      variant="icon"
      class="border-line"
      :disabled="page === 0"
      aria-label="上一页"
      @click="to(page - 1)"
    >
      <ChevronLeft :size="17" />
    </UiButton>
    <span>{{ page + 1 }} / {{ count }}</span>
    <UiButton
      variant="icon"
      class="border-line"
      :disabled="page + 1 >= count"
      aria-label="下一页"
      @click="to(page + 1)"
    >
      <ChevronRight :size="17" />
    </UiButton>
  </nav>
</template>
