import type { Item, Task } from '../types.ts'
import { actionable, byOrder, type TaskEval } from './engine.ts'

const place = /放置|标记|安放|藏匿|藏放|安装|部署|stash|plant|place|mark|locate.*marker|beacon|camera|jammer/i
const tool = /MS2000|Wi-Fi|无线摄像头|信号干扰器|干扰器|标记器|Marker|Camera|Jammer/i

export function buildRaidPrep(
  mapId: string,
  mapName: string,
  tasks: Task[],
  evals: Record<string, TaskEval>,
  items: Record<string, Item>,
) {
  const active = (t: Task) => evals[t.id].availability === 'active'
  const selected = tasks
    .filter(
      (t) =>
        t.stage !== 'track-fence-repair' &&
        t.maps.some((m) => m.id === mapId) &&
        evals[t.id] &&
        actionable(evals[t.id]),
    )
    .sort((a, b) => Number(active(b)) - Number(active(a)) || byOrder(a, b))
  const keys = new Map<string, { text: string; tasks: Task[] }>()
  const gear = new Map<string, { id: string; name: string; count: number; tasks: string[] }>()
  for (const task of selected) {
    for (const raw of task.keys) {
      const parts = raw.trim().split(/\s{2,}|[：:]\s*/)
      if (parts.length > 1 && parts.shift() !== mapName) continue
      const text = parts.join(' ').trim()
      if (!text) continue
      const entry = keys.get(text) ?? { text, tasks: [] as Task[] }
      if (!entry.tasks.includes(task)) entry.tasks.push(task)
      keys.set(text, entry)
    }
    for (const o of task.objectives) {
      if (o.optional) continue
      const placing = place.test(o.description) || place.test(o.english)
      for (const id of new Set(o.items)) {
        const item = items[id]
        if (!item || (!placing && !tool.test([item.name, item.english, item.short, item.shortEN].join(' '))))
          continue
        const entry = gear.get(id) ?? { id, name: item.name, count: 0, tasks: [] as string[] }
        entry.count += o.count || 1
        if (!entry.tasks.includes(task.name)) entry.tasks.push(task.name)
        gear.set(id, entry)
      }
    }
  }
  const activeCount = selected.filter(active).length
  return {
    mapId,
    mapName,
    tasks: selected,
    activeCount,
    availableCount: selected.filter((t) => evals[t.id].availability === 'available').length,
    keys: [...keys.values()],
    gearItems: [...gear.values()],
    mapHref: '#maps?map=' + encodeURIComponent(mapId),
  }
}
export type RaidPrep = ReturnType<typeof buildRaidPrep>
