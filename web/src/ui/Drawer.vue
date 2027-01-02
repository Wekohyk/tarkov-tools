<script setup lang="ts">
import UiButton from './UiButton.vue'
import { X } from '@lucide/vue'
import { useOverlay } from './useOverlay'

defineOptions({ inheritAttrs: false })
defineProps<{ title: string; wide?: boolean }>()
const emit = defineEmits<{ close: [] }>()
const mounted = useOverlay(() => emit('close'))
</script>

<template>
  <Teleport to="body" :disabled="!mounted"
    ><div class="fixed inset-0 z-60 bg-[#060809]/76" @click.self="emit('close')">
      <section
        role="dialog"
        aria-modal="true"
        tabindex="-1"
        ref="panel"
        v-bind="$attrs"
        :aria-label="title"
        class="drawer fixed inset-x-0 bottom-0 top-auto mt-auto p-0 w-full max-w-full max-h-90dvh rounded-t-13px border border-line border-b-0 bg-panel text-ink shadow-[-14px_0_48px_#0005] overflow-y-auto animate-appear overscroll-contain md:inset-y-0 md:left-auto md:m-0 md:h-full md:max-h-full md:rounded-none md:border-0 md:animate-slide"
        :class="wide ? 'md:w-488px' : 'md:w-400px'"
      >
        <div
          class="min-h-full px-20px md:px-24px pb-[calc(22px+env(safe-area-inset-bottom))] md:pb-30px [overflow-wrap:anywhere]"
        >
          <header class="between sticky top-0 z-3 bg-panel py-10px md:py-15px border-b border-line mb-8px">
            <h2 class="text-16px">{{ title }}</h2>
            <UiButton variant="icon" class="-mr-8px" aria-label="关闭" @click="emit('close')"
              ><X :size="19"
            /></UiButton>
          </header>
          <slot />
        </div>
      </section></div
  ></Teleport>
</template>
