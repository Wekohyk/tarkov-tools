<script setup lang="ts">
import UiButton from '../ui/UiButton.vue'
import { MapPinned } from '@lucide/vue'
import type { Style } from '../types'
import SearchBox from '../ui/SearchBox.vue'
import { categories, faction } from './categories'
import { styleNames } from './atlas'
import type { MapResult } from './search'

const query = defineModel<string>({ required: true })
const props = defineProps<{ matches: MapResult[]; styleId: Style }>()
const emit = defineEmits<{ locate: [result: MapResult] }>()
function enter(event: KeyboardEvent) {
  if (!event.isComposing && event.target instanceof HTMLInputElement && props.matches.length) {
    emit('locate', props.matches[0])
  }
}
</script>

<template>
  <div class="relative" @keydown.esc="query = ''">
    <SearchBox
      v-model="query"
      :placeholder="styleId === '3d' ? '搜索标记与地标' : '搜索点位与地标'"
      class="map-float w-[min(64vw,235px)] md:w-222px text-13px"
      @keydown.enter="enter"
    />
    <div
      v-if="query.trim()"
      class="map-results map-float absolute top-[calc(100%+6px)] w-320px max-w-82vw max-h-[min(40vh,390px)] overflow-auto p-6px"
    >
      <div v-if="!matches.length" class="muted p-12px" role="status">本地图未找到匹配的点位或地标</div>
      <UiButton
        variant="raw"
        v-for="(result, i) in matches"
        :key="i"
        class="align-row gap-10px w-full text-left text-13px py-9px px-8px hover:bg-hover focus-visible:bg-hover rounded-4px"
        @click="emit('locate', result)"
      >
        <template v-if="result.kind === 'landmark'">
          <MapPinned :size="16" class="text-amber" />
          <span class="min-w-0 [overflow-wrap:anywhere]">
            {{ result.point.name }}
            <small class="block">{{ result.point.enName }}</small>
          </span>
        </template>
        <template v-else>
          <component
            :is="categories[result.point.type].icon"
            :size="16"
            :color="result.point.pin?.color ?? categories[result.point.type].color"
          />
          <span class="min-w-0 [overflow-wrap:anywhere]">
            {{ result.point.label }}
            <small class="block">{{
              faction(result.point.faction) || categories[result.point.type].label
            }}</small>
          </span>
        </template>
        <small class="ml-auto max-w-42% flex-none text-right">
          <span v-if="styleId !== result.style" class="text-amber">{{ styleNames[result.style] }} · </span>
          {{ result.layerName }}
        </small>
      </UiButton>
    </div>
  </div>
</template>
