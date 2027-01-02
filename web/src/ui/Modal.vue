<script setup lang="ts">
import { X } from '@lucide/vue'
import UiButton from './UiButton.vue'
import { useOverlay } from './useOverlay'
defineOptions({ inheritAttrs: false })
withDefaults(defineProps<{ title?: string; maxWidth?: string; bare?: boolean; zIndex?: number }>(), {
  maxWidth: '420px',
  zIndex: 100,
})
const emit = defineEmits<{ close: [] }>()
const mounted = useOverlay(() => emit('close'))
</script>
<template>
  <Teleport to="body" :disabled="!mounted">
    <div
      class="fixed inset-0 grid place-items-center bg-[#060809]/76"
      :style="{ zIndex }"
      @click.self="emit('close')"
    >
      <section
        ref="panel"
        role="dialog"
        aria-modal="true"
        tabindex="-1"
        :aria-label="title"
        v-bind="$attrs"
        :class="!bare && 'panel w-[calc(100%-32px)] max-h-90dvh overflow-auto animate-appear'"
        :style="bare ? undefined : { maxWidth }"
      >
        <header v-if="!bare" class="between mb-12px">
          <h2>{{ title }}</h2>
          <UiButton variant="icon" aria-label="关闭" @click="emit('close')"><X :size="18" /></UiButton>
        </header>
        <slot />
      </section>
    </div>
  </Teleport>
</template>
