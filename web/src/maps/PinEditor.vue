<script setup lang="ts">
import TextArea from '../ui/TextArea.vue'
import TextInput from '../ui/TextInput.vue'
import UiButton from '../ui/UiButton.vue'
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
  if (busy.value) return
  if (!label.value.trim()) {
    error.value = '请输入标记名称'
    return
  }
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
    <form novalidate class="grid gap-20px pt-12px" @submit.prevent="save">
      <div class="caption">{{ caption }}</div>
      <label class="grid gap-8px text-13px">
        名称
        <TextInput
          variant="field"
          aria-label="名称"
          v-model="label"
          :maxlength="80"
          placeholder="例如，北侧入口"
        />
      </label>
      <label class="grid gap-8px text-13px">
        备注
        <TextArea
          aria-label="备注"
          v-model="note"
          class="field leading-[1.8] lt-md:text-16px lt-md:placeholder:text-13px"
          :maxlength="1000"
          :rows="5"
          placeholder="补充说明（选填）"
        />
      </label>
      <div class="flex gap-14px p-4px">
        <UiButton
          variant="raw"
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
        </UiButton>
      </div>
      <p v-if="error" role="alert" class="text-negative">{{ error }}</p>
      <UiButton variant="primary" type="submit" :disabled="busy">保存标记</UiButton>
    </form>
  </Drawer>
</template>
