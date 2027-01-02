<script setup lang="ts">
import { computed } from 'vue'
import { modes, type Mode, type PrestigeTier } from '../types'
import type { PrestigePlan } from './prestige'
import UiButton from '../ui/UiButton.vue'
import Checkbox from '../ui/Checkbox.vue'
import Collapse from '../ui/Collapse.vue'

const props = defineProps<{ mode: Mode; current: number; tiers: PrestigeTier[]; plan: PrestigePlan }>()
const emit = defineEmits<{ target: [level: number]; openTask: [id: string] }>()
const includeKappa = defineModel<boolean>('includeKappa', { required: true })
const groups = computed(() =>
  [
    {
      title: '角色与必备任务',
      rows: props.plan.checks.filter((c) => c.kind === 'playerLevel' || c.kind === 'taskStatus'),
    },
    { title: '藏身处设施', rows: props.plan.checks.filter((c) => c.kind === 'hideoutStation') },
    {
      title: '技能与资金（游戏内确认）',
      rows: props.plan.checks.filter(
        (c) => !['playerLevel', 'taskStatus', 'hideoutStation'].includes(c.kind),
      ),
    },
  ].filter((g) => g.rows.length),
)
const traders = computed(() => props.plan.collectorTraderChecks)
</script>
<template>
  <section class="surface p-14px mb-14px text-13px">
    <div class="between flex-wrap gap-10px">
      <div class="align-row flex-wrap">
        <h2 class="section-name">转生任务规划</h2>
        <span class="badge">{{ modes[mode] }}</span>
        <span class="badge !text-amber">当前转生 {{ current }} → 目标转生 {{ plan.tier.level }}</span>
      </div>
      <div class="align-row flex-wrap gap-4px" role="group" aria-label="目标转生">
        <UiButton
          v-for="t in tiers"
          :key="t.id"
          variant="raw"
          class="segment rounded-full border border-line !text-12px"
          :active="plan.tier.level === t.level"
          @click="emit('target', t.level)"
          >转{{ '〇一二三四五六七八九十'[t.level] ?? t.level
          }}<span v-if="t.level <= current"> ✓</span></UiButton
        >
      </div>
    </div>
    <p v-if="plan.missingPrevPrestige" class="text-amber mt-10px">
      需先依次完成转生 {{ plan.missingPrevPrestige }}，当前可提前规划任务与物资
    </p>
    <p v-else-if="plan.alreadyReached" class="text-positive mt-10px">已达到该转生等级，以下为当前档案对照</p>
    <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-10px my-12px">
      <div v-for="g in groups" :key="g.title" class="bg-well p-12px rounded-6px min-w-0">
        <strong>{{ g.title }}</strong>
        <div v-for="(c, i) in g.rows" :key="i" class="mt-10px">
          <UiButton
            v-if="c.task"
            variant="raw"
            class="between w-full text-left text-amber flex-wrap"
            @click="emit('openTask', c.task.id)"
          >
            <span>{{ c.task.name }} ↗</span
            ><span class="badge" :class="{ '!text-positive': c.status === 'done' }"
              >{{ c.detail }} · {{ c.task.objectives.length }} 项目标</span
            >
          </UiButton>
          <div v-else class="between flex-wrap gap-4px">
            <span
              ><span :class="c.status === 'done' ? 'text-positive' : 'text-amber'">{{
                c.status === 'done' ? '✓' : c.status === 'todo' ? '✕' : '·'
              }}</span>
              {{ c.label }}</span
            >
            <small class="muted">{{ c.detail }}</small>
          </div>
        </div>
        <p
          v-if="g.title === '角色与必备任务' && !plan.checks.some((c) => c.kind === 'taskStatus')"
          class="muted mt-10px"
        >
          {{ modes[mode] }} 转生 {{ plan.tier.level }} 暂无前置任务要求，重点推进等级、技能、藏身处与资金门槛
        </p>
        <div v-if="g.title === '藏身处设施'" class="align-row mt-12px flex-wrap">
          <a class="action-link" href="#hideout">查看藏身处</a
          ><a class="action-link" href="#checklist">查看物资清单</a>
        </div>
      </div>
    </div>
    <Collapse
      v-if="traders.length"
      title="商人门槛 · 收藏家"
      :badge="traders.filter((t) => t.ok).length + ' / ' + traders.length + ' 已达成'"
      default-open
      class="mb-12px"
    >
      <div class="grid md:grid-cols-2 gap-8px mt-10px">
        <span v-for="t in traders" :key="t.text" :class="t.ok ? 'text-positive' : 'text-muted'"
          >{{ t.ok ? '✓' : '✕' }} {{ t.text }}</span
        >
      </div>
    </Collapse>
    <div class="align-row flex-wrap border-t border-line pt-12px gap-12px">
      <span class="muted"
        >自动核对 {{ plan.autoDone }} / {{ plan.autoTotal }} · 手动确认 {{ plan.manualCount }} 项</span
      >
      <strong v-if="plan.hasTaskRequirements"
        >规划任务已完成 {{ plan.doneTasks }} / {{ plan.totalTasks }}</strong
      >
      <Checkbox
        v-if="plan.requiresCollector"
        v-model="includeKappa"
        label="包含全部 Kappa 必需任务（完整转生路线）"
      />
      <small v-if="plan.requiresCollector && plan.kappaTaskIds.size && !plan.extraKappaCount" class="muted">
        收藏家及其前置已覆盖全部 Kappa 必需任务
      </small>
    </div>
    <Collapse v-if="plan.tier.rewards.length" class="mt-12px" :title="'转生 ' + plan.tier.level + ' 奖励'"
      ><p v-for="(r, i) in plan.tier.rewards" :key="i" class="muted mt-6px">{{ r }}</p></Collapse
    >
  </section>
</template>
