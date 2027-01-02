<script setup lang="ts">
import { ref, useTemplateRef, useId, type HTMLAttributes } from 'vue'
import { Eye, EyeOff, X } from '@lucide/vue'
import UiButton from './UiButton.vue'
defineOptions({ inheritAttrs: false })
const model = defineModel<string>()
withDefaults(
  defineProps<{
    type?: 'text' | 'password' | 'search'
    placeholder?: string
    ariaLabel?: string
    autocomplete?: string
    inputmode?: string
    maxlength?: number
    disabled?: boolean
    readonly?: boolean
    clearable?: boolean
    error?: string
    variant?: 'frame' | 'field'
  }>(),
  { variant: 'frame', type: 'text' },
)
const visible = ref(false)
const input = useTemplateRef<HTMLInputElement>('input')
const errorId = useId()
function clear() {
  model.value = ''
  input.value?.focus()
}
</script>
<template>
  <div :class="$attrs.class" :style="$attrs.style as string">
    <div
      :class="variant === 'frame' ? 'input-frame' : 'field align-row'"
      class="focus-within:border-amber"
      :aria-disabled="disabled"
    >
      <slot name="prefix" />
      <input
        ref="input"
        v-bind="{ ...$attrs, class: undefined, style: undefined }"
        v-model="model"
        :type="visible && type === 'password' ? 'text' : type"
        :placeholder="placeholder"
        :aria-label="ariaLabel"
        :aria-invalid="!!error"
        :aria-describedby="error ? errorId : undefined"
        :autocomplete="autocomplete"
        :inputmode="inputmode as HTMLAttributes['inputmode']"
        :maxlength="maxlength"
        :disabled="disabled"
        :readonly="readonly"
        :class="
          variant === 'frame' ? 'plain-input' : 'flex-1 text-ink lt-md:text-16px lt-md:placeholder:text-13px'
        "
      />
      <UiButton
        v-if="clearable && model && !readonly"
        variant="icon"
        class="!size-28px -mr-8px"
        :disabled="disabled"
        :aria-label="type === 'search' ? '清空搜索' : '清空'"
        @click="clear"
        ><X :size="15"
      /></UiButton>
      <UiButton
        v-if="type === 'password'"
        variant="icon"
        class="!size-28px"
        :disabled="disabled"
        :aria-label="visible ? '隐藏密码' : '显示密码'"
        @click="visible = !visible"
        ><component :is="visible ? EyeOff : Eye" :size="16"
      /></UiButton>
      <slot name="suffix" />
    </div>
    <small v-if="error" :id="errorId" role="alert" class="text-negative">{{ error }}</small>
  </div>
</template>
