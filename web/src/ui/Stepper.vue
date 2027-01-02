<script setup lang="ts">
import UiButton from './UiButton.vue'
import NumberInput from './NumberInput.vue'
import { Minus, Plus } from '@lucide/vue'
import { useSession } from '../session'

withDefaults(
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
</script>

<template>
  <div
    class="stepper flex items-center border border-[#3c484b] rounded-5px overflow-hidden bg-[#141a1c] w-max max-w-full"
  >
    <span v-if="inventory" class="md:hidden mx-8px muted">已拥有</span>
    <UiButton
      variant="raw"
      type="button"
      :disabled="busy || disabled || value <= min"
      :aria-label="'减少' + label"
      class="grid place-items-center h-34px md:h-32px text-[#b9c8c5] enabled:hover:text-amber enabled:hover:bg-hover"
      :class="inventory ? 'w-34px md:w-29px' : 'w-26px sm:w-34px md:w-29px'"
      @click="emit('change', value - 1)"
    >
      <Minus :size="14" />
    </UiButton>
    <NumberInput
      controlled
      compact
      :min="min"
      :max="max"
      :model-value="value"
      :aria-label="label + '数量'"
      :disabled="busy || disabled"
      :class="inventory ? ['w-88px', value > 9999 ? 'md:w-84px' : 'md:w-47px'] : 'w-42px sm:w-47px'"
      @change="emit('change', $event)"
    />
    <UiButton
      variant="raw"
      type="button"
      :disabled="busy || disabled || value >= max"
      :aria-label="'增加' + label"
      class="grid place-items-center h-34px md:h-32px text-[#b9c8c5] enabled:hover:text-amber enabled:hover:bg-hover"
      :class="inventory ? 'w-34px md:w-29px' : 'w-26px sm:w-34px md:w-29px'"
      @click="emit('change', value + 1)"
    >
      <Plus :size="14" />
    </UiButton>
  </div>
</template>
