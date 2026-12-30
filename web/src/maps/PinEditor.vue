<script setup lang="ts">
import { ref } from 'vue'
import { Check } from '@lucide/vue'
import { useSession } from '../session'
import type { Pin } from '../types'
import Drawer from '../ui/Drawer.vue'

export type PinDraft = Pick<Pin, 'mapId' | 'mapStyle' | 'layerId' | 'u' | 'v'> & { original?: Pin }
const props = defineProps<{ draft: PinDraft; caption: string }>()
const emit = defineEmits<{ close: []; saved: [] }>()
const { mutate, busy, notify, toast } = useSession()
const colors = ['#efca83', '#94d5a3', '#7dbcea', '#df9df4', '#fd876b']
const { original, ...location } = props.draft
const label = ref(original?.label ?? '')
const note = ref(original?.note ?? '')
const color = ref(original?.color ?? colors[0])
const error = ref('')

async function save() {
  if (busy.value || !label.value.trim()) return
  const details = { label: label.value.trim(), note: note.value, color: color.value }
  const ok = original
    ? await mutate('pins/' + encodeURIComponent(original.id), 'PUT', details)
    : await mutate('pins', 'POST', { ...location, ...details })
  if (ok) {
    emit('saved')
    notify('标记已保存')
  } else error.value = toast.value
}
</script>

<template>
  <Drawer :title="original ? '编辑地图标记' : '添加地图标记'" @close="emit('close')">
    <form class="grid gap-20px pt-12px" @submit.prevent="save">
      <div class="caption">{{ caption }}</div>
      <label class="grid gap-8px text-13px">
        名称
        <input
          v-model="label"
          class="field lt-md:text-16px lt-md:placeholder:text-13px"
          required
          maxlength="80"
          placeholder="例如，北侧入口"
        />
      </label>
      <label class="grid gap-8px text-13px">
        备注
        <textarea
          v-model="note"
          class="field leading-[1.8] lt-md:text-16px lt-md:placeholder:text-13px"
          maxlength="1000"
          rows="5"
          placeholder="补充说明（选填）"
        />
      </label>
      <div class="flex gap-14px p-4px">
        <button
          v-for="(value, i) in colors"
          :key="value"
          :aria-label="'标记颜色 ' + (i + 1)"
          :aria-pressed="color === value"
          type="button"
          class="size-24px rounded-full grid place-items-center text-well"
          :style="{ backgroundColor: value }"
          @click="color = value"
        >
          <Check v-if="color === value" :size="16" />
        </button>
      </div>
      <p v-if="error" role="alert" class="text-negative">{{ error }}</p>
      <button class="btn-primary" :disabled="busy || !label.trim()">保存标记</button>
    </form>
  </Drawer>
</template>
