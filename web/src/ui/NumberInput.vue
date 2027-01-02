<script setup lang="ts">
import { ref, watch } from 'vue'
import { Minus, Plus } from '@lucide/vue'
import UiButton from './UiButton.vue'
const model = defineModel<number>()
const props = withDefaults(
  defineProps<{
    min?: number
    max?: number
    step?: number
    controls?: boolean
    ariaLabel?: string
    disabled?: boolean
    compact?: boolean
    controlled?: boolean
    keepInvalid?: boolean
  }>(),
  { min: -Infinity, max: Infinity, step: 1 },
)
const emit = defineEmits<{ change: [value: number]; invalid: []; valid: [] }>()
const draft = ref<string>()
watch(model, () => (draft.value = undefined))
function commit(direction = 0) {
  if (props.disabled || (!direction && draft.value === undefined)) return
  const raw = draft.value?.trim()
  const value = raw === undefined ? (model.value ?? 0) : Number(raw)
  if (
    raw === '' ||
    !Number.isFinite(value) ||
    (raw !== undefined && !/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(raw))
  ) {
    if (!direction) {
      emit('invalid')
      if (!props.keepInvalid) draft.value = undefined
      return
    }
  }
  emit('valid')
  const base = raw !== '' && Number.isFinite(value) ? value : (model.value ?? 0)
  const step = props.step > 0 ? props.step : 1
  const origin = Number.isFinite(props.min) ? props.min : 0
  const rounded = origin + (Math.round((base - origin) / step) + direction) * step
  const next = Math.max(props.min, Math.min(props.max, Number(rounded.toFixed(10))))
  draft.value = undefined
  if (next !== model.value) {
    if (!props.controlled) model.value = next
    emit('change', next)
  }
}
function revert() {
  draft.value = undefined
  emit('valid')
}
function edit(event: Event) {
  draft.value = (event.target as HTMLInputElement).value
}
</script>
<template>
  <div class="flex items-center focus-within:border-amber" :class="!compact && 'field !px-5px !py-0'">
    <UiButton
      v-if="controls"
      variant="icon"
      :aria-label="'减少' + (ariaLabel ?? '数量')"
      :disabled="disabled || (model ?? 0) <= min"
      @mousedown.prevent
      @click="commit(-1)"
      ><Minus :size="14"
    /></UiButton>
    <input
      type="text"
      role="spinbutton"
      :inputmode="step % 1 ? 'decimal' : 'numeric'"
      :aria-label="ariaLabel"
      :aria-valuemin="Number.isFinite(min) ? min : undefined"
      :aria-valuemax="Number.isFinite(max) ? max : undefined"
      :aria-valuenow="model"
      :disabled="disabled"
      class="digits w-full text-center text-16px md:text-13px"
      :class="compact ? 'min-h-30px' : 'min-h-37px'"
      :value="draft ?? model"
      @input="edit"
      @focus="($event.target as HTMLInputElement).select()"
      @blur="commit()"
      @keydown.enter="commit()"
      @keydown.esc.stop.prevent="revert"
      @keydown.up.prevent="commit(1)"
      @keydown.down.prevent="commit(-1)"
    />
    <UiButton
      v-if="controls"
      variant="icon"
      :aria-label="'增加' + (ariaLabel ?? '数量')"
      :disabled="disabled || (model ?? 0) >= max"
      @mousedown.prevent
      @click="commit(1)"
      ><Plus :size="14"
    /></UiButton>
  </div>
</template>
