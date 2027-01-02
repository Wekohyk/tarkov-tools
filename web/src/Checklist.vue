<script setup lang="ts">
import AddMemo from './ui/AddMemo.vue'
import Checkbox from './ui/Checkbox.vue'
import UiButton from './ui/UiButton.vue'
import { computed, ref, watch } from 'vue'
import { ChevronDown, House, Layers, ListChecks } from '@lucide/vue'
import { request } from './api'
import { match, matchesItem, money, number } from './format'
import { useSession } from './session'
import type { Requirement } from './types'
import SelectBox from './ui/SelectBox.vue'
import { filterChecklist } from './tasks/engine'
import { useResource } from './useResource'
import { usePaging } from './ui/usePaging'
import EmptyState from './ui/EmptyState.vue'
import Heading from './ui/Heading.vue'
import Pager from './ui/Pager.vue'
import SearchBox from './ui/SearchBox.vue'
import Segments from './ui/Segments.vue'
import Stepper from './ui/Stepper.vue'
import StationLevels from './StationLevels.vue'

const filters = { '': '全部来源', task: '任务', hideout: '藏身处' }
const { catalog, mode, progress, setValue, busy } = useSession()
const query = ref('')
const filter = ref<keyof typeof filters>('')
const stage = ref('')
const stages = {
  '': '全部阶段',
  near: '当前及下一阶段',
  s0: '阶段 0（Lv1–4）',
  s1: '阶段 1（Lv5–16）',
  s2: '阶段 2（Lv17–32）',
  s3: '阶段 3（Lv33–42）',
  s4: '阶段 4（Lv45–55）',
  track: '专题线',
}
const nextHideoutOnly = ref(false)
const shortOnly = ref(true)
const expanded = ref('')
const levels = ref(false)
const items = computed(() => catalog.value!.items)
const {
  data: list,
  error,
  pending,
  reload,
} = useResource((signal) =>
  request<Requirement[]>('checklist?mode=' + mode + '&source=' + filter.value, { signal }),
)
watch([progress, catalog, filter], ([, , next], [, , previous]) => {
  if (next !== previous) list.value = undefined
  void reload()
})
watch([filter, stage, shortOnly, nextHideoutOnly], () => {
  expanded.value = ''
})
const rows = computed(() =>
  filterChecklist(
    list.value ?? [],
    filter.value === 'hideout' ? '' : stage.value,
    progress.value.profile?.level ?? 1,
    items.value,
    { nextHideoutOnly: filter.value !== 'task' && nextHideoutOnly.value, levels: progress.value.levels },
  )
    .filter(
      (r) =>
        (!shortOnly.value || r.shortage > 0 || expanded.value === r.id) &&
        (match(query.value, r.name) ||
          matchesItem(items.value[r.id], query.value) ||
          r.choices?.some((id) => matchesItem(items.value[id], query.value)) ||
          r.sources.some((s) => match(query.value, s.title, s.detail))),
    )
    .sort((a, b) => Number(b.shortage > 0) - Number(a.shortage > 0) || a.name.localeCompare(b.name, 'zh-CN')),
)
const shortages = computed(() => rows.value.filter((r) => r.shortage > 0))
const unknown = computed(() => shortages.value.filter((r) => r.estimate === null).length)
const estimate = computed(() =>
  unknown.value && unknown.value === shortages.value.length
    ? null
    : rows.value.reduce((total, r) => total + (r.estimate ?? 0), 0),
)
const { page, size, visible } = usePaging(rows, 40, [query, filter, stage, shortOnly, nextHideoutOnly])
function toggle(id: string) {
  expanded.value = expanded.value === id ? '' : id
}
</script>

<template>
  <Heading title="物品清单" :detail="rows.length + ' 种物品'">
    <UiButton @click="levels = true">
      <House :size="16" />
      设施等级
    </UiButton>
  </Heading>
  <div class="filters">
    <SearchBox v-model="query" class="filter-search" placeholder="搜索物品、任务或设施" />
    <Segments v-model="filter" :options="filters" label="清单来源" />
    <SelectBox
      v-if="filter !== 'hideout'"
      v-model="stage"
      label="清单阶段"
      class="max-w-full"
      :options="Object.entries(stages).map(([value, label]) => ({ value, label }))"
    />
    <Checkbox v-if="filter !== 'task'" class="check" v-model="nextHideoutOnly" label="仅看藏身处下一级" />
    <Checkbox class="check lg:ml-auto lt-sm:ml-auto" v-model="shortOnly" label="仅看缺口" />
  </div>
  <EmptyState v-if="error" :text="error"><UiButton @click="reload()">重试</UiButton></EmptyState>
  <EmptyState v-else-if="!list" loading text="正在整理需求…" />
  <template v-else>
    <div class="subtools">
      <span>缺少 {{ shortages.length }} 种</span>
      <span>
        已知价格估算
        <b class="digits text-amber">{{ money(estimate) }}</b>
        <template v-if="unknown">· {{ unknown }} 种未计价</template>
      </span>
    </div>
    <div class="data-table" :aria-busy="pending">
      <div class="check-grid row-head">
        <span class="text-left">物品与来源</span>
        <span>需求</span>
        <span class="text-center">已拥有</span>
        <span>缺口</span>
        <span>估算费用</span>
      </div>
      <article v-for="r in visible" :key="r.id" class="row">
        <div
          class="check-grid relative py-15px lg:py-13px lt-lg:gap-12px"
          :class="{ 'bg-[#242c2e]': expanded === r.id }"
        >
          <UiButton
            variant="raw"
            class="row-title group lt-md:col-span-full md:lt-lg:col-span-2 lt-lg:row-start-1 lt-lg:pr-24px"
            :aria-expanded="expanded === r.id"
            @click="toggle(r.id)"
          >
            <strong class="row-name group-hover:text-amber">
              <span v-if="r.fir" class="fir mr-6px">FIR</span>
              <span v-if="r.choices" class="badge mr-6px">任选</span>
              {{ r.name }}
            </strong>
            <small class="row-detail">
              {{ r.sources.length }} 条来源 ·
              {{ r.choices ? r.choices.length + ' 种可选物品' : items[r.id]?.shortEN || r.sources[0]?.title }}
            </small>
          </UiButton>
          <span class="numeric">
            <small class="numeric-label">需求</small>
            {{ number(r.required) }}
          </span>
          <Stepper
            inventory
            :value="r.owned"
            :label="r.name"
            :disabled="pending"
            class="lt-md:col-span-full lt-md:row-start-3 md:lt-lg:col-start-3 md:lt-lg:row-start-1 md:lt-lg:justify-self-end md:lt-lg:mr-27px lg:justify-self-center"
            @change="setValue('inventory', r.id, $event)"
          />
          <span class="numeric lt-lg:col-start-2" :class="r.shortage ? 'text-amber' : 'text-positive'">
            <small class="numeric-label">缺口</small>
            {{ number(r.shortage) }}
          </span>
          <span class="numeric lt-md:text-12px lt-xs:text-11px">
            <small class="numeric-label">估算费用</small>
            {{ money(r.estimate) }}
          </span>
          <UiButton
            variant="icon"
            class="lt-lg:absolute lt-lg:top-6px lt-lg:right-7px"
            :aria-label="r.name + '来源明细'"
            :aria-expanded="expanded === r.id"
            @click="toggle(r.id)"
          >
            <ChevronDown class="chev" :class="{ 'rotate-180 text-amber': expanded === r.id }" />
          </UiButton>
        </div>
        <div v-if="expanded === r.id" class="expanded">
          <div v-if="r.choices" class="mb-15px">
            <h2 class="expanded-title">以下物品任选，合计满足需求即可</h2>
            <p class="muted">{{ r.choices.map((id) => items[id]?.name || id).join(' / ') }}</p>
          </div>
          <div v-for="s in r.sources" :key="s.key" class="align-row border-t border-edge first:border-0">
            <Checkbox
              controlled
              :checked="s.done"
              :disabled="busy || pending"
              @toggle="setValue('done', s.key, Number(!s.done))"
              class="source-row align-row sm:gap-12px py-12px cursor-pointer flex-1 min-w-0 lt-sm:text-12px"
            >
              <component
                :is="s.kind === 'task' ? ListChecks : Layers"
                :size="15"
                class="text-muted lt-sm:hidden"
              />
              <span class="flex-1" :class="{ 'text-muted line-through': s.done }">
                {{ s.title }}
                <small class="block mt-4px">{{ s.detail }}</small>
              </span>
              <span v-if="s.fir" class="fir">FIR</span>
              <b class="digits whitespace-nowrap">× {{ number(s.count) }}</b>
            </Checkbox>
            <a
              v-if="s.kind === 'task'"
              class="action-link flex-none"
              :href="'#tasks?task=' + encodeURIComponent(s.id)"
              >查看任务</a
            >
          </div>
          <AddMemo v-if="!r.choices && items[r.id]" :item="items[r.id]" class="mt-10px" />
          <p class="muted mt-12px">勾选后该来源不再计入需求。FIR 表示需要战局中获得，估价仅供参考。</p>
        </div>
      </article>
      <EmptyState
        v-if="!rows.length"
        :text="shortOnly && !query ? '当前没有待补齐的物品' : '没有符合条件的结果'"
      />
    </div>
    <Pager v-model="page" :size="size" :total="rows.length" />
  </template>
  <StationLevels v-if="levels" @close="levels = false" />
</template>
