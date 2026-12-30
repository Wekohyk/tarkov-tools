<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArrowUpRight, GitFork, List } from '@lucide/vue'
import { match } from '../format'
import { useSession } from '../session'
import type { Task } from '../types'
import Heading from '../ui/Heading.vue'
import SearchBox from '../ui/SearchBox.vue'
import SelectBox from '../ui/SelectBox.vue'
import EmptyState from '../ui/EmptyState.vue'
import Pager from '../ui/Pager.vue'
import { usePaging } from '../ui/usePaging'
import { followUps, labels, names } from './tasks'
import TaskTreeNode from './TaskTreeNode.vue'
import TaskDrawer from './TaskDrawer.vue'
import TaskStatus from './TaskStatus.vue'

const { catalog, progress } = useSession()
const query = ref('')
const trader = ref('')
const map = ref('')
const status = ref('')
const auto = ref(localStorage.getItem('complete-prerequisites') === 'true')
watch(auto, (value) => localStorage.setItem('complete-prerequisites', String(value)), { flush: 'sync' })
const tree = ref(false)
const focus = ref('')
const detail = ref(new URLSearchParams(location.hash.split('?')[1]).get('task') ?? '')
const tasks = computed(() => catalog.value!.tasks)
const selected = computed(() =>
  Object.hasOwn(tasks.value, detail.value) ? tasks.value[detail.value] : undefined,
)
const all = computed(() =>
  Object.values(tasks.value).sort((a, b) => a.level - b.level || a.name.localeCompare(b.name, 'zh-CN')),
)
const traders = computed(() => names(all.value.map((t) => t.trader)))
const maps = computed(() => names(all.value.flatMap((t) => t.maps)))
const filtered = computed(() =>
  all.value.filter(
    (t) =>
      (!trader.value || trader.value === t.trader.id) &&
      (!map.value || t.maps.some((m) => m.id === map.value)) &&
      (!status.value || +status.value === (progress.value.tasks[t.id] || 0)) &&
      (match(query.value, t.name, t.english, t.trader.name, t.trader.english) ||
        t.maps.some((m) => match(query.value, m.name, m.english)) ||
        t.objectives.some((o) => match(query.value, o.description, o.english))),
  ),
)
const count = computed(() => all.value.filter((t) => progress.value.tasks[t.id] === 2).length)
const { page, size, visible } = usePaging(filtered, 40, [query, trader, map, status])
const current = computed(
  () =>
    filtered.value.find((t) => t.id === focus.value) ??
    filtered.value.find((t) => t.prerequisites.length) ??
    filtered.value[0],
)
const next = computed(() => followUps(all.value, current.value.id))
function close() {
  detail.value = ''
  if (location.hash.includes('?')) history.replaceState(null, '', '#tasks')
}
function viewTree(task: Task) {
  query.value = trader.value = map.value = status.value = ''
  focus.value = task.id
  tree.value = true
  close()
  document.querySelector('.page')?.scrollTo({ top: 0 })
}
</script>

<template>
  <Heading title="任务" :detail="count + ' / ' + all.length + ' 已完成'">
    <div class="segments" role="group" aria-label="任务视图">
      <button class="segment" :class="{ 'segment-on': !tree }" :aria-pressed="!tree" @click="tree = false">
        <List :size="15" />
        列表
      </button>
      <button class="segment" :class="{ 'segment-on': tree }" :aria-pressed="tree" @click="tree = true">
        <GitFork :size="15" />
        任务树
      </button>
    </div>
  </Heading>
  <div class="filters">
    <SearchBox v-model="query" class="filter-search" placeholder="搜索任务、目标或商人" />
    <SelectBox v-model="trader" class="filter-select" label="筛选商人">
      <option value="">全部商人</option>
      <option v-for="t in traders" :key="t.id" :value="t.id">{{ t.name }}</option>
    </SelectBox>
    <SelectBox v-model="map" class="filter-select" label="筛选地图">
      <option value="">全部地图</option>
      <option v-for="m in maps" :key="m.id" :value="m.id">{{ m.name }}</option>
    </SelectBox>
    <SelectBox v-model="status" class="filter-select" label="筛选状态">
      <option value="">全部状态</option>
      <option v-for="(label, i) in labels" :key="label" :value="String(i)">{{ label }}</option>
    </SelectBox>
  </div>
  <div class="subtools">
    <span>匹配 {{ filtered.length }} 项</span>
    <label class="check">
      <input v-model="auto" type="checkbox" />
      自动补全前置任务
    </label>
  </div>
  <EmptyState v-if="!filtered.length" />
  <section v-else-if="tree" class="surface p-14px md:p-24px">
    <div class="between">
      <h2 class="section-name">前置任务树</h2>
      <SelectBox
        class="max-w-60%"
        label="选择起点任务"
        :model-value="current.id"
        @update:model-value="focus = $event"
      >
        <option v-for="t in filtered" :key="t.id" :value="t.id">{{ t.name }}</option>
      </SelectBox>
    </div>
    <ul class="max-w-full overflow-x-auto pt-12px pb-18px list-none">
      <TaskTreeNode :key="current.id" :task="current" @detail="detail = $event" @choose="viewTree" />
    </ul>
    <p v-if="!current.prerequisites.length" class="muted">此任务没有前置任务。</p>
    <h2 class="text-14px mt-24px mb-12px">后续任务</h2>
    <div class="flex flex-wrap gap-8px">
      <button
        v-for="task in next"
        :key="task.id"
        class="btn max-w-full whitespace-normal [overflow-wrap:anywhere]"
        @click="viewTree(task)"
      >
        {{ task.name }}
        <ArrowUpRight :size="14" />
      </button>
      <span v-if="!next.length" class="muted">暂无后续任务</span>
    </div>
  </section>
  <template v-else>
    <div class="data-table">
      <div class="task-grid row-head">
        <span>任务名称</span>
        <span>商人</span>
        <span>地图</span>
        <span>等级</span>
        <span>前置</span>
        <span class="text-center">状态</span>
      </div>
      <article
        v-for="task in visible"
        :key="task.id"
        class="task-grid row py-12px lt-lg:px-15px lt-md:gap-9px"
      >
        <button
          class="task-link group grid items-center text-left text-12px text-muted gap-y-6px gap-x-12px grid-cols-[auto_minmax(0,1fr)] lg:gap-10px wide:gap-14px lg:col-span-4 lg:grid-cols-[subgrid] lg:text-13px lg:text-[#bfcbc9]"
          @click="detail = task.id"
        >
          <span class="row-title lt-lg:col-span-full text-ink">
            <strong class="row-name group-hover:text-amber">{{ task.name }}</strong>
            <small class="row-detail">{{ task.english }}</small>
          </span>
          <span>{{ task.trader.name }}</span>
          <span class="truncate" :title="task.maps.map((m) => m.name).join('、')">
            {{ task.maps.map((m) => m.name).join('、') || '不限' }}
          </span>
          <span class="lt-lg:hidden">{{ task.level > 0 ? 'Lv. ' + task.level : '—' }}</span>
        </button>
        <button
          class="link lt-lg:justify-center lt-lg:min-h-36px"
          :aria-label="'查看' + task.name + '任务树'"
          @click="viewTree(task)"
        >
          <GitFork :size="14" />
          {{ task.prerequisites.length }}
        </button>
        <TaskStatus :task="task" />
      </article>
    </div>
    <Pager v-model="page" :total="filtered.length" :size="size" />
  </template>
  <TaskDrawer
    v-if="selected"
    :key="selected.id"
    :task="selected"
    :all="all"
    @close="close"
    @choose="detail = $event"
    @tree="viewTree(selected)"
  />
</template>
