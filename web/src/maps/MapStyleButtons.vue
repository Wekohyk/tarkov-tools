<script setup lang="ts">
import UiButton from '../ui/UiButton.vue'
import type { MapSpec, Style } from '../types'
import { styleNames, styles } from './atlas'

defineProps<{ map: MapSpec; styleId: Style; compact?: boolean }>()
const emit = defineEmits<{ choose: [style: Style] }>()
const shortNames = { '2d': '二维', satellite: '卫星', '3d': '3D' }
</script>

<template>
  <div role="group" aria-label="底图样式" class="segments">
    <UiButton
      variant="raw"
      v-for="id in styles"
      :key="id"
      type="button"
      class="segment !flex-auto focus-visible:underline"
      :class="[
        styleId === id && 'segment-on',
        compact ? '!px-7px !min-h-32px' : '!px-3px md:lt-lg:text-12px',
      ]"
      :disabled="!map.styles[id]"
      :tooltip="map.styles[id]?.subtitle ?? (!map.styles[id] ? '此地图暂无' + styleNames[id] : undefined)"
      :aria-label="map.styles[id]?.styleName || styleNames[id]"
      :aria-pressed="styleId === id"
      @click="styleId !== id && emit('choose', id)"
    >
      {{ compact ? shortNames[id] : map.styles[id]?.styleName || styleNames[id] }}
    </UiButton>
  </div>
</template>
