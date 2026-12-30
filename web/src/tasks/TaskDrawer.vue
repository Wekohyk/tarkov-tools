<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { BookOpen, ChevronRight, GitFork, KeyRound, MapPin } from '@lucide/vue'
import { number } from '../format'
import { useSession } from '../session'
import type { Task } from '../types'
import Drawer from '../ui/Drawer.vue'
import DetailSection from '../ui/DetailSection.vue'
import TaskGuide from './TaskGuide.vue'
import TaskStatus from './TaskStatus.vue'
import { condition, followUps, labels, mapLink } from './tasks'

const props = defineProps<{ task: Task; all: Task[] }>()
const emit = defineEmits<{ choose: [id: string]; close: []; tree: [] }>()
const { catalog, config, progress } = useSession()
const items = computed(() => catalog.value!.items)
const tasks = computed(() => catalog.value!.tasks)
const next = computed(() => followUps(props.all, props.task.id))
const maps = computed(() =>
  props.task.maps.map((m) => ({
    ...m,
    href: mapLink(
      config.maps.find((spec) => spec.id === m.id),
      catalog.value!.markers,
      props.task.id,
    ),
  })),
)
const guide = useTemplateRef<InstanceType<typeof TaskGuide>>('guide')
</script>

<template>
  <Drawer title="任务详情" wide @close="emit('close')">
    <div class="pt-16px pb-24px">
      <div class="caption flex-wrap">
        {{ task.trader.name }}
        <span class="badge">{{ task.level > 0 ? '等级 ' + task.level + '+' : '无等级限制' }}</span>
        <button class="action-link -my-7px ml-auto min-h-36px flex-none" @click="guide?.jump()">
          <BookOpen :size="15" />
          查看攻略
        </button>
      </div>
      <h2 class="text-23px mt-14px">{{ task.name }}</h2>
      <p class="text-muted mt-5px text-13px">{{ task.english }}</p>
      <p v-if="maps.length" class="caption flex-wrap mt-5px">
        <MapPin :size="14" />
        <template v-for="(map, index) in maps" :key="map.id">
          <span v-if="index">/</span>
          <a v-if="map.href" :href="map.href" :title="'打开' + map.name + '地图'">{{ map.name }}</a>
          <span v-else>{{ map.name }}</span>
        </template>
      </p>
      <TaskStatus :task="task" full />
    </div>
    <DetailSection title="任务目标">
      <div
        v-for="(o, i) in task.objectives"
        :key="i"
        class="flex items-start gap-12px my-12px text-13px leading-[1.8]"
      >
        <span
          class="digits text-12px grid place-items-center border border-[#3b494e] rounded-4px size-22px flex-none text-amber"
        >
          {{ i + 1 }}
        </span>
        <div>
          {{ o.description }}
          <b v-if="o.count > 0" class="text-amber font-mono">× {{ number(o.count) }}</b>
          <span v-if="o.optional" class="badge ml-4px">可选</span>
          <span v-if="o.fir" class="fir ml-4px">FIR</span>
          <details v-if="o.items.length" class="muted">
            <summary class="cursor-pointer">
              {{
                o.items.length === 1 ? items[o.items[0]]?.name || '所需物品' : o.items.length + ' 种可选物品'
              }}
            </summary>
            <p class="pt-8px">{{ o.items.map((id) => items[id]?.name || id).join(' / ') }}</p>
          </details>
        </div>
      </div>
      <p v-if="!task.objectives.length" class="muted">暂无目标资料</p>
    </DetailSection>
    <DetailSection title="前置条件">
      <button
        v-for="(edge, i) in task.prerequisites"
        :key="i"
        class="task-jump"
        :disabled="!tasks[edge.id]"
        @click="emit('choose', edge.id)"
      >
        <span>{{ tasks[edge.id]?.name || '未收录任务' }} · {{ condition(edge) }}</span>
        <small class="whitespace-nowrap">
          {{ labels[progress.tasks[edge.id] || 0] }}
          <ChevronRight :size="14" />
        </small>
      </button>
      <p v-if="!task.prerequisites.length" class="muted">无前置任务</p>
      <button class="action-link mt-12px" @click="emit('tree')">
        <GitFork :size="15" />
        查看任务树
      </button>
    </DetailSection>
    <DetailSection title="后续任务">
      <button v-for="t in next" :key="t.id" class="task-jump" @click="emit('choose', t.id)">
        <span>{{ t.name }}</span>
        <small class="whitespace-nowrap">
          {{ labels[progress.tasks[t.id] || 0] }}
          <ChevronRight :size="14" />
        </small>
      </button>
      <p v-if="!next.length" class="muted">暂无后续任务</p>
    </DetailSection>
    <DetailSection title="所需钥匙">
      <p v-for="(key, i) in task.keys" :key="i" class="caption mt-12px">
        <KeyRound :size="15" />
        {{ key }}
      </p>
      <p v-if="!task.keys.length" class="muted">未列出钥匙要求</p>
    </DetailSection>
    <DetailSection title="完成奖励">
      <ul v-if="task.rewards.length" class="text-[#ccd6d3] text-13px pl-17px leading-[1.9]">
        <li v-for="(reward, i) in task.rewards" :key="i">{{ reward }}</li>
      </ul>
      <p v-else class="muted">暂无奖励资料</p>
    </DetailSection>
    <TaskGuide ref="guide" :task="task" />
  </Drawer>
</template>
