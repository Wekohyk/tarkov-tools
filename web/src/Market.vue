<script setup lang="ts">
import UiButton from './ui/UiButton.vue'
import { computed, ref, watch } from 'vue'
import { ChevronDown, Coins } from '@lucide/vue'
import { comparePrice, matchesItem, money, number } from './format'
import { useSession } from './session'
import Segments from './ui/Segments.vue'
import { request } from './api'
import { useResource } from './useResource'
import { buildLootIndex, keepVerdict } from './lootAdvisor'
import type { Item, Requirement } from './types'
import AddMemo from './ui/AddMemo.vue'
import CacheControl from './ui/CacheControl.vue'
import EmptyState from './ui/EmptyState.vue'
import Heading from './ui/Heading.vue'
import Pager from './ui/Pager.vue'
import SearchBox from './ui/SearchBox.vue'
import SelectBox from './ui/SelectBox.vue'
import SortLabel from './ui/SortLabel.vue'
import { usePaging } from './ui/usePaging'

const columns = {
  flea: '跳蚤价格',
  average: '24 小时均价',
  perSlot: '每格价值',
  sell: '商人收购',
  buy: '商人出售',
}
const quotes = { sell: '出售给商人', buy: '从商人购买' }
type Order = keyof typeof columns
function priceOf(item: Item, key: Order) {
  return key === 'sell' || key === 'buy' ? (item[key][0]?.price ?? null) : item[key]
}
const { catalog, mode, progress } = useSession()
const filters = { all: '全部物品', needed: '任务/藏身处需要', fir: '仅看 FIR 必留' }
const filter = ref<keyof typeof filters>('all')
const {
  data: list,
  error,
  reload,
} = useResource((signal) => request<Requirement[]>('checklist?mode=' + mode, { signal }))
watch([progress, catalog], () => {
  void reload()
})
const index = computed(() =>
  buildLootIndex(list.value ?? [], progress.value.profile?.level ?? 1, progress.value.levels),
)
const ready = computed(() => !!list.value && !error.value)
const query = ref('')
const order = ref<Order>('flea')
const desc = ref(true)
const expanded = ref('')
const verdict = computed(() => {
  const item = catalog.value!.items[expanded.value]
  return item && ready.value ? keepVerdict(index.value[item.id], item) : undefined
})
const results = computed(() =>
  Object.values(catalog.value!.items)
    .filter((i) => {
      const usage = index.value[i.id]
      return (
        matchesItem(i, query.value) &&
        (!ready.value ||
          filter.value === 'all' ||
          (filter.value === 'fir' ? usage?.firNeeded : usage?.shortage > 0))
      )
    })
    .sort(
      (a, b) =>
        comparePrice(priceOf(a, order.value), priceOf(b, order.value), desc.value) ||
        a.name.localeCompare(b.name, 'zh-CN'),
    ),
)
const { page, size, visible } = usePaging(results, 50, [query, order, desc, filter])
function sort(key: Order) {
  desc.value = order.value !== key || !desc.value
  order.value = key
}
</script>

<template>
  <Heading title="市场" :detail="number(results.length) + ' 件物品'"><CacheControl /></Heading>
  <div class="filters">
    <SearchBox v-model="query" class="filter-search" placeholder="搜索中文、英文或简称" />
    <Segments v-model="filter" :options="filters" label="留存筛选" :disabled="!ready" class="flex-wrap" />
    <span v-if="error" class="caption"
      >清单加载失败，显示全部行情 <UiButton variant="link" @click="reload()">重试</UiButton></span
    >
    <span class="caption text-12px ml-auto lt-lg:hidden">
      <Coins :size="15" />
      价格以卢布计算，缺少报价显示为 —
    </span>
    <div class="mobile-sort">
      <SelectBox
        label="市场排序"
        class="text-13px min-w-140px"
        :model-value="order"
        @update:model-value="sort($event as Order)"
        :options="Object.entries(columns).map(([value, label]) => ({ value, label }))"
      />
      <SortLabel active :desc="desc" @click="sort(order)">{{ desc ? '降序' : '升序' }}</SortLabel>
    </div>
  </div>
  <section class="data-table" aria-label="物品行情">
    <div class="market-grid row-head">
      <span>物品名称</span>
      <SortLabel
        v-for="(label, key) in columns"
        :key="key"
        :active="order === key"
        :desc="desc"
        @click="sort(key)"
      >
        {{ label }}
      </SortLabel>
    </div>
    <article v-for="item in visible" :key="item.id" class="row">
      <UiButton
        variant="raw"
        class="market-grid row-trigger"
        :class="{ 'bg-[#242c2e]': expanded === item.id }"
        :aria-expanded="expanded === item.id"
        @click="expanded = expanded === item.id ? '' : item.id"
      >
        <span class="row-title lt-lg:col-span-full lt-lg:pr-25px">
          <strong class="row-name">{{ item.name }}</strong>
          <span v-if="ready && index[item.id]?.shortage" class="align-row flex-wrap mt-4px">
            <span class="badge" :class="index[item.id].firNeeded ? '!text-amber' : '!text-positive'">{{
              keepVerdict(index[item.id], item).badge
            }}</span>
            <span v-if="index[item.id].nearNeeded" class="badge !text-amber">近期急需</span>
          </span>
          <small class="row-detail">{{ item.english }} · {{ item.width }}×{{ item.height }}</small>
        </span>
        <span
          v-for="(label, key) in columns"
          :key="key"
          class="numeric"
          :class="{ 'text-amber': key === 'flea', 'lt-lg:hidden': key === 'sell' || key === 'buy' }"
        >
          <small class="numeric-label">{{ label }}</small>
          {{ money(priceOf(item, key)) }}
        </span>
        <ChevronDown class="row-chevron" :class="{ 'rotate-180 text-amber': expanded === item.id }" />
      </UiButton>
      <div v-if="expanded === item.id" class="expanded grid md:grid-cols-3 gap-14px md:gap-24px xl:gap-36px">
        <section class="md:col-span-full border-b border-line pb-12px">
          <h2 class="expanded-title">留存与出售建议</h2>
          <template v-if="verdict">
            <div class="align-row flex-wrap">
              <b class="text-amber">{{ verdict.badge }}</b
              >{{ verdict.summary }}
            </div>
            <p class="muted mt-6px">
              <template v-if="verdict.kind !== 'sell'">多余物品 · {{ verdict.advice.label }} </template
              >{{ verdict.advice.detail }}
            </p>
            <div v-for="s in index[item.id]?.sources" :key="s.key" class="align-row flex-wrap mt-6px">
              <a
                v-if="s.kind === 'task'"
                class="action-link"
                :href="'#tasks?task=' + encodeURIComponent(s.id)"
                >{{ s.title }}</a
              >
              <span v-else>{{ s.title }} · Lv{{ s.level }}</span>
              <span v-if="s.choices?.length" class="badge">任选</span
              ><span v-if="s.fir" class="fir">FIR</span> ×{{ s.count }}
            </div>
          </template>
          <p v-else class="muted">{{ error ? '暂时无法判断留存需求' : '正在整理需求…' }}</p>
          <a class="action-link mt-10px" href="#checklist">在清单中管理库存</a>
        </section>
        <div v-for="(title, side) in quotes" :key="side">
          <h2 class="expanded-title">{{ title }}</h2>
          <span v-if="!item[side].length" class="muted">暂无报价</span>
          <div v-for="(offer, i) in item[side]" :key="i" class="line">
            <span>{{ offer.trader }} {{ offer.level ? offer.level + ' 级' : '' }}</span>
            <b class="line-value" :class="{ 'text-amber': !i }">{{ money(offer.price) }}</b>
          </div>
        </div>
        <div>
          <h2 class="expanded-title">物品信息</h2>
          <p>{{ item.short }} · {{ item.shortEN }}</p>
          <p class="text-muted">基础价 {{ money(item.base) }} · 占用 {{ item.width * item.height }} 格</p>
          <AddMemo :item="item" />
        </div>
      </div>
    </article>
    <EmptyState v-if="!results.length" />
  </section>
  <Pager v-model="page" :total="results.length" :size="size" />
</template>
