import { computed, onMounted, onScopeDispose, ref, shallowRef, useTemplateRef, watch } from 'vue'
import type { FocusBounds, Viewport } from '../types'
import {
  cameraFrom,
  focusBounds as fitBounds,
  focusPoint,
  limit,
  pointAt,
  safeViewport,
  viewportFrom,
  zoomAt,
  type Camera,
  type Offset,
  type Point,
} from './geometry'

export function useMapCamera(
  initial: Viewport,
  moved: (view: Viewport) => void,
  focus: () => { point: Point } | undefined,
  place: (point: Point) => void,
) {
  const canvas = useTemplateRef<HTMLDivElement>('canvas')
  const box = shallowRef({ width: 0, height: 0 })
  const natural = ref(0)
  const view = shallowRef(safeViewport(initial))
  const pointers = new Map<number, Offset>()
  let start: Offset | undefined

  const observer = new ResizeObserver(([entry]) => {
    box.value = entry.contentRect
  })
  onMounted(() => observer.observe(canvas.value!))
  onScopeDispose(() => observer.disconnect())

  const area = computed(() => {
    const { width, height } = box.value
    // Leave the top of a portrait map below the floating search field. Cap
    // this padding on short landscape screens so the image remains usable.
    return { width: width - (width < 600 ? 28 : 86), height: height - Math.min(132, height * 0.42) }
  })
  const fit = computed(() => Math.max(0, Math.min(area.value.width, area.value.height * natural.value)))
  const camera = computed({
    get: () => cameraFrom(view.value, fit.value, natural.value),
    set(next: Camera) {
      if (!fit.value || !natural.value) return
      const updated = viewportFrom(next, fit.value, natural.value)
      const { scale, offsetX, offsetY } = view.value
      if (updated.scale === scale && updated.offsetX === offsetX && updated.offsetY === offsetY) return
      view.value = updated
      moved(updated)
    },
  })
  const width = computed(() => fit.value * camera.value.zoom)
  const height = computed(() => (natural.value ? width.value / natural.value : 0))
  const bounds = computed(() => ({
    width: width.value,
    height: height.value,
    left: (box.value.width - width.value) / 2 + camera.value.x,
    top: (box.value.height - height.value) / 2 + camera.value.y,
  }))
  const style = computed(() => {
    const b = bounds.value
    return {
      width: b.width + 'px',
      height: b.height + 'px',
      transform: 'translate3d(' + b.left + 'px,' + b.top + 'px,0)',
    }
  })
  let frame: number | undefined
  let queuedBounds: FocusBounds | undefined
  function stopMotion() {
    queuedBounds = undefined
    if (frame === undefined) return
    cancelAnimationFrame(frame)
    frame = undefined
  }
  onScopeDispose(stopMotion)
  function interruptMotion() {
    if (frame !== undefined) moved(view.value)
    stopMotion()
  }
  function animateTo(next: Viewport) {
    stopMotion()
    // Persist one destination, even if the user navigates away mid-animation.
    moved(next)
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      view.value = next
      return
    }
    const from = view.value
    const startTime = performance.now()
    function step(now: number) {
      const t = limit((now - startTime) / 280, 0, 1)
      const progress = 1 - (1 - t) ** 3
      view.value =
        t === 1
          ? next
          : {
              scale: from.scale + (next.scale - from.scale) * progress,
              offsetX: from.offsetX + (next.offsetX - from.offsetX) * progress,
              offsetY: from.offsetY + (next.offsetY - from.offsetY) * progress,
            }
      frame = t < 1 ? requestAnimationFrame(step) : undefined
    }
    frame = requestAnimationFrame(step)
  }
  function focusBounds(bounds: FocusBounds) {
    if (!fit.value || !natural.value) {
      queuedBounds = bounds
      return
    }
    animateTo(fitBounds(bounds, fit.value, fit.value / natural.value, area.value.width, area.value.height))
  }
  // Wait for image dimensions on a keyed remount. A later resize must not
  // replay a previous search after a manual pan or reset.
  let centered: ReturnType<typeof focus>
  watch([focus, fit], ([request, available]) => {
    if (!available) return
    if (queuedBounds && !request) return focusBounds(queuedBounds)
    if (request === centered) return
    centered = request
    if (request) animateTo(focusPoint(request.point, camera.value.zoom))
  })

  function resetView() {
    stopMotion()
    centered = focus()
    view.value = safeViewport()
    moved(view.value)
  }
  function zoomBy(factor: number) {
    stopMotion()
    camera.value = zoomAt(camera.value, factor, 0, 0)
  }
  function wheel(e: WheelEvent) {
    stopMotion()
    const rect = canvas.value!.getBoundingClientRect()
    const factor = Math.exp(limit(-e.deltaY * (e.deltaMode === 1 ? 0.036 : 0.0019), -0.42, 0.42))
    camera.value = zoomAt(
      camera.value,
      factor,
      e.clientX - rect.left - rect.width / 2,
      e.clientY - rect.top - rect.height / 2,
    )
  }
  function down(e: PointerEvent) {
    if (e.button !== 0) return
    interruptMotion()
    canvas.value!.setPointerCapture(e.pointerId)
    const point = { x: e.clientX, y: e.clientY }
    pointers.set(e.pointerId, point)
    start = pointers.size === 1 ? point : undefined
  }
  function move(e: PointerEvent) {
    const prev = pointers.get(e.pointerId)
    if (!prev) return
    const next = { x: e.clientX, y: e.clientY }
    const dx = next.x - prev.x
    const dy = next.y - prev.y
    pointers.set(e.pointerId, next)
    if (start && Math.hypot(next.x - start.x, next.y - start.y) > 5) start = undefined
    const cam = camera.value
    if (pointers.size === 1) camera.value = { ...cam, x: cam.x + dx, y: cam.y + dy }
    if (pointers.size === 2) {
      const other = [...pointers.entries()].find(([id]) => id !== e.pointerId)![1]
      const dist = Math.hypot(prev.x - other.x, prev.y - other.y)
      if (dist < 1) return
      const factor = Math.hypot(next.x - other.x, next.y - other.y) / dist
      const rect = canvas.value!.getBoundingClientRect()
      const x = (prev.x + other.x - rect.width) / 2 - rect.left
      const y = (prev.y + other.y - rect.height) / 2 - rect.top
      camera.value = zoomAt(cam, factor, x, y, dx / 2, dy / 2)
    }
  }
  function up(e: PointerEvent) {
    if (!pointers.delete(e.pointerId)) return
    if (start && e.type === 'pointerup' && width.value > 0) {
      const rect = canvas.value!.getBoundingClientRect()
      const point = pointAt(e.clientX - rect.left, e.clientY - rect.top, bounds.value)
      if (point) place(point)
    }
    start = undefined
  }
  function loaded(event: Event) {
    const image = event.target as HTMLImageElement
    natural.value = image.naturalWidth / image.naturalHeight
  }
  return {
    camera,
    style,
    width,
    height,
    loaded,
    resetView,
    focusBounds,
    interruptMotion,
    zoomBy,
    wheel,
    down,
    move,
    up,
  }
}
