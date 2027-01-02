<script setup lang="ts">
import { ref, useId } from 'vue'
import { ChevronRight } from '@lucide/vue'
import UiButton from './UiButton.vue'
const props = defineProps<{ title: string; defaultOpen?: boolean; badge?: string }>()
const open = ref(!!props.defaultOpen)
const id = useId()
</script>
<template>
  <div>
    <UiButton
      variant="raw"
      class="align-row text-left hover:text-amber"
      :aria-controls="id"
      :aria-expanded="open"
      @click="open = !open"
      ><ChevronRight :size="14" class="transition-transform" :class="{ 'rotate-90': open }" />{{ title
      }}<span v-if="badge" class="badge">{{ badge }}</span></UiButton
    >
    <div
      :id="id"
      :inert="!open"
      class="grid transition-[grid-template-rows]"
      :style="{ gridTemplateRows: open ? '1fr' : '0fr' }"
    >
      <div class="overflow-hidden"><slot /></div>
    </div>
  </div>
</template>
