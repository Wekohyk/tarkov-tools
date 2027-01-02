<script setup lang="ts">
import AccountDrawer from './AccountDrawer.vue'
import AuthModal from './AuthModal.vue'
import Toast from './ui/Toast.vue'
import Tooltip from './ui/Tooltip.vue'
import UiButton from './ui/UiButton.vue'
import { computed, onScopeDispose, ref, watch, watchEffect } from 'vue'
import {
  History,
  LogIn,
  User,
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
} from '@lucide/vue'
import { modes, pageLabels, type Config, type Mode, type Page, type Progress } from './types'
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

const props = defineProps<{ mode: Mode; config: Config; initial: Progress; notice?: string }>()
const emit = defineEmits<{ lock: []; reload: [notice?: string] }>()
const {
  accountEnabled,
  isLoggedIn,
  currentUser,
  openAuthModal,
  openAccountDrawer,
  accountDrawerOpen,
  authModalOpen,
  recordActivity,
  catalog,
  busy,
  pending,
  refresh,
  issues,
  changeMode,
  toast,
  notify,
  mapSettings,
} = provideSession({
  ...props,
  lock: () => emit('lock'),
  reload: (notice) => emit('reload', notice),
})
if (props.notice) notify(props.notice)
const { settings, saveError, saveSettings } = mapSettings
const pages = {
  maps: { label: pageLabels.maps, icon: MapIcon, view: MapPage },
  market: { label: pageLabels.market, icon: ChartNoAxesCombined, view: Market },
  tasks: { label: pageLabels.tasks, icon: ClipboardCheck, view: Tasks },
  checklist: { label: pageLabels.checklist, icon: ListChecks, view: Checklist },
  hideout: { label: pageLabels.hideout, icon: Hammer, view: Hideout },
  cultist: { label: pageLabels.cultist, icon: Flame, view: Cultist },
  memo: { label: pageLabels.memo, icon: NotebookPen, view: Memo },
  settings: { label: pageLabels.settings, icon: Settings, view: SettingsPage },
}
const keys = Object.keys(pages) as Page[]
const more = ref(false)
const hash = ref(location.hash)
const target = props.initial.settings.lastHash
function validHash(value: string) {
  return value.length <= 300 && value.startsWith('#') && Object.hasOwn(pages, value.slice(1).split('?')[0])
}
if ((!hash.value || hash.value === '#') && target && validHash(target)) {
  hash.value = target
  history.replaceState(null, '', target)
}
const routeKey = ref(0)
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
function openMobileAccount() {
  more.value = false
  openAccountDrawer()
}
function navigate() {
  routeKey.value++
  hash.value = location.hash
  more.value = false
}
watch(page, (id) => {
  recordActivity({
    kind: 'page',
    id,
    label: pages[id].label,
    hash: validHash(location.hash) ? location.hash : '#' + id,
    page: id,
  })
})
window.addEventListener('hashchange', navigate)
onScopeDispose(() => window.removeEventListener('hashchange', navigate))
watchEffect(() => {
  document.title = pages[page.value].label + ' · 塔科夫工具箱'
})
</script>

<template>
  <div class="shell h-dvh flex flex-col overflow-hidden">
    <header
      class="topbar flex items-center flex-none z-5 border-b border-line bg-[#161b1d] h-53px sm:h-56px lg:h-64px full:h-72px compact:h-54px px-10px xs:px-14px sm:px-20px wide:px-[clamp(18px,2.2vw,38px)] gap-8px sm:gap-14px wide:gap-[clamp(16px,2.8vw,50px)]"
    >
      <Brand class="lt-xs:!text-0 lt-xs:!gap-0" />
      <nav
        aria-label="主导航"
        class="hidden lg:flex self-stretch gap-12px xl:gap-17px wide:gap-[clamp(8px,1.7vw,30px)]"
      >
        <Tooltip v-for="k in keys" :key="k" :text="pages[k].label"
          ><a
            :href="'#' + k"
            :aria-current="page === k ? 'page' : undefined"
            class="nav-link gap-6px wide:gap-8px text-13px wide:text-14px full:text-15px"
            :class="{ 'text-amber': page === k }"
          >
            <component :is="pages[k].icon" :size="17" class="lt-xl:hidden" />
            {{ pages[k].label }}
            <span v-if="page === k" class="absolute inset-x-0 bottom-0 h-3px bg-amber rounded-t-2px" /> </a
        ></Tooltip>
      </nav>
      <div class="ml-auto align-row">
        <UiButton
          variant="icon"
          v-if="!['market', 'hideout', 'settings'].includes(page)"
          class="hidden wide:flex"
          :tooltip="
            catalog?.updatedAt ? '刷新公开资料 · 缓存于 ' + cacheTime(catalog.updatedAt) : '刷新公开资料'
          "
          :disabled="pending"
          aria-label="刷新公开资料"
          @click="refresh"
        >
          <RefreshCw :size="15" :class="{ 'animate-spin': pending }" />
        </UiButton>
        <Segments
          label="数据模式"
          compact
          :disabled="busy"
          :options="modes"
          :model-value="mode"
          @update:model-value="changeMode"
        />
        <UiButton
          v-if="isLoggedIn"
          tooltip="账号与上次记录"
          aria-label="账号与上次记录"
          class="!min-h-30px !px-8px !py-4px"
          @click="openAccountDrawer"
        >
          <User :size="15" /><span class="hidden sm:block lg:lt-wide:hidden truncate max-w-84px">{{
            currentUser?.displayName
          }}</span
          ><span class="size-5px rounded-full bg-amber" />
        </UiButton>
        <template v-else>
          <UiButton
            v-if="accountEnabled"
            variant="primary"
            class="!min-h-30px !px-8px !py-4px"
            @click="openAuthModal()"
            ><LogIn :size="15" class="lt-sm:hidden" />登录</UiButton
          >
          <UiButton
            v-if="!accountEnabled || settings.recentRecords?.length"
            variant="icon"
            tooltip="上次记录"
            aria-label="上次记录"
            @click="openAccountDrawer"
            ><History :size="17"
          /></UiButton>
        </template>
      </div>
    </header>
    <div
      v-if="issues"
      role="status"
      class="align-row px-16px py-7px justify-center text-center text-12px bg-[#3a3124] text-[#f0c584] [overflow-wrap:anywhere]"
    >
      <TriangleAlert :size="14" />
      {{ issues }}
      <UiButton variant="raw" class="flex-none underline" :disabled="pending" @click="refresh">重试</UiButton>
    </div>
    <div
      v-if="saveError"
      role="alert"
      class="align-row px-16px py-7px justify-center text-center text-12px bg-[#3a3124] text-[#f0c584] [overflow-wrap:anywhere]"
    >
      <TriangleAlert :size="14" />
      设置未保存。{{ saveError }}
      <UiButton variant="raw" class="flex-none underline" @click="saveSettings">重试</UiButton>
    </div>
    <MapPage v-if="page === 'maps'" :key="routeKey" />
    <main
      v-else
      :key="routeKey"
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
          <UiButton v-if="!pending" @click="refresh">重新载入</UiButton>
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
      <UiButton
        variant="raw"
        class="bottom-nav-link"
        :class="{ 'text-amber': keys.indexOf(page) >= 4 }"
        :aria-current="keys.indexOf(page) >= 4 ? 'page' : undefined"
        @click="more = true"
      >
        <Ellipsis :size="19" />
        更多
      </UiButton>
    </nav>
    <Drawer v-if="more" title="更多工具" @close="more = false">
      <UiButton
        class="w-full mt-10px"
        @click="openMobileAccount"
        ><User :size="16" />{{
          isLoggedIn
            ? currentUser?.displayName + ' · 账号与上次记录'
            : accountEnabled
              ? '登录 / 同步'
              : '查看上次记录'
        }}</UiButton
      >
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
    <AuthModal v-if="authModalOpen" />
    <AccountDrawer v-if="accountDrawerOpen" />
    <Toast :toast="toast" @close="notify('')" />
  </div>
</template>
