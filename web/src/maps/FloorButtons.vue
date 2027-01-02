<script setup lang="ts">
import UiButton from '../ui/UiButton.vue'
import { computed, onMounted, onScopeDispose, useTemplateRef, watch } from 'vue'
import { Scan } from '@lucide/vue'
import type { BaseMap, FocusBounds, Style } from '../types'
import { isStandalone, viewOptions } from './atlas'

const props = defineProps<{ base: BaseMap; styleId?: Style; floor: string; toolbar?: boolean }>()
const emit = defineEmits<{ choose: [id: string]; focusFloor: [bounds: FocusBounds] }>()
const standalone = computed(() => isStandalone(props.base, props.styleId))
const floors = computed(() => viewOptions(props.base, props.styleId))
const bounds = computed(() =>
  standalone.value ? undefined : props.base.layers.find((layer) => layer.id === props.floor)?.focusBounds,
)
const buttonSize = computed(() => {
  if (props.toolbar) return 'px-8px'
  if (floors.value.some(({ name }) => name.length > 4)) {
    return 'basis-40% sm:lt-md:basis-1/5 px-4px md:text-12px text-balance'
  }
  return floors.value.length > 4 ? 'basis-30% px-3px' : 'px-4px'
})
const group = useTemplateRef<HTMLDivElement>('group')

// The toolbar may be hidden when a saved floor or a task link is restored.
function revealFloor() {
  const el = group.value
  if (!el || el.scrollWidth <= el.clientWidth) return
  el.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
if (props.toolbar) {
  watch([floors, () => props.floor], revealFloor, { flush: 'post' })
  onMounted(() => {
    const observer = new ResizeObserver(revealFloor)
    observer.observe(group.value!)
    onScopeDispose(() => observer.disconnect())
  })
}
</script>

<template>
  <div class="flex min-w-0 gap-6px" :class="{ 'flex-col': !toolbar }">
    <div
      ref="group"
      role="group"
      :aria-label="standalone ? '选择视图' : '选择楼层'"
      class="flex min-w-0 gap-6px"
      :class="toolbar ? 'overflow-x-auto flex-1' : 'flex-wrap'"
    >
      <UiButton
        v-for="{ id, name } in floors"
        :key="id"
        type="button"
        class="grow shrink-0 max-w-full min-h-34px py-5px focus-visible:underline"
        :class="[
          buttonSize,
          !toolbar && 'whitespace-normal [overflow-wrap:anywhere]',
          floor === id && '!text-amber !bg-selected !border-[#564832] font-650',
        ]"
        :aria-pressed="floor === id"
        @click="floor !== id && emit('choose', id)"
      >
        {{ name }}
      </UiButton>
    </div>
    <UiButton
      v-if="bounds"
      type="button"
      class="flex-none text-amber min-h-34px px-9px py-5px focus-visible:underline"
      @click="emit('focusFloor', bounds)"
    >
      <Scan :size="15" />
      聚焦楼层
    </UiButton>
  </div>
</template>
