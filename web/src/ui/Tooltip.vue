<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
const props = withDefaults(
  defineProps<{ text?: string; placement?: 'top' | 'bottom' | 'left' | 'right'; disabled?: boolean }>(),
  { placement: 'top' },
)
const tip = useTemplateRef<HTMLElement>('tip')
const visible = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
let listeners: AbortController | undefined
function hide() {
  clearTimeout(timer)
  listeners?.abort()
  visible.value = false
}
watch(() => [props.text, props.disabled], hide)
onBeforeUnmount(hide)
function show(event: Event) {
  hide()
  if (!props.text || props.disabled) return
  const target = (event.currentTarget as HTMLElement).firstElementChild
  if (!target) return
  listeners = new AbortController()
  const options = { capture: true, signal: listeners.signal }
  for (const name of ['pointerdown', 'resize', 'scroll']) window.addEventListener(name, hide, options)
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape') hide()
    },
    options,
  )
  timer = setTimeout(
    async () => {
      visible.value = true
      await nextTick()
      if (!tip.value) return
      const r = target.getBoundingClientRect(),
        { width: w, height: h } = tip.value.getBoundingClientRect()
      const gap = 8
      let x = r.left + (r.width - w) / 2,
        y = r.top + (r.height - h) / 2
      if (props.placement === 'top' || props.placement === 'bottom') {
        const above = r.top - h - gap,
          below = r.bottom + gap
        y = (props.placement === 'top' ? above >= gap : below + h > innerHeight - gap) ? above : below
      } else {
        const left = r.left - w - gap,
          right = r.right + gap
        x = (props.placement === 'left' ? left >= gap : right + w > innerWidth - gap) ? left : right
      }
      Object.assign(tip.value.style, {
        left: Math.max(gap, Math.min(x, innerWidth - w - gap)) + 'px',
        top: Math.max(gap, Math.min(y, innerHeight - h - gap)) + 'px',
        visibility: 'visible',
      })
    },
    event.type === 'focusin' ? 0 : 250,
  )
}
</script>
<template>
  <span
    v-if="text && !disabled"
    class="contents"
    @mouseenter="show"
    @mouseleave="hide"
    @focusin="show"
    @focusout="hide"
  >
    <slot />
    <Teleport v-if="visible" to="body"
      ><span
        ref="tip"
        role="tooltip"
        style="visibility: hidden"
        class="fixed z-300 pointer-events-none bg-well border border-line rounded-5px py-5px px-9px text-12px text-copy max-w-[min(320px,90vw)] [overflow-wrap:anywhere]"
        >{{ text }}</span
      ></Teleport
    >
  </span>
  <slot v-else />
</template>
