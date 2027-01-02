<script setup lang="ts">
import UiButton from './ui/UiButton.vue'
import { computed, ref } from 'vue'
import { ChevronDown, Coins } from '@lucide/vue'
import { comparePrice, matchesItem, money, number } from './format'
import { useSession } from './session'
import type { Item } from './types'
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
const { catalog } = useSession()
const query = ref('')
const order = ref<Order>('flea')
const desc = ref(true)
const expanded = ref('')
const results = computed(() =>
  Object.values(catalog.value!.items)
    .filter((i) => matchesItem(i, query.value))
    .sort(
      (a, b) =>
        comparePrice(priceOf(a, order.value), priceOf(b, order.value), desc.value) ||
        a.name.localeCompare(b.name, 'zh-CN'),
    ),
)
const { page, size, visible } = usePaging(results, 50, [query, order, desc])
function sort(key: Order) {
  desc.value = order.value !== key || !desc.value
  order.value = key
}
</script>

<template>
  <Heading title="市场" :detail="number(results.length) + ' 件物品'"><CacheControl /></Heading>
  <div class="filters">
    <SearchBox v-model="query" class="filter-search" placeholder="搜索中文、英文或简称" />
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
