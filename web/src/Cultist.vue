<script setup lang="ts">
import UiButton from './ui/UiButton.vue'
import { computed, ref } from 'vue'
import { ArrowRight, Clock3, Shuffle } from '@lucide/vue'
import { request } from './api'
import { duration, match, matchesItem } from './format'
import { useSession } from './session'
import type { Recipe, RecipeItem } from './types'
import { useResource } from './useResource'
import EmptyState from './ui/EmptyState.vue'
import Heading from './ui/Heading.vue'
import SearchBox from './ui/SearchBox.vue'
import SelectBox from './ui/SelectBox.vue'
import RecipeList from './RecipeList.vue'

const { catalog } = useSession()
const query = ref('')
const minutes = ref('')
const { data, error, reload } = useResource(
  async (signal) => (await request<{ recipes: Recipe[] }>('recipes', { signal })).recipes,
)
const times = computed(() => [...new Set(data.value?.map((r) => r.durationMinutes))].sort((a, b) => a - b))
function matches(item: RecipeItem) {
  return (
    match(query.value, item.name, item.englishName) || matchesItem(catalog.value?.items[item.id], query.value)
  )
}
const results = computed(() =>
  data.value?.filter(
    (r) =>
      (!minutes.value || r.durationMinutes === +minutes.value) &&
      (match(
        query.value,
        r.title,
        r.restriction,
        r.durationMinutes + ' 分钟',
        duration(r.durationMinutes * 60),
      ) ||
        r.inputs.some(matches) ||
        r.rewardGroups.some((group) => group.items.some(matches))),
  ),
)
</script>

<template>
  <Heading title="邪教圈" :detail="results ? results.length + ' 条配方' : '读取内置配方'" />
  <div class="filters">
    <SearchBox v-model="query" class="filter-search" placeholder="搜索投入物或奖励" />
    <SelectBox
      v-model="minutes"
      class="filter-select"
      label="献祭时长"
      :options="[
        { value: '', label: '全部时长' },
        ...times.map((n) => ({ value: String(n), label: n + ' 分钟' })),
      ]"
    />
  </div>
  <EmptyState v-if="error" :text="error"><UiButton @click="reload()">重试</UiButton></EmptyState>
  <EmptyState v-else-if="!results" loading text="正在打开配方…" />
  <EmptyState v-else-if="!results.length" />
  <div v-else class="grid grid-cols-1 xl:grid-cols-2 gap-16px">
    <article
      v-for="(recipe, index) in results"
      :key="index"
      class="recipe surface p-14px sm:py-18px sm:px-20px"
    >
      <h2 class="sr-only">{{ recipe.title }}</h2>
      <header class="between min-h-23px pb-13px mb-14px border-b border-line">
        <span class="caption text-amber">
          <Clock3 :size="15" />
          {{ duration(recipe.durationMinutes * 60) }}
        </span>
        <span v-if="recipe.rewardGroups.some((g) => g.random)" class="badge">
          <Shuffle :size="12" />
          随机奖励
        </span>
      </header>
      <div
        class="grid items-start grid-cols-1 xs:grid-cols-[minmax(0,1fr)_13px_minmax(0,1fr)] sm:grid-cols-[minmax(0,1fr)_18px_minmax(0,1fr)] gap-5px xs:gap-10px sm:gap-15px"
      >
        <div>
          <h3 class="muted font-500 mb-8px">投入</h3>
          <RecipeList :items="recipe.inputs" />
        </div>
        <ArrowRight :size="17" class="lt-xs:hidden lt-sm:w-13px mt-31px text-amber" />
        <div>
          <h3 class="muted font-500 mb-8px">奖励</h3>
          <div
            v-for="(group, i) in recipe.rewardGroups"
            :key="i"
            :class="{ 'border-t border-dashed border-line pt-8px': i }"
          >
            <small v-if="group.random" class="block text-olive mb-6px">从本组随机获得</small>
            <RecipeList :items="group.items" />
          </div>
        </div>
      </div>
      <p v-if="recipe.restriction" class="mt-14px muted bg-well py-8px px-12px leading-[1.6] rounded-4px">
        {{ recipe.restriction }}
      </p>
    </article>
  </div>
</template>
