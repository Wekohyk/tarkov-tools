<script setup lang="ts">
import NumberInput from './ui/NumberInput.vue'
import TextArea from './ui/TextArea.vue'
import Tooltip from './ui/Tooltip.vue'
import UiButton from './ui/UiButton.vue'
import { computed, ref } from 'vue'
import { Check, Plus, Trash2 } from '@lucide/vue'
import { match, matchesItem, money } from './format'
import { useSession } from './session'
import { modes } from './types'
import EmptyState from './ui/EmptyState.vue'
import Heading from './ui/Heading.vue'
import SearchBox from './ui/SearchBox.vue'
import Stepper from './ui/Stepper.vue'

const { catalog, progress, note, editNote, saveStatus, saveNote, saveMemoItem, busy, pending, mode } =
  useSession()
const query = ref('')
const filter = ref('')
const quantity = ref(1)
const list = computed(() => Object.entries(progress.value.memoItems))
const choices = computed(() =>
  !query.value.trim() || !catalog.value
    ? []
    : Object.values(catalog.value.items)
        .filter((i) => matchesItem(i, query.value))
        .slice(0, 30),
)
const filtered = computed(() =>
  list.value
    .filter(([id]) => match(filter.value, id) || matchesItem(catalog.value?.items[id], filter.value))
    .map(([id, count]) => ({ id, count, item: catalog.value?.items[id] })),
)

async function add(id: string) {
  if (await saveMemoItem(id, +quantity.value, true)) {
    query.value = ''
    quantity.value = 1
    filter.value = ''
  }
}
function onNote(e: Event) {
  const input = e.target as HTMLTextAreaElement
  const value = editNote(input.value)
  if (input.value !== value) input.value = value
}
</script>

<template>
  <Heading title="备忘录" />
  <div
    class="grid gap-16px items-start grid-cols-1 lg:grid-cols-[minmax(0,.85fr)_minmax(0,1.15fr)] xl:grid-cols-2"
  >
    <section class="panel">
      <div class="between mb-20px">
        <h2 class="panel-title">文字备忘</h2>
        <span class="muted">{{ Array.from(note).length }} / 4000</span>
      </div>
      <TextArea
        aria-label="文字备忘"
        placeholder="记下下次要带的装备、钥匙或任务计划…"
        :model-value="note"
        @input="onNote"
        @blur="saveNote"
        class="field min-h-150px h-24vh lg:min-h-340px lg:h-49vh leading-28px py-10px px-16px bg-[#141a1c] bg-[linear-gradient(#323c3e66_1px,transparent_1px)] [background-size:100%_28px] [background-position:0_8px] lt-md:text-16px lt-md:placeholder:text-13px"
      />
      <div class="subtools mb-0 lt-sm:mt-10px">
        <span>所有模式共享</span>
        <UiButton variant="link" v-if="saveStatus === '保存失败'" class="text-negative" @click="saveNote">
          保存失败，点击重试
        </UiButton>
        <span v-else class="caption" role="status">
          <Check v-if="saveStatus === '已保存'" :size="14" />
          {{ saveStatus }}
        </span>
      </div>
    </section>
    <section class="panel">
      <div class="between mb-20px">
        <h2 class="panel-title">物品备忘</h2>
        <span class="muted">{{ modes[mode] }} · {{ list.length }} / 100</span>
      </div>
      <div class="flex gap-8px mb-12px">
        <SearchBox v-model="query" class="flex-1" placeholder="搜索要添加的物品" />
        <Tooltip text="添加数量"
          ><NumberInput aria-label="添加数量" class="!w-78px" v-model="quantity" :min="1" :max="9999"
        /></Tooltip>
      </div>
      <div
        v-if="query.trim()"
        class="item-results border border-line rounded-5px p-8px max-h-290px overflow-auto bg-[#12181a] my-12px"
      >
        <UiButton
          variant="raw"
          v-for="item in choices"
          :key="item.id"
          class="between w-full text-left py-9px px-12px rounded-4px hover:bg-[#232c2e]"
          :disabled="busy || +quantity <= 0"
          @click="add(item.id)"
        >
          <span>
            {{ item.name }}
            <small class="block mt-4px">{{ item.shortEN }}</small>
          </span>
          <Plus :size="16" class="text-amber" />
        </UiButton>
        <p v-if="!choices.length" class="muted">{{ pending ? '正在读取物品…' : '未找到匹配物品' }}</p>
      </div>
      <SearchBox v-if="list.length" v-model="filter" placeholder="筛选已记录物品" />
      <div
        v-for="{ id, count, item } in filtered"
        :key="id"
        class="memo-line align-row py-12px border-b border-line"
      >
        <span class="row-title flex-1">
          <strong class="row-name lt-sm:text-13px">{{ item?.name || id }}</strong>
          <small class="row-detail">{{ item?.shortEN }} · {{ money(item?.flea) }}</small>
        </span>
        <Stepper
          :value="count"
          :label="item?.name || id"
          :min="1"
          :max="9999"
          @change="saveMemoItem(id, $event)"
        />
        <UiButton
          variant="icon"
          class="w-24px sm:w-28px"
          :aria-label="'移除' + (item?.name || id)"
          :disabled="busy"
          @click="saveMemoItem(id, 0)"
        >
          <Trash2 :size="15" />
        </UiButton>
      </div>
      <EmptyState
        v-if="!filtered.length"
        :text="list.length ? '没有符合条件的记录' : '还没有物品，可从上方搜索添加'"
      />
      <p class="panel-text">重复添加会累加数量，每种最多 9,999 件。</p>
    </section>
  </div>
</template>
