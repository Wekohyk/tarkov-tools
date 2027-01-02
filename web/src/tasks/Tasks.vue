<script setup lang="ts">
import Checkbox from '../ui/Checkbox.vue'
import Tooltip from '../ui/Tooltip.vue'
import UiButton from '../ui/UiButton.vue'
import { computed, ref, watch } from 'vue'
import { ArrowUpRight, GitFork, ChevronDown } from '@lucide/vue'
import { match } from '../format'
import { useSession } from '../session'
import PrestigePlanner from './PrestigePlanner.vue'
import {
  defaultTargetPrestige,
  prestigeTiers,
  taskPrestigeTargets,
  formatPrestigeBadge,
  planPrestige,
} from './prestige'
import RaidPrepCard from './RaidPrepCard.vue'
import { buildRaidPrep } from './raidPrep'
import PlayerProfileBar from './PlayerProfileBar.vue'
import Segments from '../ui/Segments.vue'
import {
  STAGES,
  isStarterTask,
  hasPvpKillObjective,
  regular,
  traderKey,
  unlocksJaeger,
  actionable,
  byOrder,
  computeTraders,
  currentMainStage,
  evaluateTasks,
  llRewards,
  recommendNext,
  availabilityLabels,
} from './engine'
import { playerProfile, type Task } from '../types'
import Heading from '../ui/Heading.vue'
import SearchBox from '../ui/SearchBox.vue'
import SelectBox from '../ui/SelectBox.vue'
import EmptyState from '../ui/EmptyState.vue'
import Pager from '../ui/Pager.vue'
import { usePaging } from '../ui/usePaging'
import { followUps, labels, names } from './tasks'
import TaskTreeNode from './TaskTreeNode.vue'
import TaskDrawer from './TaskDrawer.vue'
import TaskStatus from './TaskStatus.vue'

const { catalog, progress, recordActivity, completePrerequisites: auto } = useSession()
const query = ref('')
const trader = ref('')
const map = ref('')
const status = ref('')
const views = { route: '推进路线', list: '列表', tree: '任务树' }
const view = ref<keyof typeof views>('route')
const presets = {
  normal: '全部可做',
  now: '现在可接',
  starter: '新手开荒',
  ll: '冲商人 LL',
  kappa: 'Kappa 主干',
  prestige: '转生规划',
  tracks: '专题线',
  all: '全量含对立阵营',
}
const preset = ref<keyof typeof presets>('normal')
const profile = computed(() => playerProfile(progress.value))
const states = computed(() => computeTraders(catalog.value!, progress.value))
const evals = computed(() => evaluateTasks(catalog.value!, progress.value, states.value))
const tiers = computed(() => prestigeTiers(catalog.value!))
const pinned = ref<number>()
const targetPrestige = computed(
  () =>
    tiers.value.find((t) => t.level === pinned.value)?.level ??
    defaultTargetPrestige(tiers.value, profile.value.prestige),
)
const includeKappa = ref(true)
const prestigePlan = computed(() =>
  preset.value === 'prestige'
    ? planPrestige(
        catalog.value!,
        progress.value,
        states.value,
        evals.value,
        targetPrestige.value,
        includeKappa.value,
      )
    : undefined,
)
const badges = computed(() =>
  Object.fromEntries(
    tiers.value.flatMap((t) =>
      t.conditions
        .filter((c) => c.taskId)
        .map((c) => [c.taskId!, formatPrestigeBadge(taskPrestigeTargets(tiers.value, c.taskId!))]),
    ),
  ),
)
watch(
  () => catalog.value?.mode,
  () => {
    pinned.value = undefined
    includeKappa.value = true
  },
)
const hidePvp = ref(false)
function showPvp(t: Task) {
  return (preset.value === 'starter' || profile.value.level < 15) && hasPvpKillObjective(t)
}
const hideDone = ref(false)
const showPicks = ref(true)
const toggled = ref<Record<string, boolean>>({})
function matchesPreset(t: Task) {
  if (preset.value === 'prestige') return prestigePlan.value?.plannedTaskIds.has(t.id) ?? false
  if (preset.value === 'all') return true
  if (t.faction && t.faction !== 'Any' && t.faction !== profile.value.faction) return false
  if (t.stage === 'track-fence-repair') return preset.value === 'tracks'
  switch (preset.value) {
    case 'starter':
      return isStarterTask(t) && (!hidePvp.value || !hasPvpKillObjective(t))
    case 'now':
      return actionable(evals.value[t.id])
    case 'll':
      return llRewards(t, states.value).length > 0
    case 'kappa':
      return t.kappa
    case 'tracks':
      return t.stage?.startsWith('track-')
    default:
      return true
  }
}
const focus = ref('')
const detail = ref(new URLSearchParams(location.hash.split('?')[1]).get('task') ?? '')
const tasks = computed(() => catalog.value!.tasks)
const selected = computed(() =>
  Object.hasOwn(tasks.value, detail.value) ? tasks.value[detail.value] : undefined,
)
watch(detail, () => {
  const task = selected.value
  if (!task) return
  const hash = '#tasks?task=' + encodeURIComponent(task.id)
  if (location.hash !== hash) history.replaceState(null, '', hash)
  recordActivity({
    kind: 'task',
    id: task.id,
    label: task.name,
    sublabel: task.trader.name,
    hash,
    page: 'tasks',
    taskId: task.id,
    taskName: task.name,
  })
})
const all = computed(() => Object.values(tasks.value).sort(byOrder))
const traders = computed(() => names(Object.values(states.value).map((s) => s.trader)))
const maps = computed(() => names(all.value.flatMap((t) => t.maps)))
const starter = computed(() => {
  const ground = all.value.filter(
    (t) => t.stage === 's0a' && evals.value[t.id].availability !== 'wrong-faction',
  )
  const roster = Object.values(states.value)
  const hunter = roster.find((s) => traderKey(s.trader) === 'jaeger' || s.trader.name === '猎人')
  const intro =
    all.value.find(unlocksJaeger) ?? all.value.find((t) => t.english === 'Introduction' || t.name === '初见')
  return {
    total: ground.length,
    done: ground.filter((t) => progress.value.tasks[t.id] === 2).length,
    intro,
    unlocked: hunter ? !hunter.lockedByTask : !!intro && progress.value.tasks[intro.id] === 2,
    ll2: roster.filter(
      (s) => regular.includes(traderKey(s.trader) ?? '') && !s.lockedByTask && s.currentLL >= 2,
    ).length,
  }
})
const filtered = computed(() =>
  all.value.filter(
    (t) =>
      matchesPreset(t) &&
      (!trader.value || trader.value === t.trader.id) &&
      (!map.value || t.maps.some((m) => m.id === map.value)) &&
      (!status.value || +status.value === (progress.value.tasks[t.id] || 0)) &&
      (match(query.value, t.name, t.english, t.trader.name, t.trader.english) ||
        t.maps.some((m) => match(query.value, m.name, m.english)) ||
        t.objectives.some((o) => match(query.value, o.description, o.english))),
  ),
)
const raidPrep = computed(() => {
  const selected = maps.value.find((m) => m.id === map.value)
  return (
    selected && buildRaidPrep(selected.id, selected.name, filtered.value, evals.value, catalog.value!.items)
  )
})
const count = computed(() => all.value.filter((t) => progress.value.tasks[t.id] === 2).length)
const { page, size, visible } = usePaging(filtered, 40, [
  query,
  trader,
  map,
  status,
  preset,
  hidePvp,
  targetPrestige,
  includeKappa,
])
const recommendations = computed(() =>
  recommendNext(
    filtered.value,
    evals.value,
    states.value,
    profile.value,
    prestigePlan.value?.directTaskIds,
    prestigePlan.value?.prereqTaskIds,
  ),
)
const activeStage = computed(() => currentMainStage(profile.value.level))
watch([activeStage, query, trader, map, status, preset, hidePvp, targetPrestige, includeKappa], () => {
  toggled.value = {}
})
const groups = computed(() => {
  const active = STAGES.findIndex((s) => s.id === activeStage.value)
  const searching = !!(query.value || trader.value || map.value || status.value || preset.value !== 'normal')
  return STAGES.flatMap((stage, i) => {
    const tasks = filtered.value.filter((t) => (t.stage || 's0b') === stage.id)
    const done = tasks.filter((t) => progress.value.tasks[t.id] === 2).length
    const rows = hideDone.value ? tasks.filter((t) => progress.value.tasks[t.id] !== 2) : tasks
    const open = toggled.value[stage.id] ?? (searching || i === active || (i < active && done < tasks.length))
    return rows.length ? [{ stage, rows, done, total: tasks.length, open }] : []
  })
})
function filterTrader(id: string) {
  query.value = map.value = status.value = ''
  preset.value = 'normal'
  trader.value = id
  hideDone.value = false
}
function bundle(id: string) {
  map.value = id
  preset.value = 'now'
}
const current = computed(
  () =>
    filtered.value.find((t) => t.id === focus.value) ??
    filtered.value.find((t) => t.prerequisites.length) ??
    filtered.value[0],
)
const next = computed(() => followUps(all.value, current.value.id))
function close() {
  detail.value = ''
  if (location.hash.includes('?')) history.replaceState(null, '', '#tasks')
}
function viewTree(task: Task) {
  query.value = trader.value = map.value = status.value = ''
  focus.value = task.id
  if (!matchesPreset(task)) preset.value = 'all'
  view.value = 'tree'
  close()
  document.querySelector('.page')?.scrollTo({ top: 0 })
}
</script>

<template>
  <Heading title="任务" :detail="count + ' / ' + all.length + ' 已完成'">
    <Segments v-model="view" :options="views" label="任务视图" />
  </Heading>
  <PlayerProfileBar :states="states" @filter="filterTrader" />
  <div class="align-row flex-wrap mb-12px" role="group" aria-label="快捷筛选">
    <UiButton
      variant="raw"
      v-for="(title, id) in presets"
      :key="id"
      class="segment !flex-none rounded-full border !text-12px"
      :class="preset === id ? 'segment-on border-amber' : 'border-line bg-panel'"
      :aria-pressed="preset === id"
      @click="preset = id"
    >
      {{ title }}
    </UiButton>
  </div>
  <section v-if="preset === 'starter'" class="surface p-14px mb-14px text-13px">
    <strong class="text-amber">新手开荒路线（冲 Lv15 跳蚤市场）</strong>
    <div class="grid gap-10px my-12px sm:grid-cols-2 lg:grid-cols-4 items-center">
      <div>
        {{ profile.level >= 15 ? '✓ 已解锁跳蚤市场' : '当前 Lv' + profile.level + ' / 15' }}
        <div class="h-3px bg-line mt-6px">
          <div
            class="h-full bg-positive"
            :style="{ width: Math.min(100, (profile.level / 15) * 100) + '%' }"
          />
        </div>
      </div>
      <span>零地带起步 {{ starter.done }} / {{ starter.total }}</span>
      <span
        >猎人 Jaeger · {{ starter.unlocked ? '已解锁' : '未解锁' }}
        <UiButton
          v-if="!starter.unlocked && starter.intro"
          variant="link"
          @click="detail = starter.intro.id"
          >{{ starter.intro.name }}</UiButton
        >
      </span>
      <span>核心商人 LL2（估算） {{ starter.ll2 }} / {{ regular.length }}</span>
    </div>
    <Checkbox class="check" v-model="hidePvp" label="隐藏含 PvP 击杀的任务（适合纯跑图/搜集）" />
  </section>
  <PrestigePlanner
    v-if="prestigePlan"
    :mode="catalog!.mode"
    :current="profile.prestige"
    :tiers="tiers"
    :plan="prestigePlan"
    v-model:include-kappa="includeKappa"
    @target="pinned = $event"
    @open-task="detail = $event"
  />
  <div class="filters">
    <SearchBox v-model="query" class="filter-search" placeholder="搜索任务、目标或商人" />
    <SelectBox
      v-model="trader"
      class="filter-select"
      label="筛选商人"
      :options="[
        { value: '', label: '全部商人' },
        ...traders.map(({ id: value, name: label }) => ({ value, label })),
      ]"
    />
    <SelectBox
      v-model="map"
      class="filter-select"
      label="筛选地图"
      :options="[
        { value: '', label: '全部地图' },
        ...maps.map(({ id: value, name: label }) => ({ value, label })),
      ]"
    />
    <SelectBox
      v-model="status"
      class="filter-select"
      label="筛选状态"
      :options="[
        { value: '', label: '全部状态' },
        ...Object.entries(labels).map(([value, label]) => ({ value, label })),
      ]"
    />
  </div>
  <div class="subtools">
    <span>匹配 {{ filtered.length }} 项</span>
    <Checkbox v-if="view === 'route'" class="check" v-model="hideDone" label="隐藏已完成" /><Checkbox
      class="check"
      v-model="auto"
      label="自动补全前置任务"
    />
  </div>
  <RaidPrepCard
    v-if="raidPrep?.tasks.length"
    :key="raidPrep.mapId"
    :prep="raidPrep"
    :evals="evals"
    @open-task="detail = $event"
  />
  <EmptyState v-if="preset === 'prestige' && !prestigePlan" text="当前模式暂无转生数据，请稍后刷新目录" />
  <EmptyState
    v-else-if="prestigePlan && !prestigePlan.hasTaskRequirements"
    :text="
      prestigePlan.checks.some((c) => c.kind === 'taskStatus')
        ? '缺少所需任务数据，请刷新目录'
        : '当前模式转生 ' + targetPrestige + ' 无前置任务要求，请按上方门槛准备等级、技能、藏身处与资金'
    "
  />
  <EmptyState v-else-if="!filtered.length" />
  <template v-else-if="view === 'route'">
    <section v-if="recommendations.picks.length" class="surface mb-14px">
      <UiButton
        variant="raw"
        class="between w-full p-14px"
        :aria-expanded="showPicks"
        @click="showPicks = !showPicks"
      >
        <strong class="text-amber">下一步优先推荐</strong
        ><ChevronDown :size="16" :class="{ 'rotate-180': showPicks }" />
      </UiButton>
      <template v-if="showPicks">
        <div
          v-for="({ task, reasons }, i) in recommendations.picks"
          :key="task.id"
          class="align-row border-t border-edge px-12px py-8px"
        >
          <span class="digits text-amber text-12px">0{{ i + 1 }}</span>
          <UiButton
            variant="raw"
            class="align-row flex-wrap flex-1 text-left hover:text-amber [overflow-wrap:anywhere]"
            @click="detail = task.id"
          >
            <span v-if="showPvp(task)" class="badge !text-amber">含 PvP</span>
            <span v-if="badges[task.id]" class="badge !text-amber">{{ badges[task.id] }}</span><strong>{{
              task.name
            }}</strong
            ><span class="muted">{{ task.trader.name }}</span
            ><span v-for="r in reasons" :key="r" class="badge">{{ r }}</span>
          </UiButton>
          <TaskStatus :task="task" :targets="evals[task.id].mutexTargets" />
        </div>
        <div v-if="recommendations.maps.length" class="caption flex-wrap p-12px border-t border-line">
          同图打包
          <UiButton
            variant="raw"
            v-for="m in recommendations.maps"
            :key="m.map.id"
            class="badge py-5px hover:text-amber"
            @click="bundle(m.map.id)"
          >
            {{ m.map.name }} · {{ m.count }}
          </UiButton>
        </div>
      </template>
    </section>
    <EmptyState v-if="!groups.length" text="当前筛选下的任务均已完成" />
    <section v-for="g in groups" :key="g.stage.id" class="surface mb-10px">
      <UiButton
        variant="raw"
        class="w-full text-left p-14px hover:bg-raised"
        :aria-expanded="g.open"
        @click="toggled[g.stage.id] = !g.open"
      >
        <span class="between"
          ><span class="align-row flex-wrap"
            ><strong :class="{ 'text-amber': activeStage === g.stage.id }">{{ g.stage.title }}</strong
            ><small class="muted">{{ g.stage.subtitle }}</small></span
          >
          <span class="caption digits whitespace-nowrap"
            >{{ g.done }} / {{ g.total }} <ChevronDown :size="16" :class="{ 'rotate-180': g.open }" /></span
        ></span>
        <span class="block h-3px bg-line mt-10px"
          ><span class="block h-full bg-positive" :style="{ width: (g.done / g.total) * 100 + '%' }"
        /></span>
      </UiButton>
      <template v-if="g.open">
        <article
          v-for="task in g.rows"
          :key="task.id"
          class="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-8px items-center border-t border-line p-12px hover:bg-raised"
        >
          <UiButton
            variant="raw"
            class="text-left [overflow-wrap:anywhere] lt-sm:col-span-full"
            @click="detail = task.id"
          >
            <span class="align-row flex-wrap"
              ><small class="digits text-amber">#{{ task.stageOrder || '—' }}</small
              ><strong class="hover:text-amber">{{ task.name }}</strong
              ><small class="muted">{{ task.english }}</small></span
            >
            <span class="caption flex-wrap mt-6px"
              >{{ task.trader.name }} · {{ task.maps.map((m) => m.name).join('、') || '不限地图' }}
              <span
                class="badge"
                :class="
                  actionable(evals[task.id])
                    ? '!text-positive'
                    : evals[task.id].blockers.length
                      ? '!text-negative'
                      : ''
                "
                >{{ availabilityLabels[evals[task.id].availability] }}</span
              >
              <span
                v-if="
                  !progress.tasks[task.id] &&
                  (evals[task.id].blockers.length || evals[task.id].triggers.length)
                "
                class="badge max-w-full"
                >{{ evals[task.id].blockers[0] || evals[task.id].triggers[0] }}</span
              >
              <span v-if="showPvp(task)" class="badge !text-amber">含 PvP</span>
              <span v-if="badges[task.id]" class="badge !text-amber">{{ badges[task.id] }}</span><span
                v-if="task.kappa"
                class="badge !text-amber"
                >Kappa</span
              >
              <span
                v-for="(r, i) in task.standingRewards"
                :key="i"
                class="badge"
                :class="r.standing > 0 ? '!text-positive' : '!text-negative'"
                >{{ r.trader.name }} {{ r.standing > 0 ? '+' : '' }}{{ r.standing.toFixed(2) }}</span
              >
            </span>
          </UiButton>
          <UiButton
            variant="icon"
            class="col-start-2"
            :aria-label="'查看' + task.name + '任务树'"
            @click="viewTree(task)"
          >
            <GitFork :size="16" />
          </UiButton>
          <TaskStatus :task="task" :targets="evals[task.id].mutexTargets" />
        </article>
      </template>
    </section>
  </template>
  <section v-else-if="view === 'tree'" class="surface p-14px md:p-24px">
    <div class="between">
      <h2 class="section-name">前置任务树</h2>
      <SelectBox
        class="max-w-60%"
        label="选择起点任务"
        :model-value="current.id"
        @update:model-value="focus = $event"
        :options="filtered.map(({ id: value, name: label }) => ({ value, label }))"
      />
    </div>
    <ul class="max-w-full overflow-x-auto pt-12px pb-18px list-none">
      <TaskTreeNode
        :evals="evals"
        :key="current.id"
        :task="current"
        @detail="detail = $event"
        @choose="viewTree"
      />
    </ul>
    <p v-if="!current.prerequisites.length" class="muted">此任务没有前置任务。</p>
    <h2 class="text-14px mt-24px mb-12px">后续任务</h2>
    <div class="flex flex-wrap gap-8px">
      <UiButton
        v-for="task in next"
        :key="task.id"
        class="max-w-full whitespace-normal [overflow-wrap:anywhere]"
        @click="viewTree(task)"
      >
        {{ task.name }}
        <ArrowUpRight :size="14" />
      </UiButton>
      <span v-if="!next.length" class="muted">暂无后续任务</span>
    </div>
  </section>
  <template v-else>
    <div class="data-table">
      <div class="task-grid row-head">
        <span>任务名称</span>
        <span>商人</span>
        <span>地图</span>
        <span>等级</span>
        <span>前置</span>
        <span class="text-center">状态</span>
      </div>
      <article
        v-for="task in visible"
        :key="task.id"
        class="task-grid row py-12px lt-lg:px-15px lt-md:gap-9px"
      >
        <UiButton
          variant="raw"
          class="task-link group grid items-center text-left text-12px text-muted gap-y-6px gap-x-12px grid-cols-[auto_minmax(0,1fr)] lg:gap-10px wide:gap-14px lg:col-span-4 lg:grid-cols-[subgrid] lg:text-13px lg:text-[#bfcbc9]"
          @click="detail = task.id"
        >
          <span class="row-title lt-lg:col-span-full text-ink">
            <strong class="row-name group-hover:text-amber">{{ task.name }}</strong>
            <span v-if="showPvp(task)" class="badge !text-amber">含 PvP</span>
            <span v-if="badges[task.id]" class="badge !text-amber">{{ badges[task.id] }}</span><small
              class="row-detail"
              >{{ task.english }}</small
            >
          </span>
          <span>{{ task.trader.name }}</span>
          <Tooltip :text="task.maps.map((m) => m.name).join('、')"
            ><span class="truncate">
              {{ task.maps.map((m) => m.name).join('、') || '不限' }}
            </span></Tooltip
          >
          <span class="lt-lg:hidden">{{ task.level > 0 ? 'Lv. ' + task.level : '—' }}</span>
        </UiButton>
        <UiButton
          variant="link"
          class="lt-lg:justify-center lt-lg:min-h-36px"
          :aria-label="'查看' + task.name + '任务树'"
          @click="viewTree(task)"
        >
          <GitFork :size="14" />
          {{ task.prerequisites.length }}
        </UiButton>
        <TaskStatus :task="task" :targets="evals[task.id].mutexTargets" />
      </article>
    </div>
    <Pager v-model="page" :total="filtered.length" :size="size" />
  </template>
  <TaskDrawer
    v-if="selected"
    :key="selected.id"
    :task="selected"
    :all="all"
    :evaluation="evals[selected.id]"
    @close="close"
    @choose="detail = $event"
    @tree="viewTree(selected)"
  />
</template>
