<script setup lang="ts">
import UiButton from '../ui/UiButton.vue'
import { computed, ref } from 'vue'
import { Circle, CircleCheck, CircleDot, CircleX } from '@lucide/vue'
import { useSession } from '../session'
import type { Task } from '../types'
import { labels } from './tasks'

import Drawer from '../ui/Drawer.vue'
const confirming = ref(false)
const props = defineProps<{ task: Task; targets: Task[]; full?: boolean }>()
const icons = [Circle, CircleDot, CircleCheck, CircleX]
const tones = [
  'text-[#a7b5b5] bg-raised border-[#364043]',
  'text-amber bg-[#342e24] border-[#514533]',
  'text-positive bg-[#223229] border-[#355240]',
  'text-negative bg-[#342824] border-[#623d36]',
]
const { progress, busy, setTaskStatus, notify } = useSession()
const state = computed(() => progress.value.tasks[props.task.id] || 0)
const next = computed(() => (state.value >= 2 ? 0 : state.value + 1))
async function set(value: number, failMutex?: boolean) {
  if (value === state.value) return
  if (value === 2 && props.targets.length && failMutex === undefined) {
    confirming.value = true
    return
  }
  confirming.value = false
  const auto = localStorage.getItem('complete-prerequisites') === 'true'
  if (await setTaskStatus(props.task.id, value, { auto, failMutex }))
    notify(props.task.name + ' · ' + labels[value])
}
</script>

<template>
  <div v-if="full" class="segments flex-wrap mt-20px" role="group" aria-label="任务状态">
    <UiButton
      variant="raw"
      v-for="(label, i) in labels"
      :key="label"
      :aria-pressed="state === i"
      class="segment lt-xs:px-7px"
      :class="{ 'segment-on': state === i }"
      :disabled="busy"
      @click="set(i)"
    >
      {{ label }}
    </UiButton>
  </div>
  <UiButton
    variant="raw"
    v-else
    class="status align-row justify-center whitespace-nowrap text-12px border rounded-4px min-h-31px py-5px px-6px md:px-10px gap-5px md:gap-6px hover:border-current"
    :class="tones[state]"
    :tooltip="'切换到' + labels[next]"
    :disabled="busy"
    @click="set(next)"
  >
    <component :is="icons[state]" :size="14" />
    {{ labels[state] }}
  </UiButton>
  <Drawer v-if="confirming" title="确认互斥任务" @close="confirming = false">
    <p class="my-16px">完成「{{ task.name }}」会影响以下任务</p>
    <ul class="pl-18px text-negative">
      <li v-for="t in targets" :key="t.id">{{ t.name }}</li>
    </ul>
    <div class="grid gap-10px mt-20px">
      <UiButton variant="danger" class="whitespace-normal" :disabled="busy" @click="set(2, true)">
        完成并标互斥为失败
      </UiButton>
      <UiButton :disabled="busy" @click="set(2, false)">仅标当前完成</UiButton>
      <UiButton @click="confirming = false">取消</UiButton>
    </div>
  </Drawer>
</template>
