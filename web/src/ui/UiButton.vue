<script setup lang="ts">
import Tooltip from './Tooltip.vue'
import { LoaderCircle } from '@lucide/vue'
defineOptions({ inheritAttrs: false })
withDefaults(
  defineProps<{
    variant?: 'default' | 'primary' | 'danger' | 'ghost' | 'icon' | 'link' | 'raw'
    type?: 'button' | 'submit' | 'reset'
    disabled?: boolean
    loading?: boolean
    active?: boolean
    tooltip?: string
  }>(),
  { variant: 'default', type: 'button', active: undefined },
)
const styles = {
  default: 'btn',
  primary: 'btn-primary',
  danger: 'btn-danger',
  ghost: 'control border-transparent text-muted hover:bg-hover',
  icon: 'icon-btn',
  link: 'link',
  raw: '',
}
</script>
<template>
  <Tooltip :text="tooltip">
    <button
      :type="type"
      :class="[styles[variant], active && 'segment-on']"
      :disabled="disabled || loading"
      :aria-busy="loading || undefined"
      :aria-description="tooltip"
      v-bind="$attrs"
      :aria-pressed="active ?? ($attrs['aria-pressed'] as boolean | undefined)"
    >
      <LoaderCircle v-if="loading" class="animate-spin" :size="15" /><slot />
    </button>
  </Tooltip>
</template>
