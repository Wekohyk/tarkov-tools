<script setup lang="ts">
import UiButton from '../ui/UiButton.vue'
import { computed } from 'vue'
import type { Landmark, Marker } from '../types'
import { markerSummary } from './categories'
import { clusterMarkers, layoutLandmarks, layoutMarkerLabels, markerBoxes, type LabelBox } from './geometry'

const props = defineProps<{
  width: number
  height: number
  zoom: number
  landmarks: Landmark[]
  markers: Marker[]
  focus?: Marker | Landmark
  selectedTask: string
}>()
const emit = defineEmits<{ select: [items: Marker[]] }>()
const groups = computed(() => clusterMarkers(props.markers, props.width, props.height))
const focusedId = computed(() => (props.focus && 'tier' in props.focus ? props.focus.id : undefined))
const labels = computed(() =>
  layoutLandmarks(
    props.landmarks,
    props.width,
    props.height,
    props.zoom,
    markerBoxes(groups.value),
    focusedId.value,
  ),
)
const clusters = computed(() => {
  const tags = layoutMarkerLabels(groups.value, props.zoom, props.selectedTask, labels.value)
  return groups.value.map((group) => ({
    ...group,
    ...markerSummary(group.items),
    tag: tags.get(group.items[0]),
    active: group.items.some(
      (m) => m === props.focus || (props.selectedTask && m.taskId === props.selectedTask),
    ),
  }))
})

function position(box: LabelBox) {
  return { left: box.x + 'px', top: box.y + 'px', maxWidth: box.width + 'px', height: box.height + 'px' }
}
</script>

<template>
  <span
    v-for="label in labels"
    :key="label.id"
    class="map-label landmark pointer-events-none font-600"
    :class="label.id === focusedId ? 'text-well !bg-amber z-3' : 'text-ink'"
    :style="{ ...position(label), fontSize: label.fontSize + 'px' }"
    >{{ label.name }}</span
  >
  <template v-for="({ x, y, items, title, color, icon, mix, tag, active }, i) in clusters" :key="i">
    <span
      v-if="tag"
      aria-hidden="true"
      class="map-label marker-label pointer-events-none text-12px font-550"
      :style="{ ...position(tag), color }"
      >{{ items[0].label }}</span
    >
    <UiButton
      variant="raw"
      class="marker absolute grid place-items-center size-25px -translate-x-1/2 -translate-y-1/2 border-[1.4px] border-current rounded-full z-1 hover:z-4 focus-visible:z-4 shadow-[0_1px_5px_#000b]"
      :class="{ 'marker-active z-3': active }"
      :aria-label="title"
      :tooltip="title"
      :style="{ left: x + 'px', top: y + 'px', '--marker': color }"
      @pointerdown.stop
      @click="emit('select', items)"
    >
      <component :is="icon" :size="15" :stroke-width="2.4" />
      <sup
        v-if="items.length > 1"
        class="absolute -top-8px -right-8px inline-flex items-center gap-2px bg-[#efece1] text-[#202525] border border-[#101718] rounded-9px min-w-15px text-10px leading-14px font-mono font-600 px-3px"
      >
        <span v-if="mix" class="size-9px border border-well rounded-full" :style="{ background: mix }" />
        {{ items.length }}
      </sup>
    </UiButton>
  </template>
</template>

<style scoped>
.map-label {
  position: absolute;
  transform: translate(-50%, -50%);
  width: max-content;
  padding: 0 7px;
  display: block;
  align-content: center;
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
  background: rgb(10 17 19 / 88%);
  border: 1px solid rgb(232 242 236 / 22%);
  border-radius: 4px;
  line-height: 1.3;
}
:global(.plan .marker) {
  color: var(--marker);
  background: #131b1c;
}
:global(.plan .marker:hover),
:global(.plan .marker:focus-visible),
:global(.plan .marker-active) {
  background: var(--marker);
  border-color: var(--ink);
  color: var(--well);
}
</style>
