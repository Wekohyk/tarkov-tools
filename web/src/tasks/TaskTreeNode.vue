<script setup lang="ts">
import UiButton from '../ui/UiButton.vue'
import { computed, ref } from 'vue'
import { ArrowUpRight, ChevronDown, ChevronRight, Dot } from '@lucide/vue'
import { useSession } from '../session'
import type { Dependency, Task } from '../types'
import TaskStatus from './TaskStatus.vue'
import { availabilityLabels, type TaskEval } from './engine'
import { condition } from './tasks'

const props = withDefaults(
  defineProps<{ task: Task; evals: Record<string, TaskEval>; trail?: string[]; edge?: Dependency }>(),
  {
    trail: () => [],
  },
)
const emit = defineEmits<{ choose: [task: Task]; detail: [id: string] }>()
const { catalog } = useSession()
const open = ref(props.trail.length < 3)
const cycle = computed(() => props.trail.includes(props.task.id))
const expandable = computed(() => !cycle.value && props.task.prerequisites.length > 0)
</script>

<template>
  <li :class="{ 'relative pt-12px': trail.length }">
    <span
      v-if="trail.length"
      aria-hidden="true"
      class="absolute top-42px -left-15px md:-left-35px w-15px md:w-35px h-1px bg-[#405052]"
    />
    <div
      class="tree-node align-row border rounded-6px gap-4px md:gap-10px py-10px px-5px md:px-14px min-w-275px md:min-w-355px max-w-590px"
      :class="trail.length ? 'bg-[#1e2628] border-[#343f42]' : 'bg-[#2d2b24] border-[#63533c]'"
    >
      <UiButton
        variant="icon"
        v-if="expandable"
        class="lt-md:w-25px"
        :aria-label="open ? '折叠前置' : '展开前置'"
        :aria-expanded="open"
        @click="open = !open"
      >
        <component :is="open ? ChevronDown : ChevronRight" :size="17" />
      </UiButton>
      <span v-else class="w-25px md:w-36px text-center text-olive flex-none"><Dot :size="20" /></span>
      <UiButton variant="raw" class="row-title flex-1 hover:text-amber" @click="emit('detail', task.id)">
        <strong class="row-name lt-md:text-13px">{{ task.name }}</strong>
        <small class="row-detail lt-md:whitespace-normal">
          {{ task.trader.name }} · {{ edge ? '条件为' + condition(edge) : '当前任务'
          }}{{ cycle ? ' · 已列出' : '' }}
        </small>
        <small
          v-if="evals[task.id].blockers.length"
          class="block text-negative text-11px whitespace-normal [overflow-wrap:anywhere]"
          >{{ availabilityLabels[evals[task.id].availability] }} · {{ evals[task.id].blockers[0] }}</small
        >
      </UiButton>
      <TaskStatus :task="task" :targets="evals[task.id].mutexTargets" />
      <UiButton
        variant="icon"
        v-if="trail.length"
        class="lt-md:w-25px"
        :aria-label="'以' + task.name + '为起点'"
        tooltip="以此任务为起点"
        @click="emit('choose', task)"
      >
        <ArrowUpRight :size="15" />
      </UiButton>
    </div>
    <ul
      v-if="expandable && open"
      class="list-none ml-8px md:ml-17px pl-15px md:pl-35px border-l border-[#405052]"
    >
      <template v-for="(dep, i) in task.prerequisites" :key="dep.id + ':' + i">
        <TaskTreeNode
          v-if="catalog?.tasks[dep.id]"
          :task="catalog.tasks[dep.id]"
          :evals="evals"
          :trail="[...trail, task.id]"
          :edge="dep"
          @choose="emit('choose', $event)"
          @detail="emit('detail', $event)"
        />
        <li v-else class="muted pt-12px">前置任务暂未收录</li>
      </template>
    </ul>
  </li>
</template>
