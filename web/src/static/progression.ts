import type { Identity, Mode, Task } from '../types.ts'
import { compare, first, type Data } from './wire.ts'

const stages = [
  's0a',
  's0b',
  's0c',
  's1',
  's2',
  's3',
  's4',
  'track-btr',
  'track-lk',
  'track-ref',
  'track-fence',
  'track-fence-repair',
  'track-icebreaker',
  'track-pve-light',
]
const priority = [
  'prapor',
  'therapist',
  'skier',
  'peacekeeper',
  'mechanic',
  'ragman',
  'jaeger',
  'fence',
  'btr-driver',
  'lightkeeper',
  'ref',
]
const btr = [
  'a-helping-hand',
  'the-higher-they-fly',
  'forge-a-friendship',
  'another-shipping-delay',
  'simple-side-job',
  'order-from-outside',
]
const xpStage = (xp: number) => (xp >= 45000 ? 's3' : xp >= 19000 ? 's2' : xp >= 6500 ? 's1' : 's0c')
function main(t: Task, variable: string) {
  if (!t.level && variable) return variable
  if (t.level >= 45) return 's4'
  if (t.level >= 33) return 's3'
  if (t.level >= 17) return 's2'
  if (t.level >= 5) return 's1'
  if (t.level === 1 && t.maps.length === 1 && t.maps[0].id === 'ground-zero') return 's0a'
  if (!t.level && !t.prerequisites.length && t.experience >= 6500) return xpStage(t.experience)
  return 's0b'
}
type Tasks = Record<string, Task>
export function assignStages(tasks: Tasks, mode: Mode, d: Partial<Data>) {
  const names: Record<string, string> = Object.create(null),
    children: Record<string, string[]> = Object.create(null)
  for (const [k, t] of Object.entries(d.tasks?.tasks ?? {})) names[first(t.id, k)] = t.normalizedName || ''
  const trader = (n: Identity) => first(d.traders?.[n.id]?.normalizedName, n.english.toLowerCase(), n.id)
  const pools: Record<string, number[]> = Object.create(null),
    tiers: Record<string, string> = Object.create(null)
  const thresholds: Record<string, number> = Object.create(null),
    tracks: Record<string, string> = Object.create(null)
  for (const t of Object.values(tasks)) {
    for (const p of t.prerequisites) if (tasks[p.id]) (children[p.id] ??= []).push(t.id)
    for (const r of t.otherRequirements)
      if (r.type === 'globalVariable' && r.variableId) (pools[r.variableId] ??= []).push(t.experience)
  }
  for (const [id, xp] of Object.entries(pools)) {
    xp.sort((a, b) => a - b)
    tiers[id] = xpStage((xp[(xp.length - 1) >> 1] + xp[xp.length >> 1]) / 2)
  }
  for (const t of Object.values(tasks)) {
    const id = t.id,
      name = names[id] || '',
      who = trader(t.trader)
    let variable = ''
    for (const r of t.otherRequirements)
      if (r.type === 'globalVariable' && tiers[r.variableId]) {
        if (tiers[r.variableId] > variable) variable = tiers[r.variableId]
        thresholds[id] = Math.max(thresholds[id] ?? 0, r.value)
      }
    t.stage = name === 'collector' ? 's3' : main(t, variable)
    if (mode === 'pve' && name.startsWith('to-the-light-')) tracks[id] = 'track-pve-light'
    else if (name.startsWith('make-amends')) tracks[id] = 'track-fence-repair'
    else if (who === 'ref' || t.unlocksTraders?.some((n) => trader(n) === 'ref')) tracks[id] = 'track-ref'
    else if (name === 'information-source') tracks[id] = 'track-lk'
    else if (name === 'establish-contact') tracks[id] = 'track-fence'
    else if (
      name !== 'sensory-analysis-part-2' &&
      (who === 'btr-driver' || btr.includes(name) || name.startsWith('shipping-delay'))
    )
      tracks[id] = 'track-btr'
    else if (
      !t.level &&
      !variable &&
      !t.prerequisites.length &&
      t.maps.length === 1 &&
      t.maps[0].id === 'icebreaker'
    )
      tracks[id] = 'track-icebreaker'
    for (const r of t.traderRequirements)
      if (trader(r.trader) === 'fence' && r.type === 'reputation') {
        if (r.value < 0 && ['<', '<='].includes(r.compare)) tracks[id] = 'track-fence-repair'
        if (r.value >= 4 && ['>', '>='].includes(r.compare)) tracks[id] = 'track-fence'
      }
  }
  for (const track of stages.slice(7)) {
    const queue = Object.keys(tracks).filter((id) => tracks[id] === track)
    for (const id of queue) {
      const next = [...(children[id] ?? [])]
      if (track === 'track-ref') next.push(...tasks[id].prerequisites.map((p) => p.id))
      for (const child of next) {
        if (
          !tasks[child] ||
          tracks[child] ||
          names[child] === 'collector' ||
          (track === 'track-btr' && names[child] === 'sensory-analysis-part-2')
        )
          continue
        tracks[child] = track
        queue.push(child)
      }
    }
  }
  for (const [id, stage] of Object.entries(tracks)) tasks[id].stage = stage
  orderTasks(tasks, children, thresholds, names, trader)
}

export function orderTasks(
  tasks: Tasks,
  children: Record<string, string[]>,
  thresholds: Record<string, number>,
  names: Record<string, string>,
  trader: (n: Identity) => string,
) {
  const pending = new Map<string, number>(),
    depth: Record<string, number> = Object.create(null),
    priorities: Record<string, number> = Object.create(null)
  for (const t of Object.values(tasks)) {
    pending.set(t.id, 0)
    const i = priority.indexOf(trader(t.trader))
    priorities[t.id] = i < 0 ? priority.length : i
  }
  for (const ids of Object.values(children)) for (const id of ids) pending.set(id, pending.get(id)! + 1)
  const rank = (id: string) =>
    names[id] === 'collector' ? 2 * stages.indexOf('s3') + 1 : 2 * stages.indexOf(tasks[id].stage)
  const weight = (id: string) => thresholds[id] ?? depth[id] ?? 0
  function cmp(a: string, b: string) {
    return (
      rank(a) - rank(b) ||
      tasks[a].level - tasks[b].level ||
      weight(a) - weight(b) ||
      priorities[a] - priorities[b] ||
      compare(tasks[a].name, tasks[b].name) ||
      compare(a, b)
    )
  }
  const ready = [...pending.keys()].filter((id) => !pending.get(id))
  // Break cycles deterministically without dropping the rest of the graph.
  for (let order = 1; pending.size; order++) {
    if (!ready.length) ready.push([...pending.keys()].sort(cmp)[0])
    const id = ready.sort(cmp).shift()!,
      t = tasks[id]
    pending.delete(id)
    t.stageOrder = order
    for (const child of children[id] ?? []) {
      if (!pending.has(child)) continue
      depth[child] = Math.max(depth[child] ?? 0, (depth[id] ?? 0) + 1)
      const v = tasks[child]
      if (
        names[child] !== 'collector' &&
        t.stage.startsWith('s') &&
        v.stage.startsWith('s') &&
        rank(child) < rank(id)
      )
        v.stage = t.stage
      pending.set(child, pending.get(child)! - 1)
      if (!pending.get(child)) ready.push(child)
    }
  }
}
