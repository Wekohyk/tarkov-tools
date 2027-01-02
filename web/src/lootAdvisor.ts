import type { Item, Requirement, Source } from './types.ts'
import { nearStage } from './tasks/engine.ts'

export type LootUsage = {
  totalRequired: number
  owned: number
  shortage: number
  firCount: number
  firNeeded: boolean
  nearNeeded: boolean
  sources: Source[]
}

export function buildLootIndex(requirements: Requirement[], level: number, levels: Record<string, number>) {
  const index: Record<string, LootUsage> = Object.create(null)
  for (const row of requirements) {
    const pending = row.sources.filter((s) => !s.done)
    const required = pending.reduce((n, s) => n + s.count, 0)
    for (const id of new Set(row.choices?.length ? row.choices : [row.id])) {
      const usage = (index[id] ??= {
        totalRequired: 0,
        owned: 0,
        shortage: 0,
        firCount: 0,
        firNeeded: false,
        nearNeeded: false,
        sources: [],
      })
      usage.totalRequired += required
      if (!row.choices?.length) usage.owned = row.owned
      // Choice inventory belongs to its shared group, never to each alternative.
      usage.shortage += Math.max(0, required - row.owned)
      for (const s of pending) {
        usage.sources.push(s)
        if (s.fir) usage.firCount += s.count
        usage.nearNeeded ||=
          s.kind === 'task' ? nearStage(s.stage ?? '', level) : s.level === (levels[s.id] ?? 0) + 1
      }
      usage.firNeeded = usage.firCount > 0 && usage.shortage > 0
    }
  }
  return index
}

export function sellAdvice(item: Item) {
  const best = item.sell[0]
  if (item.flea != null && (!best || item.flea > best.price))
    return {
      channel: 'flea',
      label: '推荐挂跳蚤',
      detail: best ? '高于 ' + best.trader + ' 收购价' : '跳蚤可交易',
    } as const
  if (best)
    return {
      channel: 'trader',
      label: '直接卖给 ' + best.trader,
      detail: item.flea != null ? '商人收购价不低于跳蚤且免手续费' : '跳蚤禁售或暂无报价',
    } as const
  return { channel: 'none', label: '暂无报价', detail: '' } as const
}

export function keepVerdict(usage: LootUsage | undefined, item: Item) {
  const advice = sellAdvice(item)
  if (usage && usage.shortage > 0) {
    const when = usage.nearNeeded ? '近期急需，' : ''
    if (usage.firNeeded)
      return {
        kind: 'keep-fir',
        badge: '必留 FIR ×' + usage.shortage,
        summary: when + '任务或设施仍有缺口，其中 ' + usage.firCount + ' 件要求战局中获得。',
        advice,
      } as const
    return {
      kind: 'keep',
      badge: '建议留 ×' + usage.shortage,
      summary: when + '任务或设施仍有缺口，无 FIR 要求。',
      advice,
    } as const
  }
  if (usage && usage.totalRequired > 0)
    return {
      kind: 'owned',
      badge: '库存已够 · 可售',
      summary: '库存已满足当前需求，多余物品可出售。',
      advice,
    } as const
  return { kind: 'sell', badge: advice.label, summary: '未完成任务与藏身处均不需要', advice } as const
}
