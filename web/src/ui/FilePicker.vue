<script setup lang="ts">
import { useTemplateRef } from 'vue'
import UiButton from './UiButton.vue'
const props = defineProps<{
  accept?: string
  disabled?: boolean
  maxBytes?: number
  variant?: 'default' | 'primary'
}>()
const emit = defineEmits<{ select: [file: File]; error: [message: string] }>()
const field = useTemplateRef<HTMLInputElement>('field')
function pick() {
  const input = field.value
  if (!input) return
  const file = input.files?.[0]
  input.value = ''
  if (!file || props.disabled) return
  if (props.maxBytes !== undefined && file.size > props.maxBytes)
    return emit('error', '文件不能超过 ' + props.maxBytes / 1048576 + ' MB')
  emit('select', file)
}
</script>
<template>
  <UiButton :variant="variant" :disabled="disabled" @click="field?.click()"><slot>选择文件</slot></UiButton>
  <input ref="field" type="file" hidden :accept="accept" :disabled="disabled" @change="pick" />
</template>
