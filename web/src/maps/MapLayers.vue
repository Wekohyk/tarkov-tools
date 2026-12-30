<script setup lang="ts">
import { computed } from 'vue'
import { Check, Clock3, Eye, EyeOff, MapPinPlus, Users, X } from '@lucide/vue'
import { useSession } from '../session'
import type { BaseMap, FocusBounds, MapSpec, Marker, Style, Visibility } from '../types'
import SelectBox from '../ui/SelectBox.vue'
import { categories, categoryKeys } from './categories'
import FloorButtons from './FloorButtons.vue'
import MapStyleButtons from './MapStyleButtons.vue'

const props = defineProps<{
  map: MapSpec
  base: BaseMap
  styleId: Style
  floor: string
  items: Marker[]
  adding: boolean
  mobile: boolean
}>()
const visible = defineModel<Visibility>('visible', { required: true })
const showLandmarks = defineModel<boolean>('showLandmarks', { required: true })
const enhanceMap = defineModel<boolean>('enhanceMap', { required: true })
const emit = defineEmits<{
  map: [id: string]
  style: [style: Style]
  floor: [id: string]
  focusFloor: [bounds: FocusBounds]
  add: []
}>()
const { config, pending, catalog } = useSession()
const publicMarkers = computed(() => props.styleId !== '3d' && props.base.supportsMarkers !== false)
const current = computed(() => props.base.layers.find((layer) => layer.id === props.floor))
const credit = computed(() => props.base.attribution)
const layers = computed(() =>
  categoryKeys
    .filter((key) => (key === 'pin' ? props.base.supportsPins !== false : publicMarkers.value))
    .map((key) => ({
      key,
      ...categories[key],
      count: props.items.filter((m) => m.type === key).length,
    })),
)
const any = computed(() => layers.value.some(({ key }) => visible.value[key]))
function toggleAll() {
  const next = { ...visible.value }
  for (const { key } of layers.value) next[key] = !any.value
  visible.value = next
}
</script>

<template>
  <div class="map-chunk" :class="{ '!px-0': mobile }">
    <SelectBox title-style label="选择地图" :model-value="map.id" @update:model-value="emit('map', $event)">
      <option v-for="m in config.maps" :key="m.id" class="text-15px" :value="m.id">{{ m.name }}</option>
    </SelectBox>
    <p class="muted mt-3px">{{ map.subtitle }}</p>
    <div class="align-row gap-17px mt-13px compact:mt-8px text-12px text-[#cbcfcb]">
      <span class="align-row gap-6px">
        <Users :size="14" class="text-faint" />
        {{ map.players }} 人
      </span>
      <span class="align-row gap-6px">
        <Clock3 :size="14" class="text-faint" />
        {{ map.duration }}
      </span>
    </div>
    <small v-if="map.note" class="block mt-3px">{{ map.note }}</small>
  </div>
  <div class="map-chunk" :class="{ '!px-0': mobile }">
    <h2 class="section-name">{{ styleId === '3d' ? '底图与视图' : '底图与楼层' }}</h2>
    <MapStyleButtons
      :map="map"
      :style-id="styleId"
      class="mt-12px mb-9px compact:my-8px"
      @choose="emit('style', $event)"
    />
    <p v-if="base.subtitle" class="text-13px text-copy mb-9px">{{ base.subtitle }}</p>
    <FloorButtons
      :base="base"
      :style-id="styleId"
      :floor="floor"
      @choose="emit('floor', $event)"
      @focus-floor="emit('focusFloor', $event)"
    />
    <p v-if="current?.note" class="mt-9px text-12px text-amber">{{ current.note }}</p>
    <div v-if="credit" class="mt-9px text-12px text-muted leading-5 [overflow-wrap:anywhere]">
      <a :href="credit.sourceUrl" target="_blank" rel="noreferrer">{{ credit.author }}</a>
      <template v-if="current?.sourceUrl">
        · <a :href="current.sourceUrl" target="_blank" rel="noreferrer">原图 {{ current.version }}</a>
      </template>
      <div v-if="credit.translator && current?.language === 'zh'">汉化 {{ credit.translator }}</div>
      <div>
        <a :href="credit.licenseUrl" target="_blank" rel="noreferrer">{{ credit.license }}</a>
      </div>
      <p v-if="credit.licenseNote">{{ credit.licenseNote }}</p>
    </div>
    <div v-if="styleId !== '3d'" class="flex flex-wrap gap-x-12px mt-9px -mb-6px text-12px">
      <button
        v-if="base.supportsLandmarks !== false"
        class="align-row gap-5px min-h-34px focus-visible:underline"
        :aria-pressed="showLandmarks"
        @click="showLandmarks = !showLandmarks"
      >
        <span class="map-check"><Check v-if="showLandmarks" :size="13" /></span>
        中文地标
      </button>
      <button
        class="align-row gap-5px min-h-34px focus-visible:underline"
        :aria-pressed="enhanceMap"
        @click="enhanceMap = !enhanceMap"
      >
        <span class="map-check"><Check v-if="enhanceMap" :size="13" /></span>
        清晰增强
      </button>
    </div>
  </div>
  <div class="map-chunk border-0 !pb-10px" :class="{ '!px-0': mobile }">
    <div class="between mb-9px">
      <h2 class="section-name">点位图层</h2>
      <button v-if="layers.length > 1" class="link" @click="toggleAll">
        {{ any ? '全部隐藏' : '全部显示' }}
      </button>
    </div>
    <div v-if="!publicMarkers" class="muted mb-10px">
      <p>
        3D/参考图已内置标注。查看撤离、任务和门锁点位，请切换至二维图{{
          map.styles.satellite ? '或卫星图' : ''
        }}。
      </p>
      <button class="action-link mt-6px focus-visible:underline" @click="emit('style', '2d')">
        切回二维图
      </button>
    </div>
    <button
      v-for="layer in layers"
      :key="layer.key"
      :aria-pressed="visible[layer.key]"
      class="layer-row grid items-center grid-cols-[20px_1fr_38px_18px] gap-7px w-[calc(100%+16px)] -mx-8px px-8px h-42px md:h-36px lg:h-41px full:h-44px compact:h-35px rounded-4px text-left text-13px full:text-15px hover:bg-[#242b2d] focus-visible:bg-hover"
      :class="{ 'text-[#99a6a5]': !visible[layer.key] }"
      @click="visible = { ...visible, [layer.key]: !visible[layer.key] }"
    >
      <component
        :is="layer.icon"
        :size="16"
        :color="layer.color"
        :class="{ 'opacity-70': !visible[layer.key] }"
      />
      <span>{{ layer.label }}</span>
      <b class="digits muted text-right mr-8px">
        {{ pending && !catalog && layer.key !== 'pin' ? '…' : layer.count }}
      </b>
      <Eye v-if="visible[layer.key]" class="text-amber" :size="16" />
      <EyeOff v-else class="text-faint" :size="16" />
    </button>
  </div>
  <div
    v-if="base.supportsPins !== false"
    class="map-chunk mt-auto border-0 !pt-14px"
    :class="{ '!px-0 !pb-8px': mobile }"
  >
    <button class="w-full h-41px" :class="adding ? 'btn' : 'btn-primary'" @click="emit('add')">
      <component :is="adding ? X : MapPinPlus" :size="16" />
      {{ adding ? '取消添加' : '添加标记' }}
    </button>
  </div>
</template>

<style scoped>
.map-check {
  display: grid;
  place-items: center;
  width: 15px;
  height: 15px;
  border: 1px solid var(--faint);
  border-radius: 3px;
}
[aria-pressed='true'] .map-check {
  border-color: var(--amber);
  background: var(--amber);
  color: var(--well);
}
</style>
