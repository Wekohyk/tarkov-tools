<script setup lang="ts">
import { ref } from 'vue'
import { Minus, Plus } from '@lucide/vue'
import { useSession } from '../session'

const props = withDefaults(
  defineProps<{
    value: number
    min?: number
    max?: number
    label: string
    inventory?: boolean
    disabled?: boolean
  }>(),
  { min: 0, max: 2147483647 },
)
const emit = defineEmits<{ change: [value: number] }>()
const { busy } = useSession()
const draft = ref<string>()
function edit(event: Event) {
  const input = event.target as HTMLInputElement
  if (/^\d{0,10}$/.test(input.value)) draft.value = input.value
  else input.value = draft.value ?? String(props.value)
}
function save() {
  if (draft.value && !busy.value && !props.disabled) {
    const next = Math.min(props.max, Math.max(props.min, Number(draft.value)))
    if (next !== props.value) emit('change', next)
  }
  draft.value = undefined
}
</script>

<template>
  <div
    class="stepper flex items-center border border-[#3c484b] rounded-5px overflow-hidden bg-[#141a1c] w-max max-w-full"
  >
    <span v-if="inventory" class="md:hidden mx-8px muted">已拥有</span>
    <button
      type="button"
      :disabled="busy || disabled || value <= min"
      :aria-label="'减少' + label"
      class="grid place-items-center h-34px md:h-32px text-[#b9c8c5] enabled:hover:text-amber enabled:hover:bg-hover"
      :class="inventory ? 'w-34px md:w-29px' : 'w-26px sm:w-34px md:w-29px'"
      @click="emit('change', value - 1)"
    >
      <Minus :size="14" />
    </button>
    <input
      inputmode="numeric"
      :aria-label="label + '数量'"
      :value="draft ?? value"
      :readonly="busy || disabled"
      class="digits min-h-30px text-center text-16px md:text-13px"
      :class="inventory ? ['w-88px', value > 9999 ? 'md:w-84px' : 'md:w-47px'] : 'w-42px sm:w-47px'"
      @focus="($event.target as HTMLInputElement).select()"
      @input="edit"
      @blur="save"
      @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
      @keydown.esc.stop.prevent="draft = undefined"
    />
    <button
      type="button"
      :disabled="busy || disabled || value >= max"
      :aria-label="'增加' + label"
      class="grid place-items-center h-34px md:h-32px text-[#b9c8c5] enabled:hover:text-amber enabled:hover:bg-hover"
      :class="inventory ? 'w-34px md:w-29px' : 'w-26px sm:w-34px md:w-29px'"
      @click="emit('change', value + 1)"
    >
      <Plus :size="14" />
    </button>
  </div>
</template>
