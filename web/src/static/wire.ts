import type { Identity, TraderLevel } from '../types.ts'

export type Ref = string | { id: string } | null
export type Named = { id: string; name: string; normalizedName: string }
type Offer = { trader: Ref; priceRUB: number; minTraderLevel: number }
export type RawItem = Named & {
  shortName: string
  width: number
  height: number
  basePrice: number
  lastLowPrice: number
  avg24hPrice: number
  sellToTrader: Offer[]
  buyFromTrader: Offer[]
}
type Attributes = { tool?: boolean; foundInRaid?: boolean } | { name: string; value: unknown }[]
type Ingredient = { item: Ref; count: number; attributes?: Attributes }
export type Level = { level: number; itemRequirements: Ingredient[] }
export type RawCraft = {
  id: string
  station: Ref
  level: number
  duration: number
  requiredItems: Ingredient[]
  productItem: Ingredient
}
export type Position = { x: number; y?: number; z: number }
type Point = {
  name: string
  description: string
  faction: string
  lockType: string
  switchType: string
  key: Ref
  map: Ref
  needsPower: boolean
  position: Position
}
type RawMap = Named & Record<'extracts' | 'transits' | 'locks' | 'switches', Point[]>
type Edge = { task: Ref; status: string[]; type: string }
type Rewards = {
  items: Ingredient[]
  traderStanding: { trader: Ref; standing: number }[]
  offerUnlock: { trader: Ref; level: number; item: Ref }[]
  craftUnlock: { station: Ref; level: number; item: Ref }[]
  skillLevelReward: { skill: string; level: number }[]
  traderUnlock: Ref[]
  customization: (Named & { customizationTypeName: string })[]
  achievement: Ref[]
}
export type RawPrestigeCondition = {
  id: string
  description: string
  type: string
  optional: boolean
  playerLevel?: number
  task?: Ref
  status?: string[]
  skill?: string
  level?: number
  station?: Ref
  stationLevel?: number
  items?: Ref[]
  count?: number | null
  foundInRaid?: boolean
}
export type RawPrestige = {
  id: string
  name: string
  prestigeLevel: number
  conditions: RawPrestigeCondition[]
  rewards: Rewards
}
export type RawTask = Named & {
  factionName: string
  kappaRequired: boolean
  lightkeeperRequired: boolean
  restartable: boolean
  availableDelaySecondsMin: number
  availableDelaySecondsMax: number
  requiredPrestige: Ref
  traderRequirements: { trader: Ref; requirementType: string; compareMethod: string; value: number }[]
  failConditions: Edge[]
  taskRequirements: Edge[]
  otherRequirements: {
    type: string
    variableId: string
    compareMethod: string
    value: number
    traders: Ref[]
  }[]
  trader: Ref
  map: Ref
  wikiLink: string
  minPlayerLevel: number
  experience: number
  objectives: {
    id: string
    description: string
    type: string
    count: number
    foundInRaid: boolean
    optional: boolean
    items: Ref[]
    maps: Ref[]
    zones: Point[]
  }[]
  neededKeys: { map: Ref; keys: Ref[] }[]
  finishRewards: Rewards
}
export type Data = {
  items: { items: Record<string, RawItem> }
  tasks: {
    tasks: Record<string, RawTask>
    questItems: Record<string, Named>
    achievements: Record<string, Named>
    prestige: RawPrestige[]
  }
  maps: { maps: Record<string, RawMap> }
  traders: Record<string, Named & { levels: TraderLevel[] }>
  hideout: Record<string, Named & { levels: Level[] }>
  crafts: RawCraft[]
} & Record<`${'items' | 'tasks' | 'maps' | 'hideout' | 'traders'}_${'zh' | 'en'}`, Record<string, string>>
export const ref = (value?: Ref) => (typeof value === 'string' ? value : (value?.id ?? ''))
export const first = (...values: (string | undefined)[]) => values.find((s) => s?.trim()) ?? ''
export const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
export function attributes(raw?: Attributes) {
  if (!Array.isArray(raw)) return raw ?? {}
  return Object.fromEntries(raw.map((a) => [a.name, String(a.value).toLowerCase() === 'true']))
}
export function roundToEven(n: number) {
  const i = Math.floor(n)
  return (n - i === 0.5 ? i + Math.abs(i % 2) : Math.round(n)) || 0
}
export function translations(d: Partial<Data>, kind: 'items' | 'tasks' | 'maps' | 'hideout' | 'traders') {
  function names(key = '', fallback = '') {
    const english = first(d[`${kind}_en`]?.[key]?.trim(), fallback, key)
    const zh = d[`${kind}_zh`]?.[key]?.trim()
    return { name: !zh || zh === key ? english : zh, english }
  }
  function named(key: string, row: Named): Identity {
    const id = first(row.id, key)
    return { id, ...names(row.name, first(row.normalizedName, row.name, id)) }
  }
  return { names, named }
}
export type Text = ReturnType<typeof translations>
