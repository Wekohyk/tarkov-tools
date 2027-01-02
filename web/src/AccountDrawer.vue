<script setup lang="ts">
import { computed } from 'vue'
import { Map as MapIcon, ClipboardCheck, FileText, Package, ArrowRight } from '@lucide/vue'
import { isCloudD1 } from './api'
import { relativeTime } from './device'
import { useSession } from './session'
import { modes, pageLabels, type Mode } from './types'
import Drawer from './ui/Drawer.vue'
import DetailSection from './ui/DetailSection.vue'
import UiButton from './ui/UiButton.vue'
import EmptyState from './ui/EmptyState.vue'

const {
  accountDrawerOpen,
  accountEnabled,
  isLoggedIn,
  currentUser,
  lastSyncedAt,
  syncAccount,
  busy,
  openAuthModal,
  logoutAccount,
  mapSettings,
  mode,
  changeMode,
  config,
} = useSession()
const icons = { page: FileText, map: MapIcon, task: ClipboardCheck, item: Package }
const last = computed(() => mapSettings.settings.value.lastActivity)
const records = computed(() => mapSettings.settings.value.recentRecords ?? [])
const label = computed(() => {
  const entry = last.value
  return (
    entry?.taskName ||
    config.maps.find((m) => m.id === entry?.mapId)?.name ||
    records.value.find((r) => r.hash === entry?.hash)?.label ||
    (entry?.page && pageLabels[entry.page]) ||
    '上次查看'
  )
})
function jump(hash: string, next?: Mode) {
  if (!hash.startsWith('#') || busy.value) return
  accountDrawerOpen.value = false
  if (next && next !== mode) void changeMode(next, hash)
  else location.hash = hash
}
</script>

<template>
  <Drawer title="账号与上次记录" @close="accountDrawerOpen = false">
    <DetailSection title="账号状态">
      <template v-if="isLoggedIn">
        <strong>{{ currentUser?.displayName }}</strong>
        <span class="text-muted">@{{ currentUser?.username }}</span>
        <div class="between mt-12px flex-wrap">
          <div>
            <span class="badge">{{ isCloudD1 ? 'Cloudflare D1 云端同步' : 'Go 服务同步' }}</span>
            <p class="caption mt-6px">上次同步 · {{ relativeTime(lastSyncedAt) }}</p>
          </div>
          <UiButton :disabled="busy" @click="syncAccount()">立即同步</UiButton>
        </div>
      </template>
      <template v-else-if="accountEnabled">
        <p class="panel-text">登录后可在不同设备同步进度与上次记录。</p>
        <div class="align-row">
          <UiButton variant="primary" @click="openAuthModal()">登录账号</UiButton
          ><UiButton @click="openAuthModal('register')">注册新账号</UiButton>
        </div>
      </template>
      <p v-else class="panel-text">
        记录仅保存在当前浏览器。部署 Go 服务或 Cloudflare D1 后可登录账号，在不同设备间同步。
      </p>
    </DetailSection>
    <DetailSection title="上次记录">
      <template v-if="last">
        <div class="align-row">
          <span class="badge">{{ modes[last.mode ?? mode] }}</span
          ><strong>{{ label }}</strong>
        </div>
        <p class="caption my-10px">{{ last.device || '未知设备' }} · {{ relativeTime(last.at) }}</p>
        <UiButton
          variant="primary"
          class="w-full"
          :disabled="busy"
          @click="jump(last.hash || '#' + (last.page || 'maps'), last.mode)"
          >继续上次查看 <ArrowRight :size="16"
        /></UiButton>
      </template>
      <EmptyState v-else class="!py-16px" text="还没有上次记录" />
    </DetailSection>
    <DetailSection title="最近记录">
      <UiButton
        v-for="record in records"
        :key="record.kind + ':' + record.id"
        variant="raw"
        class="align-row w-full py-12px border-b border-edge text-left hover:text-amber"
        :disabled="busy"
        @click="jump(record.hash, record.mode)"
      >
        <component :is="icons[record.kind]" :size="17" class="text-amber flex-none" />
        <span class="flex-1 min-w-0"
          >{{ record.label }} <span class="text-muted text-12px">{{ record.sublabel }}</span>
          <span class="caption mt-5px"
            >{{ record.device || '未知设备' }} · {{ relativeTime(record.at) }}</span
          ></span
        >
        <span class="badge">{{ modes[record.mode ?? mode] }}</span>
      </UiButton>
      <EmptyState v-if="!records.length" class="!py-16px" text="暂无最近记录" />
    </DetailSection>
    <DetailSection v-if="isLoggedIn" title="快捷操作">
      <div class="align-row flex-wrap">
        <UiButton :disabled="busy" @click="jump('#settings')">账号与设备管理</UiButton
        ><UiButton variant="danger" :disabled="busy" @click="logoutAccount">退出账号</UiButton>
      </div>
    </DetailSection>
  </Drawer>
</template>
