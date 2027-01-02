<script setup lang="ts">
import UiButton from './UiButton.vue'
import { X } from '@lucide/vue'
defineProps<{ toast: string }>()
const emit = defineEmits<{ close: [] }>()
</script>
<template>
  <div
    v-if="toast"
    role="status"
    class="align-row fixed z-120 bottom-[calc(80px+env(safe-area-inset-bottom))] lg:bottom-28px left-1/2 -translate-x-1/2 max-w-90vw w-max [overflow-wrap:anywhere] bg-raised border border-[#546162] rounded-6px shadow-[0_6px_30px_#0006] py-12px px-18px gap-15px lt-md:text-13px"
  >
    {{ toast }}
    <UiButton variant="raw" aria-label="关闭提示" class="text-muted" @click="emit('close')"
      ><X :size="15"
    /></UiButton>
  </div>
</template>
