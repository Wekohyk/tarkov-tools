import type { Task, Station, Source, Progress, Catalog, Requirement } from '../types.ts'
import { compare, ref, roundToEven, attributes, type Level } from './wire.ts'

export async function taskSources(t: Task) {
  const sources = new Map<string, Source>()
  for (const o of t.objectives) {
    if (o.optional || o.count <= 0 || !o.items.length) continue
    let item = o.items[0],
      choices: string[] | undefined
    if (o.items.length > 1) {
      choices = [...o.items].sort()
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(choices.join('\0')))
      item =
        'choice:' +
        t.id +
        ':' +
        Array.from(new Uint8Array(hash, 0, 12), (x) => x.toString(16).padStart(2, '0')).join('')
    }
    const prev = sources.get(item)
    sources.set(item, {
      key: 'task|' + t.id + '|' + item,
      id: t.id,
      kind: 'task',
      stage: t.stage,
      title: t.name,
      detail: prev && prev.count >= o.count ? prev.detail : o.description,
      item,
      choices,
      count: Math.max(prev?.count ?? 0, o.count),
      fir: !!(prev?.fir || o.fir),
      done: false,
    })
  }
  return [...sources.values()]
}
export function levelSources(s: Station, l: Level) {
  const sources = new Map<string, Source>()
  for (const i of l.itemRequirements ?? []) {
    const item = ref(i.item),
      count = roundToEven(i.count),
      prev = sources.get(item)
    if (!item || count <= 0) continue
    sources.set(item, {
      key: ['hideout', s.id, l.level, item].join('|'),
      id: s.id,
      kind: 'hideout',
      title: s.name,
      level: l.level,
      detail: '升级至 ' + l.level + ' 级',
      item,
      count: (prev?.count ?? 0) + count,
      fir: !!(prev?.fir || attributes(i.attributes).foundInRaid),
      done: false,
    })
  }
  return [...sources.values()]
}
export function checklist(c: Catalog, sources: Source[], p: Progress, filter = '') {
  const rows = new Map<string, Requirement>()
  for (const s of sources) {
    if (filter && filter !== s.kind) continue
    if (s.kind === 'task') {
      const f = c.tasks[s.id]?.faction
      if (
        [2, 3].includes(p.tasks[s.id]) ||
        (f && f !== 'Any' && p.profile?.faction && p.profile.faction !== f)
      )
        continue
    } else if ((s.level ?? 0) <= (p.levels[s.id] ?? 0)) continue
    const id = s.item
    let row = rows.get(id)
    if (!row) {
      row = {
        id,
        name: s.choices?.length ? s.detail || '任选物品' : c.items[id]?.name || id,
        choices: s.choices,
        owned: p.inventory[id] ?? 0,
        required: 0,
        fir: false,
        sources: [],
        estimate: null,
        shortage: 0,
      }
      rows.set(id, row)
    }
    const done = p.done[s.key] === 1
    if (!done) {
      row.required += s.count
      row.fir ||= s.fir
    }
    row.sources.push({ ...s, done })
  }
  for (const row of rows.values()) {
    row.shortage = Math.max(0, row.required - row.owned)
    const price = c.items[row.id]?.flea
    if (price != null) row.estimate = row.shortage * price
  }
  return [...rows.values()].sort((a, b) => compare(a.id, b.id))
}
