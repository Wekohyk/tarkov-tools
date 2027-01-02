<script setup lang="ts">
import UiButton from './UiButton.vue'
import { RefreshCw } from '@lucide/vue'
import { useSession } from '../session'
import { cacheTime } from '../format'

const { catalog, pending, refresh } = useSession()
</script>

<template>
  <div class="align-row flex-wrap md:gap-14px">
    <span class="muted lt-sm:text-11px" role="status">
      {{
        pending ? '正在更新…' : catalog?.updatedAt ? '缓存于 ' + cacheTime(catalog.updatedAt) : '暂无行情缓存'
      }}
    </span>
    <UiButton class="min-h-35px text-12px lt-md:px-10px" :disabled="pending" @click="refresh">
      <RefreshCw :size="15" :class="{ 'animate-spin': pending }" />
      刷新
    </UiButton>
  </div>
</template>
