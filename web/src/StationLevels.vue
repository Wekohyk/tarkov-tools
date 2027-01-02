<script setup lang="ts">
import Segments from './ui/Segments.vue'
import { beginnerStationNote } from './tasks/engine'
import { computed, ref } from 'vue'
import { useSession } from './session'
import Drawer from './ui/Drawer.vue'
import EmptyState from './ui/EmptyState.vue'
import SelectBox from './ui/SelectBox.vue'

const emit = defineEmits<{ close: [] }>()
const { catalog, progress, busy, setValue } = useSession()
const sorts = { recommended: '开荒优先', all: '按名称' }
const sort = ref<keyof typeof sorts>('recommended')
const stations = computed(() =>
  Object.values(catalog.value!.stations).sort((a, b) => {
    const priority =
      sort.value === 'recommended' ? Number(!!beginnerStationNote(b)) - Number(!!beginnerStationNote(a)) : 0
    return priority || a.name.localeCompare(b.name, 'zh-CN')
  }),
)
</script>

<template>
  <Drawer title="藏身处设施等级" @close="emit('close')">
    <p class="muted">选择已建成的最高等级，清单只计算之后的升级需求。</p>
    <Segments class="mt-12px" v-model="sort" :options="sorts" label="设施排序" />
    <div v-for="station in stations" :key="station.id" class="between gap-12px py-12px border-b border-edge">
      <span class="row-title">
        <strong class="row-name"
          >{{ station.name }}
          <span v-if="beginnerStationNote(station)" class="badge !text-amber">开荒优先</span></strong
        >
        <small class="block muted mt-4px">{{ beginnerStationNote(station) || station.english }}</small>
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
