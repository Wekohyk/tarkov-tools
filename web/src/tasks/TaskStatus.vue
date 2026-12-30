<script setup lang="ts">
import { computed } from 'vue'
import { Circle, CircleCheck, CircleDot } from '@lucide/vue'
import { useSession } from '../session'
import type { Task } from '../types'
import { labels } from './tasks'

const props = defineProps<{ task: Task; full?: boolean }>()
const icons = [Circle, CircleDot, CircleCheck]
const tones = [
  'text-[#a7b5b5] bg-raised border-[#364043]',
  'text-amber bg-[#342e24] border-[#514533]',
  'text-positive bg-[#223229] border-[#355240]',
]
const { progress, busy, setValue, notify } = useSession()
const state = computed(() => progress.value.tasks[props.task.id] || 0)
const next = computed(() => (state.value + 1) % labels.length)
async function set(value: number) {
  const auto = localStorage.getItem('complete-prerequisites') === 'true'
  if (await setValue('tasks', props.task.id, value, auto)) notify(props.task.name + ' · ' + labels[value])
}
</script>

<template>
  <div v-if="full" class="segments mt-20px" role="group" aria-label="任务状态">
    <button
      v-for="(label, i) in labels"
      :key="label"
      :aria-pressed="state === i"
      class="segment lt-xs:px-7px"
      :class="{ 'segment-on': state === i }"
      :disabled="busy"
      @click="set(i)"
    >
      {{ label }}
    </button>
  </div>
  <button
    v-else
    class="status align-row justify-center whitespace-nowrap text-12px border rounded-4px min-h-31px py-5px px-6px md:px-10px gap-5px md:gap-6px hover:border-current"
    :class="tones[state]"
    :title="'切换到' + labels[next]"
    :disabled="busy"
    @click="set(next)"
  >
    <component :is="icons[state]" :size="14" />
    {{ labels[state] }}
  </button>
</template>
