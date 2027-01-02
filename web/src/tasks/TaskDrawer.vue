<script setup lang="ts">
import { prestigeTiers, taskPrestigeTargets, formatPrestigeBadge } from './prestige'
import Collapse from '../ui/Collapse.vue'
import Tooltip from '../ui/Tooltip.vue'
import UiButton from '../ui/UiButton.vue'
import { computed, useTemplateRef } from 'vue'
import { BookOpen, ChevronRight, GitFork, KeyRound, MapPin } from '@lucide/vue'
import { number } from '../format'
import { useSession } from '../session'
import type { Task } from '../types'
import Drawer from '../ui/Drawer.vue'
import DetailSection from '../ui/DetailSection.vue'
import TaskGuide from './TaskGuide.vue'
import TaskStatus from './TaskStatus.vue'
import { availabilityLabels, STAGES, type TaskEval } from './engine'
import { condition, followUps, labels, mapLink } from './tasks'

const props = defineProps<{ task: Task; evaluation: TaskEval; all: Task[] }>()
const emit = defineEmits<{ choose: [id: string]; close: []; tree: [] }>()
const { catalog, config, progress } = useSession()
const badge = computed(() =>
  formatPrestigeBadge(taskPrestigeTargets(prestigeTiers(catalog.value!), props.task.id)),
)
function mainRewards(task: Task) {
  const rewards = task.rewards.filter(
    (r) => !task.standingRewards?.some((s) => r.startsWith(s.trader.name + ' 声望 ')),
  )
  if (task.experience && !rewards.some((r) => r.startsWith('经验 ')))
    rewards.unshift('经验 +' + task.experience)
  return rewards
}
const rewards = computed(() => mainRewards(props.task))
const branches = computed(() => {
  const alternatives = [...props.evaluation.mutexTargets, ...props.evaluation.conflictsWith]
  return [...new Map([props.task, ...alternatives].map((t) => [t.id, t])).values()].map((branch) => ({
    branch,
    highlights: mainRewards(branch).slice(0, 4),
  }))
})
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
        <UiButton
          variant="raw"
          class="action-link -my-7px ml-auto min-h-36px flex-none"
          @click="guide?.jump()"
        >
          <BookOpen :size="15" />
          查看攻略
        </UiButton>
      </div>
      <h2 class="text-23px mt-14px">{{ task.name }}</h2>
      <p class="text-muted mt-5px text-13px">{{ task.english }}</p>
      <p v-if="maps.length" class="caption flex-wrap mt-5px">
        <MapPin :size="14" />
        <template v-for="(map, index) in maps" :key="map.id">
          <span v-if="index">/</span>
          <Tooltip v-if="map.href" :text="'打开' + map.name + '地图'"
            ><a :href="map.href">{{ map.name }}</a></Tooltip
          >
          <span v-else>{{ map.name }}</span>
        </template>
      </p>
      <div class="align-row flex-wrap mt-14px">
        <span class="badge !text-amber">{{ availabilityLabels[evaluation.availability] }}</span>
        <span class="badge">{{ STAGES.find((s) => s.id === task.stage)?.title || '未分阶段' }}</span>
        <span v-if="badge" class="badge !text-amber">{{ badge }}</span>
        <span v-if="task.kappa" class="badge">Kappa</span>
        <span v-if="task.lightkeeper" class="badge">灯塔商人</span>
        <span v-if="task.restartable" class="badge">可重试</span>
        <span v-if="task.faction && task.faction !== 'Any'" class="badge">{{ task.faction }}</span>
        <span v-if="task.requiredPrestige" class="badge">转生 {{ task.requiredPrestige }}</span>
        <span
          v-for="hint in evaluation.triggers.filter((h) => h.startsWith('冷却'))"
          :key="hint"
          class="badge !text-amber"
          >{{ hint }}</span
        >
      </div>
      <TaskStatus :task="task" :targets="evaluation.mutexTargets" full />
    </div>
    <DetailSection title="解锁门槛">
      <p
        v-for="(c, i) in evaluation.checks"
        :key="i"
        class="my-6px text-13px"
        :class="c.ok ? 'text-positive' : 'text-negative'"
      >
        {{ c.ok ? '✓' : '✕' }} {{ c.text }}
      </p>
      <p v-for="hint in evaluation.triggers" :key="hint" class="text-amber">{{ hint }}</p>
    </DetailSection>
    <DetailSection
      v-if="evaluation.mutexTargets.length || evaluation.conflictsWith.length"
      title="互斥与失败关联"
    >
      <UiButton
        variant="raw"
        v-for="t in evaluation.mutexTargets"
        :key="'to' + t.id"
        class="task-jump"
        @click="emit('choose', t.id)"
      >
        <span>完成本任务将使其失败 · {{ t.name }}</span
        ><ChevronRight :size="14" />
      </UiButton>
      <UiButton
        variant="raw"
        v-for="t in evaluation.conflictsWith"
        :key="'from' + t.id"
        class="task-jump"
        @click="emit('choose', t.id)"
      >
        <span
          >{{ t.name }} ·
          {{
            task.failOnTasks
              .filter((e) => e.id === t.id)
              .map(condition)
              .join(' / ')
          }}
          时本任务失败</span
        ><ChevronRight :size="14" />
      </UiButton>
      <h4 class="mt-14px">分支收益对比</h4>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-10px mt-10px">
        <UiButton
          v-for="{ branch, highlights } in branches"
          :key="branch.id"
          variant="raw"
          class="p-10px text-left text-12px border rounded-5px bg-well self-stretch"
          :class="branch.id === task.id ? 'border-amber cursor-default' : 'border-line hover:border-amber'"
          :aria-current="branch.id === task.id"
          @click="branch.id !== task.id && emit('choose', branch.id)"
        >
          <span class="block muted"
            >{{ branch.id === task.id ? '当前任务' : '查看分支 ↗' }} · {{ branch.trader.name }}</span
          >
          <strong>{{ branch.name }}</strong> <span v-if="branch.kappa" class="badge !text-amber">Kappa</span>
          <span class="block mt-8px muted">声望变动</span>
          <span v-if="!branch.standingRewards?.length">无</span>
          <span
            v-for="(reward, i) in branch.standingRewards"
            :key="i"
            class="badge mr-4px mt-4px"
            :class="reward.standing < 0 ? '!text-negative' : '!text-positive'"
            >{{ reward.trader.name }} {{ reward.standing > 0 ? '+' : ''
            }}{{ reward.standing.toFixed(2) }}</span
          >
          <strong v-if="branch.standingRewards?.some((r) => r.standing < 0)" class="block mt-4px text-amber"
            >含负声望惩罚</strong
          >
          <span class="block mt-8px muted">主要奖励</span>
          <span v-for="(reward, i) in highlights" :key="i" class="block mt-4px">{{ reward }}</span>
          <span v-if="!highlights.length">暂无奖励资料</span>
        </UiButton>
      </div>
    </DetailSection>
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
          <Collapse
            v-if="o.items.length"
            class="muted"
            :title="
              o.items.length === 1 ? items[o.items[0]]?.name || '所需物品' : o.items.length + ' 种可选物品'
            "
          >
            <p class="pt-8px">{{ o.items.map((id) => items[id]?.name || id).join(' / ') }}</p>
          </Collapse>
        </div>
      </div>
      <p v-if="!task.objectives.length" class="muted">暂无目标资料</p>
    </DetailSection>
    <DetailSection title="前置条件">
      <UiButton
        variant="raw"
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
      </UiButton>
      <p v-if="!task.prerequisites.length" class="muted">无前置任务</p>
      <UiButton variant="raw" class="action-link mt-12px" @click="emit('tree')">
        <GitFork :size="15" />
        查看任务树
      </UiButton>
    </DetailSection>
    <DetailSection title="后续任务">
      <UiButton variant="raw" v-for="t in next" :key="t.id" class="task-jump" @click="emit('choose', t.id)">
        <span>{{ t.name }}</span>
        <small class="whitespace-nowrap">
          {{ labels[progress.tasks[t.id] || 0] }}
          <ChevronRight :size="14" />
        </small>
      </UiButton>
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
      <p
        v-for="(r, i) in task.standingRewards"
        :key="i"
        :class="r.standing < 0 ? 'text-negative' : 'text-positive'"
      >
        {{ r.trader.name }} 声望 {{ r.standing > 0 ? '+' : '' }}{{ r.standing.toFixed(2) }}
      </p>
      <ul v-if="rewards.length" class="text-[#ccd6d3] text-13px pl-17px leading-[1.9]">
        <li v-for="(reward, i) in rewards" :key="i">{{ reward }}</li>
      </ul>
      <p v-else-if="!task.standingRewards?.length" class="muted">暂无奖励资料</p>
    </DetailSection>
    <TaskGuide ref="guide" :task="task" />
  </Drawer>
</template>
