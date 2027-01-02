<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId, useTemplateRef, watch } from 'vue'
import { Check, ChevronDown } from '@lucide/vue'
import UiButton from './UiButton.vue'
const model = defineModel<string>({ default: '' })
const props = defineProps<{
  options: { value: string; label: string; disabled?: boolean }[]
  label: string
  placeholder?: string
  titleStyle?: boolean
  disabled?: boolean
}>()
const selected = computed(() => props.options.findIndex((o) => o.value === model.value))
const root = useTemplateRef<HTMLElement>('root')
const list = useTemplateRef<HTMLElement>('list')
const id = useId()
const open = ref(false),
  active = ref(-1)
const position = ref({})
let listeners: AbortController | undefined
function close() {
  open.value = false
  listeners?.abort()
}
onBeforeUnmount(close)
watch(() => props.disabled, close)
function highlight(i: number) {
  active.value = i
  nextTick(() => list.value?.children[i]?.scrollIntoView({ block: 'nearest' }))
}
function move(index: number, dir: number) {
  for (let i = index; i >= 0 && i < props.options.length; i += dir) {
    if (!props.options[i].disabled) {
      highlight(i)
      return
    }
  }
}
function expand(last = false) {
  if (!root.value || props.disabled) return
  const rect = root.value.getBoundingClientRect()
  const width = Math.min(innerWidth - 16, Math.max(rect.width, 160))
  const below = innerHeight - rect.bottom - 12,
    above = rect.top - 12
  const up = below < Math.min(300, props.options.length * 38 + 10) && above > below
  position.value = {
    width: width + 'px',
    left: Math.max(8, Math.min(rect.left, innerWidth - width - 8)) + 'px',
    maxHeight: Math.max(0, Math.min(300, up ? above : below)) + 'px',
    ...(up ? { bottom: innerHeight - rect.top + 4 + 'px' } : { top: rect.bottom + 4 + 'px' }),
  }
  open.value = true
  active.value = -1
  if (selected.value >= 0 && !props.options[selected.value].disabled) highlight(selected.value)
  else move(last ? props.options.length - 1 : 0, last ? -1 : 1)
  listeners = new AbortController()
  const options = { capture: true, signal: listeners.signal }
  window.addEventListener('resize', close, options)
  window.addEventListener(
    'scroll',
    (e) => {
      if (!(e.target instanceof Node) || !list.value?.contains(e.target)) close()
    },
    options,
  )
  for (const name of ['pointerdown', 'focusin'])
    window.addEventListener(
      name,
      (e) => {
        if (!root.value?.contains(e.target as Node) && !list.value?.contains(e.target as Node)) close()
      },
      options,
    )
}
function choose(i: number) {
  const option = props.options[i]
  if (!option || option.disabled || props.disabled) return
  model.value = option.value
  close()
  root.value?.querySelector('button')?.focus({ preventScroll: true })
}
function key(e: KeyboardEvent) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' ', 'Escape'].includes(e.key)) return
  if (e.key === 'Escape' && !open.value) return
  e.preventDefault()
  e.stopPropagation()
  if (e.key === 'Escape') return close()
  if (!open.value) {
    expand(e.key === 'ArrowUp')
    if (!['Home', 'End'].includes(e.key)) return
  }
  switch (e.key) {
    case 'Home':
      return move(0, 1)
    case 'End':
      return move(props.options.length - 1, -1)
    case 'ArrowUp':
      return move(active.value - 1, -1)
    case 'ArrowDown':
      return move(active.value + 1, 1)
    default:
      choose(active.value)
  }
}
</script>
<template>
  <div ref="root" class="flex min-w-0 items-center">
    <UiButton
      variant="raw"
      role="combobox"
      aria-haspopup="listbox"
      :aria-label="label"
      :aria-expanded="open"
      :aria-controls="open ? id : undefined"
      :aria-activedescendant="open && active >= 0 ? id + '-' + active : undefined"
      :disabled="disabled"
      class="between w-full text-left focus-visible:border-amber"
      :class="
        titleStyle ? 'bg-panel text-25px compact:text-22px font-650 tracking-[.02em]' : 'field lt-md:pl-9px'
      "
      @click="open ? close() : expand()"
      @keydown="key"
    >
      <span class="truncate">{{ options[selected]?.label ?? placeholder ?? label }}</span><ChevronDown
        :size="titleStyle ? 20 : 15"
        class="transition-transform"
        :class="[titleStyle ? 'text-amber' : 'text-muted', open && 'rotate-180']"
      />
    </UiButton>
    <Teleport v-if="open" to="body">
      <div
        :id="id"
        ref="list"
        role="listbox"
        :aria-label="label"
        class="fixed z-200 surface overflow-y-auto overscroll-contain p-4px text-13px shadow-lg"
        :style="position"
        @mousedown.prevent
      >
        <div
          v-for="(option, i) in options"
          :id="id + '-' + i"
          :key="option.value"
          role="option"
          :aria-disabled="!!option.disabled"
          :aria-selected="selected === i"
          class="between min-h-36px rounded-4px px-9px cursor-pointer [overflow-wrap:anywhere]"
          :class="[
            selected === i && 'text-amber bg-selected',
            active === i && selected !== i && 'bg-hover',
            option.disabled && 'opacity-42 cursor-not-allowed',
          ]"
          @mouseenter="!option.disabled && (active = i)"
          @click="choose(i)"
        >
          {{ option.label }}<Check v-if="selected === i" :size="15" />
        </div>
      </div>
    </Teleport>
  </div>
</template>
