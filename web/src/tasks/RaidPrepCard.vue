<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronDown } from '@lucide/vue'
import UiButton from '../ui/UiButton.vue'
import { availabilityLabels, type TaskEval } from './engine'
import type { RaidPrep } from './raidPrep'
const props = defineProps<{ prep: RaidPrep; evals: Record<string, TaskEval> }>()
const emit = defineEmits<{ openTask: [id: string] }>()
const open = ref(true)
const triggers = computed(() => props.prep.tasks.length - props.prep.activeCount - props.prep.availableCount)
</script>
<template>
  <section class="surface p-14px mb-14px text-13px">
    <div class="between flex-wrap gap-10px">
      <UiButton variant="raw" class="align-row flex-wrap" :aria-expanded="open" @click="open = !open">
        <ChevronDown :size="15" :class="{ '-rotate-90': !open }" />
        <strong class="text-amber">出击准备 · {{ prep.mapName }}</strong>
        <span class="badge !text-positive">{{ prep.activeCount }} 进行中</span>
        <span class="badge">{{ prep.availableCount }} 可接</span>
        <span v-if="triggers" class="badge !text-amber">{{ triggers }} 待触发</span>
      </UiButton>
      <a class="action-link" :href="prep.mapHref">打开地图查看点位</a>
    </div>
    <div v-if="open" class="grid grid-cols-1 md:grid-cols-3 gap-10px mt-12px [overflow-wrap:anywhere]">
      <div class="bg-well p-10px rounded-5px">
        <strong>本图可连做任务</strong>
        <UiButton
          v-for="task in prep.tasks"
          :key="task.id"
          variant="raw"
          class="between w-full mt-8px text-left hover:text-amber"
          @click="emit('openTask', task.id)"
        >
          {{ task.name
          }}<span class="badge flex-none">{{ availabilityLabels[evals[task.id].availability] }}</span>
        </UiButton>
      </div>
      <div class="bg-well p-10px rounded-5px">
        <strong>必带钥匙</strong>
        <p v-for="key in prep.keys" :key="key.text" class="mt-8px">
          {{ key.text }} <span class="badge">{{ key.tasks.length }} 项任务</span>
        </p>
        <p v-if="!prep.keys.length" class="muted mt-8px">本图当前任务无需钥匙</p>
      </div>
      <div class="bg-well p-10px rounded-5px">
        <strong>局内携带道具 / 标记器</strong>
        <p v-for="item in prep.gearItems" :key="item.id" class="mt-8px">
          {{ item.name }} <b class="text-amber">×{{ item.count }}</b
          ><small class="block muted">{{ item.tasks.join('、') }}</small>
        </p>
        <p v-if="!prep.gearItems.length" class="muted mt-8px">无特殊局内放置道具</p>
      </div>
    </div>
  </section>
</template>
