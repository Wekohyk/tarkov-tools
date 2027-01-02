<script setup lang="ts">
import { computed } from 'vue'
import { useSession } from './session'
import Drawer from './ui/Drawer.vue'
import EmptyState from './ui/EmptyState.vue'
import SelectBox from './ui/SelectBox.vue'

const emit = defineEmits<{ close: [] }>()
const { catalog, progress, busy, setValue } = useSession()
const stations = computed(() =>
  Object.values(catalog.value!.stations).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')),
)
</script>

<template>
  <Drawer title="藏身处设施等级" @close="emit('close')">
    <p class="muted">选择已建成的最高等级，清单只计算之后的升级需求。</p>
    <div v-for="station in stations" :key="station.id" class="between gap-12px py-12px border-b border-edge">
      <span class="row-title">
        <strong class="row-name">{{ station.name }}</strong>
        <small class="row-detail">{{ station.english }}</small>
      </span>
      <SelectBox
        class="text-13px min-w-105px"
        :disabled="busy"
        :label="station.name + '等级'"
        :model-value="String(progress.levels[station.id] || 0)"
        @update:model-value="setValue('levels', station.id, +$event)"
        :options="
          Array.from({ length: station.maxLevel + 1 }, (_, n) => ({
            value: String(n),
            label: n ? n + ' 级' : '未建造',
          }))
        "
      />
    </div>
    <EmptyState v-if="!stations.length" text="暂无设施数据" />
  </Drawer>
</template>
