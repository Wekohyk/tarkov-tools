<script setup lang="ts">
import UiButton from './UiButton.vue'
import { BookmarkPlus } from '@lucide/vue'
import { useSession } from '../session'
import type { Item } from '../types'

const props = defineProps<{ item: Item }>()
const { saveMemoItem, busy, notify } = useSession()
async function add() {
  const { id, short } = props.item
  if (await saveMemoItem(id, 1, true)) notify(short + ' 已加入备忘录')
}
</script>

<template>
  <UiButton class="mt-16px min-h-33px text-12px" :disabled="busy" @click="add">
    <BookmarkPlus :size="15" />
    加入备忘录
  </UiButton>
</template>
