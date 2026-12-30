<script setup lang="ts">
import { Wrench } from '@lucide/vue'
import { amount, money } from './format'
import type { Craft, Item } from './types'
import AddMemo from './ui/AddMemo.vue'

defineProps<{ craft: Craft; items: Record<string, Item> }>()
</script>

<template>
  <div class="expanded grid md:grid-cols-2 gap-14px md:gap-24px xl:gap-36px">
    <div>
      <h2 class="expanded-title">原料与工具</h2>
      <div v-for="(m, i) in craft.inputs" :key="i" class="line items-start">
        <span>
          <span v-if="m.tool" class="badge mr-6px">
            <Wrench :size="11" />
            工具
          </span>
          {{ items[m.id]?.name || m.id }} × {{ m.count }}
          <small class="block mt-4px">
            {{ m.source || '暂无报价' }}{{ m.unit != null ? ' · ' + money(m.unit) + '/件' : '' }}
          </small>
        </span>
        <b class="line-value">{{ m.tool ? '不计成本' : money(m.unit === null ? null : m.unit * m.count) }}</b>
      </div>
      <p v-if="!craft.inputs.length" class="text-muted">无物品消耗</p>
      <div class="line-total">
        <span>原料成本</span>
        <b class="line-value">{{ money(craft.cost) }}</b>
      </div>
    </div>
    <div>
      <h2 class="expanded-title">出售方案</h2>
      <div class="line">
        <span>最佳渠道</span>
        <b class="line-value">{{ craft.output.source || '缺少价格' }}</b>
      </div>
      <div class="line">
        <span>出售单价</span>
        <b class="line-value">{{ money(craft.output.unit) }}</b>
      </div>
      <div class="line">
        <span>
          跳蚤手续费{{ craft.output.source && craft.output.source !== '跳蚤市场' ? '（仅供参考）' : '' }}
        </span>
        <b class="line-value">{{ money(craft.fleaFee) }}</b>
      </div>
      <div class="line">
        <span>出售净收入</span>
        <b class="line-value">{{ money(craft.revenue) }}</b>
      </div>
      <div class="line-total">
        <span>净利润</span>
        <b class="line-value">{{ amount(craft.profit) }}</b>
      </div>
      <p v-if="craft.profit === null" class="text-muted">原料或产物缺少可用报价，暂不估算利润。</p>
      <AddMemo v-if="items[craft.output.id]" :item="items[craft.output.id]" />
    </div>
  </div>
</template>
