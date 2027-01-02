<script setup lang="ts">
import UiButton from '../ui/UiButton.vue'
import { computed, ref, watch } from 'vue'
import { Focus, Minus, Plus } from '@lucide/vue'
import type { FocusBounds, Landmark, Marker, Style, Viewport } from '../types'
import type { Point } from './geometry'
import MapAnnotations from './MapAnnotations.vue'
import { useMapCamera } from './useMapCamera'

const props = defineProps<{
  image: string
  overlay?: string
  floorBounds?: FocusBounds
  name: string
  layerName: string
  styleId: Style
  enhanceMap: boolean
  landmarks: Landmark[]
  markers: Marker[]
  focus?: { point: Marker | Landmark }
  selectedTask: string
  initialViewport: Viewport
  adding: boolean
}>()
const emit = defineEmits<{ add: [point: Point]; select: [items: Marker[]]; viewport: [value: Viewport] }>()
const {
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
} = useMapCamera(
  props.initialViewport,
  (view) => emit('viewport', view),
  () => props.focus,
  (point) => {
    if (props.adding) emit('add', point)
  },
)
defineExpose({ focusBounds })
const baseError = ref(false)
const layerError = ref(false)
const floorHint = computed(() => {
  const b = props.floorBounds
  if (!b || !width.value || layerError.value) return
  const w = (b.maxU - b.minU) * width.value
  const h = (b.maxV - b.minV) * height.value
  if (Math.max(w, h) > 170 || Math.min(w, h) > 88) return
  return {
    left: b.minU * width.value - 6 + 'px',
    top: b.minV * height.value - 6 + 'px',
    width: w + 12 + 'px',
    height: h + 12 + 'px',
  }
})
watch(
  () => props.overlay,
  () => {
    layerError.value = false
    if (!props.focus) interruptMotion()
  },
)
</script>

<template>
  <div
    ref="canvas"
    class="canvas absolute inset-0 overflow-hidden select-none touch-none"
    :class="adding ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'"
    @wheel.prevent="wheel"
    @pointerdown="down"
    @pointermove="move"
    @pointerup="up"
    @lostpointercapture="up"
    @pointercancel="up"
  >
    <div class="plan absolute top-0 left-0 will-change-transform" :style="style">
      <img
        :src="'/maps/' + image"
        :alt="name + (styleId === '3d' ? ' · ' + layerName : '底图')"
        draggable="false"
        class="map-image"
        :class="{
          'opacity-45': overlay && !layerError,
          'enhanced-plan': enhanceMap && styleId === '2d',
          'enhanced-satellite': enhanceMap && styleId === 'satellite',
        }"
        @load="loaded"
        @error="baseError = true"
      />
      <img
        v-if="overlay"
        :key="overlay"
        :src="'/maps/' + overlay"
        :alt="layerName"
        class="map-image floor-overlay"
        draggable="false"
        @error="layerError = true"
      />
      <div
        v-if="floorHint"
        class="floor-hint absolute pointer-events-none text-amber"
        :style="floorHint"
        aria-hidden="true"
      >
        <i class="absolute top-0 left-0 border-t-2 border-l-2" />
        <i class="absolute top-0 right-0 border-t-2 border-r-2" />
        <i class="absolute bottom-0 left-0 border-b-2 border-l-2" />
        <i class="absolute bottom-0 right-0 border-b-2 border-r-2" />
      </div>
      <MapAnnotations
        v-if="width && !baseError"
        :width="width"
        :height="height"
        :zoom="camera.zoom"
        :markers="adding ? [] : markers"
        :landmarks="landmarks"
        :focus="focus?.point"
        :selected-task="selectedTask"
        @select="emit('select', $event)"
      />
    </div>
    <div v-if="baseError || layerError" class="map-hint" role="alert">无法加载此地图资源</div>
  </div>
  <div
    class="zoom-controls map-float absolute right-13px md:right-21px bottom-36px lt-md:landscape:bottom-13px lt-md:landscape:max-h-[calc(100%-26px)] md:bottom-54px flex flex-col items-center w-44px overflow-hidden"
  >
    <UiButton variant="raw" class="zoom-btn" tooltip="放大" aria-label="放大" @click="zoomBy(1.35)"
      ><Plus :size="17"
    /></UiButton>
    <span class="digits text-amber text-11px">{{ Math.round(camera.zoom * 100) }}%</span>
    <UiButton variant="raw" class="zoom-btn" tooltip="缩小" aria-label="缩小" @click="zoomBy(1 / 1.35)">
      <Minus :size="17" />
    </UiButton>
    <UiButton
      variant="raw"
      class="zoom-btn border-t border-line"
      tooltip="重置视图"
      aria-label="重置视图"
      @click="resetView"
    >
      <Focus :size="17" />
    </UiButton>
  </div>
</template>

<style scoped>
.enhanced-plan {
  filter: brightness(1.2) contrast(1.2) saturate(1.12);
}
.enhanced-satellite {
  filter: brightness(1.18) contrast(1.1) saturate(1.15);
}
.floor-overlay {
  filter: brightness(1.18) contrast(1.08) drop-shadow(0 0 3px rgb(255 216 145 / 76%));
}
.floor-hint i {
  width: min(9px, 35%);
  height: min(9px, 35%);
}
</style>
