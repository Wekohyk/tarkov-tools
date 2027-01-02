<script setup lang="ts">
import UiButton from '../ui/UiButton.vue'
import { confirmDialog } from '../ui/confirm'
import { ChevronRight, Pencil, Trash2 } from '@lucide/vue'
import { useSession } from '../session'
import type { Marker, Pin } from '../types'
import Drawer from '../ui/Drawer.vue'
import { categories, faction } from './categories'

defineProps<{ items: Marker[] }>()
const emit = defineEmits<{ close: []; edit: [pin: Pin] }>()
const { busy, mutate } = useSession()
async function remove(pin: Pin) {
  if (
    (await confirmDialog({
      title: '删除地图标记',
      message: '删除这条地图标记？',
      danger: true,
      confirmText: '删除',
    })) &&
    (await mutate('pins/' + encodeURIComponent(pin.id), 'DELETE'))
  )
    emit('close')
}
</script>

<template>
  <Drawer :title="items.length > 1 ? '附近点位 · ' + items.length : '点位详情'" @close="emit('close')">
    <article v-for="(m, i) in items" :key="i" class="py-18px border-b border-line">
      <div class="caption">
        <component
          :is="categories[m.type].icon"
          :color="m.pin?.color ?? categories[m.type].color"
          :size="17"
        />
        {{ categories[m.type].label }}
        <span v-if="m.faction" class="badge">{{ faction(m.faction) }}</span>
      </div>
      <h2 class="mt-12px mb-6px">{{ m.label }}</h2>
      <p class="whitespace-pre-wrap text-[#bdc9c7]">{{ m.detail || '未填写备注' }}</p>
      <a v-if="m.taskId" class="action-link mt-14px" :href="'#tasks?task=' + encodeURIComponent(m.taskId)">
        查看任务
        <ChevronRight :size="14" />
      </a>
      <div v-if="m.pin" class="align-row mt-14px flex-wrap">
        <UiButton :disabled="busy" @click="emit('edit', m.pin)">
          <Pencil :size="15" />
          编辑标记
        </UiButton>
        <UiButton variant="danger" :disabled="busy" @click="remove(m.pin)">
          <Trash2 :size="15" />
          删除标记
        </UiButton>
      </div>
    </article>
  </Drawer>
</template>
