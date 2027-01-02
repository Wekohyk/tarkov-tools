<script setup lang="ts">
defineOptions({ inheritAttrs: false })
const model = defineModel<string>()
defineProps<{
  placeholder?: string
  ariaLabel?: string
  rows?: number
  maxlength?: number
  disabled?: boolean
  showCount?: boolean
}>()
</script>
<template>
  <div>
    <textarea
      v-bind="$attrs"
      v-model="model"
      :placeholder="placeholder"
      :aria-label="ariaLabel"
      :rows="rows"
      :maxlength="maxlength"
      :disabled="disabled"
      class="field focus:border-amber lt-md:text-16px lt-md:placeholder:text-13px"
    />
    <small v-if="showCount" class="block text-right"
      >{{ model?.length ?? 0 }}<template v-if="maxlength"> / {{ maxlength }}</template></small
    >
  </div>
</template>
