import type { Catalog, PrestigeCondition, PrestigeTier, Identity, Mode, Source, Task } from '../types.ts'
import type { Atlas } from './atlas.ts'
import {
  first,
  ref,
  roundToEven,
  compare,
  translations,
  type Data,
  type RawPrestige,
  type RawTask,
  type Ref,
} from './wire.ts'
import { marketItem, calculateCraft } from './market.ts'
import { levelSources, taskSources } from './checklist.ts'
import { assignStages } from './progression.ts'
import { buildMarkers } from './markers.ts'

function wikiLink(raw: string) {
  try {
    const u = new URL(raw)
    if (u.protocol === 'https:' && !u.username && !u.password && /\.(fandom\.com|wiki\.gg)$/.test(u.hostname))
      return raw
  } catch {}
  return ''
}
type Names = Record<string, Identity>
function rewardItem(v: Ref, d: Partial<Data>, c: Catalog) {
  const id = ref(v),
    q = d.tasks?.questItems?.[id]
  return c.items[id]?.name ?? (q ? translations(d, 'tasks').names(q.name, q.normalizedName).name : id)
}

function formatRewards(f: RawTask['finishRewards'], d: Partial<Data>, c: Catalog, traders: Names) {
  const rewards: string[] = []
  const item = (v: Ref) => rewardItem(v, d, c)
  const tr = translations(d, 'tasks')
  const who = (v: Ref) => traders[ref(v)]?.name ?? ''
  for (const v of f?.items ?? []) rewards.push(item(v.item) + ' × ' + roundToEven(v.count))
  for (const v of f?.traderStanding ?? []) {
    const standing = v.standing || 0
    rewards.push(who(v.trader) + ' 声望 ' + (standing >= 0 ? '+' : '') + standing.toFixed(2))
  }
  for (const v of f?.offerUnlock ?? [])
    rewards.push(who(v.trader) + ' ' + (v.level || 0) + ' 级可购买 ' + item(v.item))
  for (const v of f?.craftUnlock ?? [])
    rewards.push(
      (c.stations[ref(v.station)]?.name ?? '') + ' ' + (v.level || 0) + ' 级可制作 ' + item(v.item),
    )
  for (const v of f?.skillLevelReward ?? []) rewards.push(v.skill + ' +' + (v.level || 0) + ' 级')
  for (const v of f?.traderUnlock ?? []) rewards.push('解锁商人 ' + who(v))
  for (const v of f?.customization ?? []) {
    let label = tr.names(v.name, v.normalizedName).name
    if (!label || label === v.id + ' Name') label = tr.names(v.customizationTypeName, '未命名外观').name
    rewards.push('外观 · ' + label)
  }
  for (const v of f?.achievement ?? []) {
    const a = d.tasks?.achievements?.[ref(v)]
    rewards.push('成就 · ' + tr.names(a?.name, first(a?.normalizedName, ref(v))).name)
  }
  return rewards
}

function makePrestige(p: RawPrestige, d: Partial<Data>, c: Catalog, traders: Names): PrestigeTier {
  const tr = translations(d, 'tasks')
  const name = tr.names(p.name).name
  const conditions = (p.conditions ?? []).map((r): PrestigeCondition => {
    const { name: description, english } = tr.names(r.description, r.description)
    const x = { id: r.id, type: r.type, description, ...(english && { english }) }
    const count = roundToEven(r.count ?? 0)
    switch (r.type) {
      case 'playerLevel':
        return { ...x, playerLevel: r.playerLevel || (count > 0 ? count : undefined) }
      case 'taskStatus':
        return { ...x, taskId: ref(r.task), taskStatus: r.status }
      case 'skill':
        return { ...x, skill: r.skill, skillLevel: r.level }
      case 'hideoutStation': {
        const stationId = ref(r.station)
        return { ...x, stationId, stationName: c.stations[stationId]?.name, stationLevel: r.stationLevel }
      }
      case 'haveItem': {
        const itemIds = (r.items ?? []).map(ref).filter(Boolean)
        return {
          ...x,
          itemIds,
          itemName: c.items[itemIds[0]]?.name,
          count,
          ...(r.foundInRaid && { fir: true }),
        }
      }
      default:
        return x
    }
  })
  return {
    id: p.id,
    level: p.prestigeLevel,
    name: !name || name === p.name ? '转生 ' + p.prestigeLevel : name,
    conditions,
    rewards: formatRewards(p.rewards, d, c, traders),
  }
}

function makeTask(key: string, r: RawTask, d: Partial<Data>, c: Catalog, traders: Names, maps: Names): Task {
  const tr = translations(d, 'tasks'),
    faction = r.factionName?.toUpperCase(),
    prestige = ref(r.requiredPrestige)
  function resolve(names: Names, value: Ref) {
    const id = ref(value)
    return names[id] ?? { id, name: id, english: id }
  }
  const trader = (v: Ref) => resolve(traders, v)
  const locations = new Map<string, Identity>()
  function addMap(v: Ref) {
    if (ref(v)) {
      const n = resolve(maps, v)
      if (!locations.has(n.id)) locations.set(n.id, n)
    }
  }
  addMap(r.map)
  const objectives = (r.objectives ?? []).map((o, i) => {
    o.maps?.forEach(addMap)
    o.zones?.forEach((z) => addMap(z.map))
    const { name, english } = tr.names(o.description, first(o.description, o.type))
    return {
      id: first(o.id, String(i)),
      description: name,
      english,
      optional: !!o.optional,
      fir: !!o.foundInRaid,
      count: o.count || 0,
      items: [...new Set(o.items?.map(ref).filter(Boolean))],
    }
  })
  const keys: string[] = [],
    rewards: string[] = []
  for (const s of r.neededKeys ?? []) {
    addMap(s.map)
    if (s.keys?.length)
      keys.push(
        ((maps[ref(s.map)]?.name ?? '') + '  ' + s.keys.map((v) => rewardItem(v, d, c)).join(' / ')).trim(),
      )
  }
  const f = r.finishRewards
  if (r.experience > 0) rewards.push('经验 +' + r.experience)
  rewards.push(...formatRewards(f, d, c, traders))
  const standingRewards = (f?.traderStanding ?? []).map((v) => ({
    trader: trader(v.trader),
    standing: v.standing || 0,
  }))
  const edges = (rows: RawTask['taskRequirements'] = []) =>
    (rows ?? []).filter((e) => ref(e.task)).map((e) => ({ id: ref(e.task), conditions: e.status ?? null }))
  const requiredPrestige = prestige && d.tasks?.prestige?.find((p) => p.id === prestige)?.prestigeLevel
  return {
    ...tr.named(key, r),
    experience: r.experience || 0,
    level: r.minPlayerLevel || 0,
    trader: trader(r.trader),
    faction: faction === 'USEC' || faction === 'BEAR' ? faction : 'Any',
    kappa: !!r.kappaRequired,
    lightkeeper: !!r.lightkeeperRequired,
    restartable: !!r.restartable,
    ...(r.availableDelaySecondsMin && { delayMin: r.availableDelaySecondsMin }),
    ...(r.availableDelaySecondsMax && { delayMax: r.availableDelaySecondsMax }),
    ...(requiredPrestige && { requiredPrestige }),
    ...(f?.traderUnlock?.length && { unlocksTraders: f.traderUnlock.map(trader) }),
    traderRequirements: (r.traderRequirements ?? []).map((x) => ({
      trader: trader(x.trader),
      type: x.requirementType || '',
      compare: x.compareMethod || '',
      value: x.value || 0,
    })),
    otherRequirements: (r.otherRequirements ?? []).map((x) => ({
      type: x.type || '',
      variableId: x.variableId || '',
      compare: x.compareMethod || '',
      value: x.value || 0,
      traders: (x.traders ?? []).map(trader),
    })),
    failOnTasks: edges(r.failConditions?.filter((x) => x.type === 'taskStatus')),
    prerequisites: edges(r.taskRequirements),
    standingRewards,
    keys,
    rewards,
    objectives,
    maps: [...locations.values()],
    stage: '',
    stageOrder: 0,
    wiki: wikiLink(r.wikiLink),
  }
}

export async function buildCatalog(mode: Mode, d: Partial<Data>, atlas: Atlas) {
  const traders: Names = Object.create(null),
    maps: Names = Object.create(null),
    requirements: Source[] = []
  const catalog: Catalog = {
    mode,
    updatedAt: 0,
    missing: [],
    stale: [],
    items: Object.create(null),
    tasks: Object.create(null),
    stations: Object.create(null),
    traders: Object.create(null),
    crafts: [],
    markers: {},
  }
  for (const [k, r] of Object.entries(d.traders ?? {})) {
    const n = translations(d, 'traders').named(k, r)
    traders[n.id] = n
    const levels = (r.levels ?? []).map((l) => ({
      level: l.level || 0,
      requiredPlayerLevel: l.requiredPlayerLevel || 0,
      requiredReputation: l.requiredReputation || 0,
      requiredCommerce: l.requiredCommerce || 0,
    }))
    catalog.traders![n.id] = { ...n, levels: levels.sort((a, b) => a.level - b.level) }
  }
  const tr = translations(d, 'items')
  for (const [k, r] of Object.entries(d.items?.items ?? {})) {
    const item = marketItem(k, r, tr, traders)
    catalog.items[item.id] = item
  }
  for (const [k, r] of Object.entries(d.hideout ?? {})) {
    const station = { ...translations(d, 'hideout').named(k, r), maxLevel: 0 }
    for (const l of r.levels ?? []) {
      station.maxLevel = Math.max(station.maxLevel, l.level)
      requirements.push(...levelSources(station, l))
    }
    catalog.stations[station.id] = station
  }
  for (const r of d.crafts ?? [])
    if (r.id && ref(r.station) && ref(r.productItem?.item) && roundToEven(r.productItem.count) > 0)
      catalog.crafts.push(calculateCraft(r, catalog.items))
  for (const [k, r] of Object.entries(d.maps?.maps ?? {})) {
    const n = translations(d, 'maps').named(k, r),
      slug = first(r.normalizedName, n.id)
    n.id = slug === 'ground-zero-21' ? 'ground-zero' : slug === 'night-factory' ? 'factory' : slug
    maps[k] = maps[first(r.id, k)] = n
    if (!maps[n.id] || r.normalizedName === n.id) maps[n.id] = n
  }
  for (const [k, r] of Object.entries(d.tasks?.tasks ?? {})) {
    const task = makeTask(k, r, d, catalog, traders, maps)
    catalog.tasks[task.id] = task
  }
  if (d.tasks?.prestige?.length)
    catalog.prestiges = d.tasks.prestige
      .map((p) => makePrestige(p, d, catalog, traders))
      .sort((a, b) => a.level - b.level)
  assignStages(catalog.tasks, mode, d)
  for (const rows of await Promise.all(Object.values(catalog.tasks).map(taskSources)))
    requirements.push(...rows)
  requirements.sort((a, b) => compare(a.key, b.key))
  buildMarkers(catalog, d, atlas, maps)
  return { catalog, requirements }
}
