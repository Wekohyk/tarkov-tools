<script setup lang="ts" generic="T extends string">
import UiButton from './UiButton.vue'
const props = defineProps<{
  options: Record<T, string>
  label: string
  compact?: boolean
  disabled?: boolean
}>()
const selected = defineModel<T>({ required: true })
</script>

<template>
  <div role="group" :aria-label="label" class="segments">
    <UiButton
      variant="raw"
      v-for="key in Object.keys(props.options) as T[]"
      :key="key"
      type="button"
      class="segment"
      :disabled="disabled"
      :aria-pressed="selected === key"
      :class="[
        selected === key && 'segment-on',
        compact
          ? 'font-600 font-mono last:font-sans text-11px sm:text-12px px-6px xs:px-8px sm:px-9px wide:px-11px min-h-26px sm:min-h-27px'
          : 'lt-sm:px-10px lt-sm:text-12px',
      ]"
      @click="selected = key"
    >
      {{ options[key] }}
    </UiButton>
  </div>
</template>
