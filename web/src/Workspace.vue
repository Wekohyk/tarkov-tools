<script setup lang="ts">
import { computed, onScopeDispose, ref, watchEffect } from 'vue'
import {
  BookOpen,
  ChartNoAxesCombined,
  ClipboardCheck,
  Ellipsis,
  Flame,
  Hammer,
  ListChecks,
  Map as MapIcon,
  NotebookPen,
  RefreshCw,
  Settings,
  TriangleAlert,
  X,
} from '@lucide/vue'
import { modes, type Config, type Mode, type Page, type Progress } from './types'
import { cacheTime } from './format'
import { provideSession } from './session'
import Brand from './ui/Brand.vue'
import CacheControl from './ui/CacheControl.vue'
import Drawer from './ui/Drawer.vue'
import EmptyState from './ui/EmptyState.vue'
import Segments from './ui/Segments.vue'
import MapPage from './maps/MapPage.vue'
import Market from './Market.vue'
import Tasks from './tasks/Tasks.vue'
import Checklist from './Checklist.vue'
import Hideout from './Hideout.vue'
import Cultist from './Cultist.vue'
import Memo from './Memo.vue'
import SettingsPage from './SettingsPage.vue'

const props = defineProps<{ mode: Mode; config: Config; initial: Progress }>()
const emit = defineEmits<{ lock: []; reload: [] }>()
const { catalog, busy, pending, refresh, issues, changeMode, toast, notify, mapSettings } = provideSession({
  ...props,
  lock: () => emit('lock'),
  reload: () => emit('reload'),
})
const { saveError, saveSettings } = mapSettings
const pages = {
  maps: { label: '地图', icon: MapIcon, view: MapPage },
  market: { label: '市场', icon: ChartNoAxesCombined, view: Market },
  tasks: { label: '任务', icon: ClipboardCheck, view: Tasks },
  checklist: { label: '清单', icon: ListChecks, view: Checklist },
  hideout: { label: '藏身处利润', icon: Hammer, view: Hideout },
  cultist: { label: '邪教圈', icon: Flame, view: Cultist },
  memo: { label: '备忘录', icon: NotebookPen, view: Memo },
  settings: { label: '设置与数据', icon: Settings, view: SettingsPage },
}
const keys = Object.keys(pages) as Page[]
const more = ref(false)
const hash = ref(location.hash)
const page = computed(() => keys.find((k) => k === hash.value.slice(1).split('?')[0]) ?? 'maps')
const required: Partial<Record<Page, string>> = { market: 'items', tasks: 'tasks', hideout: 'crafts' }
const missing = computed(() => {
  const name = required[page.value]
  const key = props.mode + '/' + name
  return name && catalog.value?.missing.includes(key) ? key : ''
})
const available = computed(
  () => ['memo', 'cultist', 'settings'].includes(page.value) || (catalog.value && !missing.value),
)
function navigate() {
  hash.value = location.hash
  more.value = false
}
window.addEventListener('hashchange', navigate)
onScopeDispose(() => window.removeEventListener('hashchange', navigate))
watchEffect(() => {
  document.title = pages[page.value].label + ' · 塔科夫工具箱'
})
</script>

<template>
  <div class="shell h-dvh flex flex-col overflow-hidden">
    <header
      class="topbar flex items-center flex-none z-5 border-b border-line bg-[#161b1d] h-53px sm:h-56px lg:h-64px full:h-72px compact:h-54px px-10px xs:px-14px sm:px-20px wide:px-[clamp(18px,2.2vw,38px)] gap-8px sm:gap-22px wide:gap-[clamp(16px,2.8vw,50px)]"
    >
      <Brand />
      <nav
        aria-label="主导航"
        class="hidden lg:flex self-stretch gap-20px xl:gap-17px wide:gap-[clamp(8px,1.7vw,30px)]"
      >
        <a
          v-for="k in keys"
          :key="k"
          :href="'#' + k"
          :title="pages[k].label"
          :aria-current="page === k ? 'page' : undefined"
          class="nav-link gap-6px wide:gap-8px text-13px wide:text-14px full:text-15px"
          :class="{ 'text-amber': page === k }"
        >
          <component :is="pages[k].icon" :size="17" class="lt-xl:hidden" />
          {{ pages[k].label }}
          <span v-if="page === k" class="absolute inset-x-0 bottom-0 h-3px bg-amber rounded-t-2px" />
        </a>
      </nav>
      <div class="ml-auto align-row">
        <button
          v-if="!['market', 'hideout', 'settings'].includes(page)"
          class="icon-btn hidden wide:flex"
          :title="
            catalog?.updatedAt ? '刷新公开资料 · 缓存于 ' + cacheTime(catalog.updatedAt) : '刷新公开资料'
          "
          :disabled="pending"
          aria-label="刷新公开资料"
          @click="refresh"
        >
          <RefreshCw :size="15" :class="{ 'animate-spin': pending }" />
        </button>
        <Segments
          label="数据模式"
          compact
          :disabled="busy"
          :options="modes"
          :model-value="mode"
          @update:model-value="changeMode"
        />
      </div>
    </header>
    <div
      v-if="issues"
      role="status"
      class="align-row px-16px py-7px justify-center text-center text-12px bg-[#3a3124] text-[#f0c584] [overflow-wrap:anywhere]"
    >
      <TriangleAlert :size="14" />
      {{ issues }}
      <button class="flex-none underline" :disabled="pending" @click="refresh">重试</button>
    </div>
    <div
      v-if="saveError"
      role="alert"
      class="align-row px-16px py-7px justify-center text-center text-12px bg-[#3a3124] text-[#f0c584] [overflow-wrap:anywhere]"
    >
      <TriangleAlert :size="14" />
      地图设置未保存。{{ saveError }}
      <button class="flex-none underline" @click="saveSettings">重试</button>
    </div>
    <MapPage v-if="page === 'maps'" :key="hash" />
    <main
      v-else
      :key="hash"
      class="page flex-1 min-h-0 overflow-auto lg:[scrollbar-gutter:stable] bg-[linear-gradient(155deg,#181e2060,transparent_45%)]"
    >
      <div
        class="max-w-1490px mx-auto px-15px pt-21px pb-40px md:px-19px md:pt-32px md:pb-60px xl:px-26px wide:px-[clamp(22px,4.2vw,72px)] animate-appear"
      >
        <component :is="pages[page].view" v-if="available" />
        <EmptyState
          v-else
          :loading="pending"
          :text="pending ? '正在读取公开资料…' : catalog?.issues?.[missing] || issues || '暂时无法载入资料'"
        >
          <button v-if="!pending" class="btn" @click="refresh">重新载入</button>
        </EmptyState>
      </div>
    </main>
    <nav
      aria-label="移动导航"
      class="flex lg:hidden flex-none justify-evenly p-6px pb-[calc(6px+env(safe-area-inset-bottom))] bg-rail border-t border-line z-4"
    >
      <a
        v-for="k in keys.slice(0, 4)"
        :key="k"
        :href="'#' + k"
        :aria-current="page === k ? 'page' : undefined"
        class="bottom-nav-link"
        :class="{ 'text-amber': page === k }"
      >
        <component :is="pages[k].icon" :size="19" />
        {{ pages[k].label }}
      </a>
      <button
        class="bottom-nav-link"
        :class="{ 'text-amber': keys.indexOf(page) >= 4 }"
        :aria-current="keys.indexOf(page) >= 4 ? 'page' : undefined"
        @click="more = true"
      >
        <Ellipsis :size="19" />
        更多
      </button>
    </nav>
    <Drawer v-if="more" title="更多工具" @close="more = false">
      <nav class="flex flex-col mb-22px">
        <a
          v-for="k in keys.slice(4)"
          :key="k"
          :href="'#' + k"
          class="nav-link justify-start py-17px px-2px gap-14px text-15px border-b border-line"
          :aria-current="page === k ? 'page' : undefined"
          :class="{ 'text-amber': page === k }"
          @click="more = false"
        >
          <component :is="pages[k].icon" :size="17" />
          {{ pages[k].label }}
        </a>
      </nav>
      <CacheControl class="justify-between mb-16px" />
      <div class="caption">
        <BookOpen :size="16" />
        独立资料手册 · 手动记录
      </div>
    </Drawer>
    <div
      v-if="toast"
      role="status"
      class="align-row fixed z-20 bottom-[calc(80px+env(safe-area-inset-bottom))] lg:bottom-28px left-1/2 -translate-x-1/2 max-w-90vw w-max [overflow-wrap:anywhere] bg-raised border border-[#546162] rounded-6px shadow-[0_6px_30px_#0006] py-12px px-18px gap-15px lt-md:text-13px"
    >
      {{ toast }}
      <button aria-label="关闭提示" class="text-muted" @click="notify('')"><X :size="15" /></button>
    </div>
  </div>
</template>
