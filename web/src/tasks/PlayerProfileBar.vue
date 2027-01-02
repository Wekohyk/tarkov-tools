<script setup lang="ts">
import NumberInput from '../ui/NumberInput.vue'
import UiButton from '../ui/UiButton.vue'
import { computed, ref } from 'vue'
import { ChevronDown } from '@lucide/vue'
import { useSession } from '../session'
import { modes, playerProfile, type Edition, type PlayerProfile } from '../types'
import SelectBox from '../ui/SelectBox.vue'
import Segments from '../ui/Segments.vue'
import Stepper from '../ui/Stepper.vue'
import { calibration, traderKey, type Traders, type TraderState } from './engine'

const props = defineProps<{ states: Traders }>()
const emit = defineEmits<{ filter: [id: string] }>()
const { mode, catalog, progress, busy, saveProfile } = useSession()
const profile = computed(() => playerProfile(progress.value))
const maxPrestige = computed(() =>
  Math.min(10, Math.max(6, profile.value.prestige, ...(catalog.value?.prestiges?.map((p) => p.level) ?? []))),
)
const prestigeOptions = computed(() =>
  Array.from({ length: maxPrestige.value + 1 }, (_, n) => ({ value: String(n), label: '转生 ' + n })),
)
const editions: Record<Edition, string> = {
  standard: '标准版',
  'left-behind': '幸存者版',
  'prepare-for-escape': '准备逃离版',
  eod: '黑边版 · EOD',
  unheard: '闻所未闻版',
}
const expanded = ref(true)
const selected = ref('')
const target = ref(0)
const error = ref('')
const cards = computed(() =>
  Object.values(props.states).filter((s) => s.trader.levels?.length || traderKey(s.trader)),
)
const current = computed(() => props.states[selected.value])
function select(s: TraderState) {
  selected.value = selected.value === s.trader.id ? '' : s.trader.id
  error.value = ''
  target.value = Number(s.rep.toFixed(2))
}
function update(change: Partial<PlayerProfile>) {
  return saveProfile({ ...profile.value, ...change })
}
async function calibrate(reset = false) {
  const state = current.value
  const id = state.trader.id
  const repOverrides = { ...profile.value.repOverrides }
  if (reset) delete repOverrides[id]
  else {
    if (error.value) return
    const delta = calibration(target.value, state)
    if (!String(target.value).trim() || !Number.isFinite(delta) || Math.abs(delta) > 50) {
      error.value = '请输入有效好感度，校准差值不能超过 50'
      return
    }
    repOverrides[id] = delta
  }
  if (await update({ repOverrides })) selected.value = ''
}
function compactMoney(value: number) {
  return value >= 10000 ? value / 10000 + '万 ₽' : value.toLocaleString('zh-CN') + ' ₽'
}
function percent(s: TraderState) {
  if (s.lockedByTask) return 0
  const goal = s.nextLevel?.requiredReputation
  return goal && goal > 0 ? Math.min(100, Math.max(0, (s.rep / goal) * 100)) : s.currentLL ? 100 : 0
}
</script>
<template>
  <section class="surface p-12px mb-14px">
    <div class="align-row flex-wrap text-13px gap-10px">
      <strong class="text-amber">{{ modes[mode] }} 档案</strong>
      <div class="caption">
        PMC 等级
        <Stepper
          label="PMC 等级"
          :min="1"
          :max="79"
          :value="profile.level"
          @change="update({ level: $event })"
        />
      </div>
      <Segments
        :model-value="profile.faction"
        label="阵营"
        :options="{ USEC: 'USEC', BEAR: 'BEAR' }"
        :disabled="busy"
        @update:model-value="update({ faction: $event })"
      />
      <SelectBox
        label="游戏版本"
        :model-value="profile.edition"
        :disabled="busy"
        @update:model-value="update({ edition: $event as Edition })"
        :options="Object.entries(editions).map(([value, label]) => ({ value, label }))"
      />
      <SelectBox
        label="转生"
        :model-value="String(profile.prestige)"
        :disabled="busy"
        @update:model-value="update({ prestige: Number($event) })"
        :options="prestigeOptions"
      />
      <UiButton
        variant="raw"
        class="action-link ml-auto"
        :aria-expanded="expanded"
        @click="expanded = !expanded"
      >
        商人声望 <ChevronDown :size="15" :class="{ 'rotate-180': expanded }" />
      </UiButton>
    </div>
    <template v-if="expanded">
      <div class="grid gap-6px mt-10px grid-cols-[repeat(auto-fit,minmax(min(100%,132px),1fr))]">
        <UiButton
          variant="raw"
          v-for="s in cards"
          :key="s.trader.id"
          class="bg-well border rounded-5px p-8px text-left hover:border-amber"
          :class="selected === s.trader.id ? 'border-amber' : 'border-line'"
          :aria-expanded="selected === s.trader.id"
          @click="select(s)"
        >
          <span class="between text-12px"
            ><b class="truncate">{{ s.trader.name }}</b
            ><span class="text-amber flex-none">{{
              s.lockedByTask ? '未解锁' : 'LL' + s.currentLL
            }}</span></span
          >
          <span class="block text-11px text-muted my-5px"
            >{{ s.rep.toFixed(2) }}
            <template v-if="s.nextLevel"
              >/ {{ s.nextLevel.requiredReputation.toFixed(2) }} · Lv{{
                s.nextLevel.requiredPlayerLevel
              }}</template
            ><template v-else-if="s.currentLL">· 已满 LL{{ s.currentLL }}</template></span
          >
          <span v-if="s.nextLevel && s.nextLevel.requiredCommerce > 0" class="block text-11px mb-6px"
            >交易额 {{ compactMoney(s.nextLevel.requiredCommerce) }}</span
          >
          <span class="block h-3px bg-line rounded-full overflow-hidden"
            ><span class="block h-full bg-positive" :style="{ width: percent(s) + '%' }"
          /></span>
        </UiButton>
      </div>
      <form
        novalidate
        v-if="current"
        class="align-row flex-wrap mt-10px text-13px"
        @submit.prevent="calibrate()"
      >
        <label class="align-row flex-wrap"
          >{{ current.trader.name }} · 游戏内当前好感度<NumberInput
            keep-invalid
            :key="selected"
            class="!w-94px"
            aria-label="游戏内当前好感度"
            :step="0.01"
            v-model="target"
            @invalid="error = '请输入有效好感度'"
            @valid="error = ''"
        /></label>
        <UiButton variant="primary" type="submit" :disabled="busy">保存校准</UiButton>
        <UiButton type="button" :disabled="busy" @click="calibrate(true)">重置校准</UiButton>
        <UiButton variant="raw" type="button" class="action-link" @click="emit('filter', selected)"
          >只看该商人任务</UiButton
        >
        <span v-if="error" role="alert" class="text-negative">{{ error }}</span>
      </form>
      <p class="muted mt-7px">
        LL 需同时满足等级、声望与游戏内交易额（未统计当前交易额）。点击商人可校准好感度。
      </p>
    </template>
  </section>
</template>
