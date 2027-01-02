import { nextTick, onMounted, onBeforeUnmount, ref, useTemplateRef } from 'vue'

const stack: symbol[] = []
let originalOverflow = ''
export function useOverlay(close: () => void) {
  const panel = useTemplateRef<HTMLElement>('panel')
  const mounted = ref(false)
  const key = Symbol()
  let previous: HTMLElement | null = null
  function onKey(e: KeyboardEvent) {
    if (stack.at(-1) !== key || e.defaultPrevented || !panel.value) return
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
    } else if (e.key === 'Tab') {
      const nodes = Array.from(
        panel.value.querySelectorAll<HTMLElement>(
          'button:enabled,a[href],input:enabled,textarea:enabled,[tabindex="0"]',
        ),
      ).filter((el) => el.getClientRects().length && !el.closest('[inert]'))
      const first = nodes[0] ?? panel.value,
        last = nodes.at(-1) ?? panel.value
      if (
        !panel.value.contains(document.activeElement) ||
        document.activeElement === panel.value ||
        document.activeElement === (e.shiftKey ? first : last)
      ) {
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus()
      }
    }
  }
  onMounted(() => {
    previous = document.activeElement as HTMLElement | null
    if (!stack.length) {
      originalOverflow = document.body.style.overflow
      document.body.style.overflow = 'hidden'
    }
    stack.push(key)
    mounted.value = true
    window.addEventListener('keydown', onKey)
    nextTick(() => {
      if (stack.at(-1) === key) panel.value?.focus({ preventScroll: true })
    })
  })
  onBeforeUnmount(() => {
    if (!mounted.value) return
    window.removeEventListener('keydown', onKey)
    const last = stack.at(-1) === key
    stack.splice(stack.indexOf(key), 1)
    if (!stack.length) document.body.style.overflow = originalOverflow
    if (last) previous?.focus({ preventScroll: true })
  })
  return mounted
}
