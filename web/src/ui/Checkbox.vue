<script setup lang="ts">
import { computed } from 'vue'
import { Check } from '@lucide/vue'
const model = defineModel<boolean | undefined>({ default: undefined })
const props = defineProps<{
  checked?: boolean
  controlled?: boolean
  disabled?: boolean
  label?: string
  ariaLabel?: string
}>()
const emit = defineEmits<{ toggle: [value: boolean] }>()
const selected = computed(() => (props.controlled ? props.checked : (model.value ?? props.checked)))
function toggle() {
  if (props.disabled) return
  const next = !selected.value
  if (!props.controlled) model.value = next
  emit('toggle', next)
}
</script>
<template>
  <span
    role="checkbox"
    :aria-label="ariaLabel || label"
    :aria-checked="!!selected"
    :aria-disabled="disabled"
    :tabindex="disabled ? -1 : 0"
    class="align-row cursor-pointer focus-visible:text-amber"
    :class="{ 'opacity-42 cursor-not-allowed': disabled }"
    @click="toggle"
    @keydown.space.prevent="toggle"
    @keydown.enter.prevent="toggle"
  >
    <span
      class="size-16px flex-none grid place-items-center rounded-3px border"
      :class="selected ? 'bg-amber border-amber text-[#1b160e]' : 'bg-well border-line'"
      ><Check v-if="selected" :size="14" class="!stroke-3"
    /></span>
    <slot>{{ label }}</slot>
  </span>
</template>
