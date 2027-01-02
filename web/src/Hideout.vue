<script setup lang="ts">
import UiButton from './ui/UiButton.vue'
import { computed, ref, watch } from 'vue'
import { ChevronDown, Clock3, PackageOpen } from '@lucide/vue'
import { amount, comparePrice, duration, match, matchesItem, money } from './format'
import { useSession } from './session'
import CacheControl from './ui/CacheControl.vue'
import EmptyState from './ui/EmptyState.vue'
import Heading from './ui/Heading.vue'
import SearchBox from './ui/SearchBox.vue'
import SelectBox from './ui/SelectBox.vue'
import SortLabel from './ui/SortLabel.vue'
import CraftDetails from './CraftDetails.vue'

const columns = { profit: '净利润', hourly: '每小时利润' }
type Order = keyof typeof columns
const { catalog } = useSession()
const crafts = computed(() => catalog.value!.crafts)
const items = computed(() => catalog.value!.items)
const stations = computed(() => catalog.value!.stations)
const query = ref('')
const station = ref('')
const level = ref('')
const order = ref<Order>('hourly')
const desc = ref(true)
const expanded = ref('')
const stationName = (id: string) => stations.value[id]?.name || '未知设施'
const available = computed(() =>
  [...new Set(crafts.value.map((c) => c.station))].sort((a, b) =>
    stationName(a).localeCompare(stationName(b), 'zh-CN'),
  ),
)
const relevant = computed(() => crafts.value.filter((c) => !station.value || c.station === station.value))
const levels = computed(() => [...new Set(relevant.value.map((c) => c.level))].sort((a, b) => a - b))
watch(station, () => {
  level.value = ''
})
const results = computed(() =>
  relevant.value
    .filter(
      (c) =>
        (!level.value || +level.value === c.level) &&
        (match(query.value, stations.value[c.station]?.name, stations.value[c.station]?.english) ||
          matchesItem(items.value[c.output.id], query.value) ||
          c.inputs.some((m) => matchesItem(items.value[m.id], query.value))),
    )
    .sort((a, b) => comparePrice(a[order.value], b[order.value], desc.value)),
)
function sort(key: Order) {
  desc.value = order.value !== key || !desc.value
  order.value = key
}
</script>

<template>
  <Heading title="藏身处利润" :detail="results.length + ' 条配方'"><CacheControl /></Heading>
  <div class="filters">
    <SearchBox v-model="query" class="filter-search" placeholder="搜索产物、原料或设施" />
    <SelectBox
      v-model="station"
      label="筛选设施"
      class="filter-select"
      :options="[
        { value: '', label: '全部设施' },
        ...available.map((value) => ({ value, label: stationName(value) })),
      ]"
    />
    <SelectBox
      v-model="level"
      label="筛选等级"
      class="filter-select"
      :options="[
        { value: '', label: '全部等级' },
        ...levels.map((n) => ({ value: String(n), label: n + ' 级' })),
      ]"
    />
    <div class="mobile-sort">
      <SortLabel
        v-for="(title, key) in columns"
        :key="key"
        :active="order === key"
        :desc="desc"
        @click="sort(key)"
      >
        {{ title }}
      </SortLabel>
    </div>
  </div>
  <section class="data-table" aria-label="制作配方">
    <div class="craft-grid row-head text-right">
      <span class="text-left">制作产物</span>
      <span>设施</span>
      <span>耗时</span>
      <span>原料成本</span>
      <SortLabel
        v-for="(title, key) in columns"
        :key="key"
        :active="order === key"
        :desc="desc"
        @click="sort(key)"
      >
        {{ title }}
      </SortLabel>
    </div>
    <article v-for="craft in results" :key="craft.id" class="row">
      <UiButton
        variant="raw"
        class="craft-grid row-trigger"
        :class="{ 'bg-[#242c2e]': expanded === craft.id }"
        :aria-expanded="expanded === craft.id"
        @click="expanded = expanded === craft.id ? '' : craft.id"
      >
        <span class="row-title lt-lg:col-span-full lt-lg:pr-25px">
          <strong class="row-name">
            {{ items[craft.output.id]?.name || craft.output.id }} × {{ craft.output.count }}
          </strong>
          <small class="row-detail">
            <PackageOpen :size="12" class="mr-4px mb-2px" />
            {{ craft.output.source || '暂无报价' }}
          </small>
        </span>
        <span class="text-12px text-[#c1cdca] [overflow-wrap:anywhere]">
          {{ stationName(craft.station) }} · {{ craft.level }} 级
        </span>
        <span class="text-12px text-[#c1cdca] text-right lt-lg:col-span-2">
          <Clock3 :size="13" class="lg:hidden mr-6px" />
          {{ duration(craft.duration) }}
        </span>
        <span class="numeric">
          <small class="numeric-label">原料成本</small>
          {{ money(craft.cost) }}
        </span>
        <span
          v-for="(label, key) in columns"
          :key="key"
          class="numeric"
          :class="craft[key] === null ? 'text-muted' : craft[key] >= 0 ? 'text-positive' : 'text-negative'"
        >
          <small class="numeric-label">{{ label }}</small>
          {{ amount(craft[key]) }}
        </span>
        <ChevronDown class="row-chevron" :class="{ 'rotate-180 text-amber': expanded === craft.id }" />
      </UiButton>
      <CraftDetails v-if="expanded === craft.id" :craft="craft" :items="items" />
    </article>
    <EmptyState v-if="!results.length" />
  </section>
</template>
