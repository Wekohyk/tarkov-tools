<script setup lang="ts">
import UiButton from '../ui/UiButton.vue'
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { Layers, MapPinPlus, Mouse, PanelLeftClose, PanelLeftOpen, Route, X } from '@lucide/vue'
import { useSession } from '../session'
import type { FocusBounds, Landmark, Marker, Pin, Style, Viewport } from '../types'
import Drawer from '../ui/Drawer.vue'
import SelectBox from '../ui/SelectBox.vue'
import { mapImages, styleNames } from './atlas'
import FloorButtons from './FloorButtons.vue'
import type { Point } from './geometry'
import MapCanvas from './MapCanvas.vue'
import MapLayers from './MapLayers.vue'
import MapSearch from './MapSearch.vue'
import MapStyleButtons from './MapStyleButtons.vue'
import { mapMarkers, searchMap, type MapResult } from './search'
import MarkerDetails from './MarkerDetails.vue'
import PinEditor, { type PinDraft } from './PinEditor.vue'

const { config, catalog, progress, pending, recordActivity, mapSettings } = useSession()
const { map, styleId, base, floor, viewport, hidden, visible, taskId, showLandmarks, enhanceMap } =
  mapSettings
const canvas = useTemplateRef<InstanceType<typeof MapCanvas>>('canvas')
const params = new URLSearchParams(location.hash.split('?')[1])
let linkedTask = mapSettings.openLink(params)
if (params.has('map')) history.replaceState(null, '', '#maps')
function recordMap() {
  recordActivity({
    kind: 'map',
    id: map.value.id,
    label: map.value.name,
    sublabel: base.value.styleName || styleNames[styleId.value],
    hash: '#maps?map=' + encodeURIComponent(map.value.id),
    page: 'maps',
    mapId: map.value.id,
  })
}
const mobilePanel = ref(false)
const adding = ref(false)
const draft = shallowRef<PinDraft>()
const details = shallowRef<Marker[]>([])
const focus = shallowRef<{ point: Marker | Landmark }>()
const query = ref('')
const images = computed(() => mapImages(base.value, styleId.value, floor.value))
const groups = computed(() =>
  mapMarkers(map.value, styleId.value, progress.value.pins, catalog.value?.markers),
)
const items = computed(() => groups.value[floor.value] ?? [])
const shown = computed(() => items.value.filter((m) => visible.value[m.type]))
const landmarks = computed(() => {
  if (!showLandmarks.value || styleId.value === '3d' || base.value.supportsLandmarks === false) return []
  return config.landmarks?.[[map.value.id, styleId.value, floor.value].join('/')] ?? []
})
const matches = computed(() =>
  searchMap(query.value, map.value, styleId.value, floor.value, groups.value, config.landmarks),
)
const caption = computed(() =>
  [map.value.name, base.value.styleName || styleNames[styleId.value], images.value.name].join(' · '),
)

// A direct task link can arrive before the public catalog. Focus only once,
// so refreshing prices never moves the user's view of the map.
watch(
  items,
  (markers) => {
    if (!linkedTask || !catalog.value || taskId.value !== linkedTask) return
    const point = markers.find((m) => m.taskId === linkedTask)
    if (point) focus.value = { point }
    linkedTask = undefined
  },
  { immediate: true },
)

function reset() {
  linkedTask = undefined
  if (location.hash.includes('?')) history.replaceState(null, '', '#maps')
  draft.value = undefined
  adding.value = false
  details.value = []
  query.value = ''
  focus.value = undefined
}
function locate(result: MapResult) {
  reset()
  mapSettings.openResult(result)
  recordMap()
  if (result.kind === 'marker') details.value = [result.point]
  focus.value = { point: result.point }
}
function focusFloor(bounds: FocusBounds) {
  reset()
  mobilePanel.value = false
  canvas.value?.focusBounds(bounds)
}
function selectMarkers(markers: Marker[]) {
  details.value = markers
  if (markers.length === 1 && markers[0].taskId) {
    focus.value = undefined
    mapSettings.selectTask(markers[0].taskId)
  }
}
function moveView(view: Viewport) {
  linkedTask = undefined
  mapSettings.setViewport(view)
  recordMap()
}
function chooseMap(id: string) {
  reset()
  mapSettings.chooseMap(id)
  recordMap()
}
function chooseStyle(next: Style) {
  reset()
  mapSettings.chooseBase(next)
  recordMap()
}
function chooseFloor(id: string) {
  reset()
  mapSettings.chooseBase(styleId.value, id)
  recordMap()
}
function toggleAdd() {
  const next = !adding.value
  reset()
  adding.value = next
  mobilePanel.value = false
}
function place({ u, v }: Point, original?: Pin) {
  details.value = []
  draft.value = { mapId: map.value.id, mapStyle: styleId.value, layerId: floor.value, u, v, original }
}
function saved() {
  reset()
  visible.value = { ...visible.value, pin: true }
}
</script>

<template>
  <main class="flex-1 min-h-0 flex flex-col md:flex-row">
    <h1 class="sr-only">{{ map.name }}地图</h1>
    <component
      :is="mobilePanel ? Drawer : 'aside'"
      v-bind="mobilePanel ? { title: '地图设置' } : {}"
      @close="mobilePanel = false"
      :class="
        mobilePanel
          ? ''
          : [
              'map-panel lt-md:hidden w-230px lg:w-[clamp(254px,19.5vw,304px)] flex-none flex-col overflow-y-auto bg-rail border-r border-line z-1',
              hidden ? 'hidden' : 'flex',
            ]
      "
    >
      <MapLayers
        v-model:visible="visible"
        v-model:show-landmarks="showLandmarks"
        v-model:enhance-map="enhanceMap"
        :map="map"
        :base="base"
        :style-id="styleId"
        :floor="floor"
        :items="items"
        :adding="adding"
        :mobile="mobilePanel"
        @map="chooseMap"
        @style="chooseStyle"
        @floor="chooseFloor"
        @focus-floor="focusFloor"
        @add="toggleAdd"
      />
      <UiButton v-if="mobilePanel" class="w-full" @click="mobilePanel = false">返回地图</UiButton>
    </component>
    <div
      class="flex flex-wrap md:hidden gap-5px xs:gap-8px px-9px xs:px-13px py-10px text-13px bg-[#171d1f] border-b border-line"
    >
      <SelectBox
        class="flex-1"
        label="选择地图"
        :model-value="map.id"
        @update:model-value="chooseMap"
        :options="config.maps.map(({ id: value, name: label }) => ({ value, label }))"
      />
      <MapStyleButtons compact :map="map" :style-id="styleId" @choose="chooseStyle" />
      <UiButton class="px-8px xs:px-11px" @click="mobilePanel = true">
        <Layers :size="15" />
        图层
      </UiButton>
      <FloorButtons
        toolbar
        class="basis-full landscape:order-2 landscape:flex-1"
        :base="base"
        :style-id="styleId"
        :floor="floor"
        @choose="chooseFloor"
        @focus-floor="focusFloor"
      />
    </div>
    <section class="map-grid relative isolate min-w-0 flex-1 overflow-hidden" :aria-label="map.name + '地图'">
      <MapCanvas
        ref="canvas"
        :key="[map.id, styleId, images.image].join('/')"
        :image="images.image"
        :overlay="images.overlay"
        :floor-bounds="images.bounds"
        :name="map.name"
        :layer-name="images.name"
        :style-id="styleId"
        :enhance-map="enhanceMap"
        :landmarks="landmarks"
        :markers="shown"
        :focus="focus"
        :selected-task="taskId"
        :initial-viewport="viewport"
        :adding="adding"
        @viewport="moveView"
        @add="place"
        @select="selectMarkers"
      />
      <div class="align-row absolute top-13px left-13px md:top-20px md:left-20px gap-10px z-5">
        <UiButton
          variant="icon"
          class="map-float size-39px lt-md:hidden"
          :aria-label="hidden ? '展开地图设置' : '收起地图设置'"
          @click="hidden = !hidden"
        >
          <component :is="hidden ? PanelLeftOpen : PanelLeftClose" :size="17" />
        </UiButton>
        <MapSearch v-model="query" :style-id="styleId" :matches="matches" @locate="locate" />
      </div>
      <UiButton
        :variant="adding ? 'default' : 'primary'"
        v-if="base.supportsPins !== false"
        class="md:hidden absolute z-5 top-13px right-13px landscape:right-67px px-11px py-9px"
        :aria-label="adding ? '取消标记' : '添加地图标记'"
        @click="toggleAdd"
      >
        <component :is="adding ? X : MapPinPlus" :size="16" />
      </UiButton>
      <div v-if="adding" class="map-hint align-row">
        <MapPinPlus :size="16" />
        轻点地图选择标记位置
        <UiButton variant="icon" class="size-28px" aria-label="取消添加标记" @click="toggleAdd">
          <X :size="16" />
        </UiButton>
      </div>
      <footer
        class="between absolute inset-x-0 bottom-0 muted bg-[linear-gradient(to_top,#0e1315ed,transparent)] py-12px px-15px md:pt-22px md:pb-14px md:px-22px pointer-events-none"
      >
        <span class="align-row">
          <Route :size="14" />
          <template v-if="styleId === '3d'">{{ images.name }} · {{ shown.length }} 个自定义标记</template>
          <template v-else>{{
            pending && !catalog ? '正在载入公开点位…' : shown.length + ' 个点位可见'
          }}</template>
        </span>
        <span class="align-row lt-md:hidden">
          <Mouse :size="14" />
          滚轮缩放 · 拖动平移
        </span>
      </footer>
    </section>
    <MarkerDetails
      v-if="details.length"
      :items="details"
      @close="details = []"
      @edit="place($event, $event)"
    />
    <PinEditor v-if="draft" :draft="draft" :caption="caption" @close="draft = undefined" @saved="saved" />
  </main>
</template>
