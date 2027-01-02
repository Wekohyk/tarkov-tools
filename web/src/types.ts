export const modes = { regular: 'PVP', pve: 'PVE', 'pvp-season': '赛季服' } as const
export type Mode = keyof typeof modes
export const pageLabels = {
  maps: '地图',
  market: '市场',
  tasks: '任务',
  checklist: '清单',
  hideout: '藏身处利润',
  cultist: '邪教圈',
  memo: '备忘录',
  settings: '设置与数据',
} as const
export type Page = keyof typeof pageLabels
export type Style = '2d' | 'satellite' | '3d'
export type FocusBounds = { minU: number; minV: number; maxU: number; maxV: number }
export type MapAttribution = {
  author: string
  translator?: string
  sourceUrl: string
  license: string
  licenseUrl: string
  uploader?: string
  licenseNote?: string
}
export type Layer = {
  id: string
  name: string
  overlay?: string
  image?: string
  kind?: string
  language?: string
  version?: string
  note?: string
  sourceUrl?: string
  width?: number
  height?: number
  focusBounds?: FocusBounds
  coverage?: number
}
export type BaseMap = {
  image: string
  surfaceName: string
  layers: Layer[]
  styleName?: string
  kind?: string
  subtitle?: string
  defaultLayerId?: string
  supportsMarkers?: boolean
  supportsLandmarks?: boolean
  supportsPins?: boolean
  attribution?: MapAttribution
}
export type MapSpec = {
  id: string
  name: string
  subtitle: string
  players: string
  duration: string
  note?: string
  styles: { '2d': BaseMap; satellite?: BaseMap; '3d'?: BaseMap }
}
export type Landmark = {
  id: string
  name: string
  enName: string
  aliases?: string[]
  tier: number
  u: number
  v: number
}
export type RecentRecordKind = 'page' | 'map' | 'task' | 'item'
export type RecentRecord = {
  kind: RecentRecordKind
  id: string
  label: string
  sublabel?: string
  hash: string
  mode?: Mode
  at: number
  device?: string
}
export type LastActivity = {
  page?: Page
  hash?: string
  mapId?: string
  taskId?: string
  taskName?: string
  mode?: Mode
  at: number
  device?: string
}
export type AccountUser = {
  id: string
  username: string
  displayName: string
  createdAt: number
}
export type DeviceSession = {
  id: string
  deviceName: string
  createdAt: number
  lastSeenAt: number
  expiresAt: number
  current: boolean
}
export type AuthInfo = {
  accountEnabled: boolean
  authenticated: boolean
  user: AccountUser | null
  currentSessionId?: string
  hasLegacyData?: boolean
}
export type Config = {
  auth?: AuthInfo
  storage?: 'd1'
  maps: MapSpec[]
  protected: boolean
  urls: string[]
  landmarks?: Record<string, Landmark[]>
}
export type Pin = {
  id: string
  mapId: string
  layerId: string
  mapStyle: Style
  u: number
  v: number
  label: string
  note: string
  color: string
  createdAt: number
}
export type Marker = {
  type: 'extract' | 'transit' | 'lock' | 'switch' | 'task' | 'pin'
  label: string
  english?: string
  detail: string
  faction?: string
  taskId?: string
  u: number
  v: number
  pin?: Pin
}
export type Viewport = { scale: number; offsetX: number; offsetY: number }
export type Visibility = Record<Marker['type'], boolean>
export type MapView = {
  style?: Style
  layerId?: string
  showLandmarks?: boolean
  enhanceMap?: boolean
  visible?: Partial<Visibility>
  viewport?: Viewport
  taskId?: string
}
export type Settings = {
  lastPage?: Page
  lastHash?: string
  completePrerequisites?: boolean
  lastActivity?: LastActivity
  recentRecords?: RecentRecord[]
  mode?: Mode
  mapId?: string
  panelHidden?: boolean
  maps?: Record<string, MapView>
}
export type Identity = { id: string; name: string; english: string }
export type Offer = { trader: string; price: number; level?: number }
export type Price = number | null
export type Item = Identity & {
  short: string
  shortEN: string
  width: number
  height: number
  base: Price
  flea: Price
  average: Price
  perSlot: Price
  sell: Offer[]
  buy: Offer[]
}
export type Objective = {
  id: string
  description: string
  english: string
  optional: boolean
  fir: boolean
  count: number
  items: string[]
}
export type Dependency = { id: string; conditions: string[] | null }
export type TraderLevel = {
  level: number
  requiredPlayerLevel: number
  requiredReputation: number
  requiredCommerce: number
}
export type Trader = Identity & { normalizedName?: string; levels: TraderLevel[] }
export type TraderRequirement = { trader: Identity; type: string; compare: string; value: number }
export type OtherRequirement = {
  type: string
  variableId: string
  compare: string
  value: number
  traders: Identity[]
}
export type StandingReward = { trader: Identity; standing: number }
export type Faction = 'USEC' | 'BEAR'
export type Edition = 'standard' | 'left-behind' | 'prepare-for-escape' | 'eod' | 'unheard'
export type PlayerProfile = {
  level: number
  faction: Faction
  edition: Edition
  prestige: number
  repOverrides: Record<string, number>
}
export function playerProfile(progress: Pick<Progress, 'profile'>): PlayerProfile {
  return {
    level: 1,
    faction: 'USEC',
    edition: 'standard',
    prestige: 0,
    ...progress.profile,
    repOverrides: progress.profile?.repOverrides ?? {},
  }
}
export type Task = Identity & {
  experience: number
  faction: Faction | 'Any'
  kappa: boolean
  lightkeeper: boolean
  restartable: boolean
  delayMin?: number
  delayMax?: number
  requiredPrestige?: number
  traderRequirements: TraderRequirement[]
  failOnTasks: Dependency[]
  otherRequirements: OtherRequirement[]
  standingRewards: StandingReward[]
  unlocksTraders?: Identity[]
  stage: string
  stageOrder: number
  trader: Identity
  maps: Identity[]
  level: number
  wiki: string
  objectives: Objective[]
  prerequisites: Dependency[]
  keys: string[]
  rewards: string[]
}
export type Source = {
  stage?: string
  item: string
  choices?: string[]
  level?: number
  id: string
  key: string
  kind: 'task' | 'hideout'
  title: string
  detail: string
  count: number
  fir: boolean
  done: boolean
}
export type Requirement = {
  id: string
  name: string
  choices?: string[]
  required: number
  owned: number
  shortage: number
  estimate: Price
  fir: boolean
  sources: Source[]
}
export type Material = { id: string; count: number; tool: boolean; unit: Price; source: string }
export type Craft = {
  id: string
  station: string
  level: number
  duration: number
  inputs: Material[]
  output: Material
  cost: Price
  fleaFee: Price
  revenue: Price
  profit: Price
  hourly: Price
}
export type Station = Identity & { maxLevel: number }
export type RecipeItem = { id: string; name: string; englishName: string; count: number }
export type Recipe = {
  title: string
  durationMinutes: number
  restriction: string
  inputs: RecipeItem[]
  rewardGroups: { random: boolean; items: RecipeItem[] }[]
}
export type PrestigeCondition = {
  id: string
  type: 'playerLevel' | 'taskStatus' | 'skill' | 'hideoutStation' | 'haveItem' | string
  description: string
  english?: string
  playerLevel?: number
  taskId?: string
  taskStatus?: string[]
  skill?: string
  skillLevel?: number
  stationId?: string
  stationName?: string
  stationLevel?: number
  itemIds?: string[]
  itemName?: string
  count?: number
  fir?: boolean
}

export type PrestigeTier = {
  id: string
  level: number
  name: string
  conditions: PrestigeCondition[]
  rewards: string[]
}

export type Catalog = {
  prestiges?: PrestigeTier[]
  traders?: Record<string, Trader>
  mode: Mode
  updatedAt: number
  stale: string[]
  missing: string[]
  issues?: Record<string, string>
  items: Record<string, Item>
  tasks: Record<string, Task>
  stations: Record<string, Station>
  crafts: Craft[]
  markers: Record<string, Marker[]>
}
export type Progress = {
  profile?: PlayerProfile
  tasks: Record<string, number>
  levels: Record<string, number>
  inventory: Record<string, number>
  done: Record<string, number>
  memoItems: Record<string, number>
  memo: string
  pins: Pin[]
  settings: Settings
}
export type Field = 'tasks' | 'levels' | 'inventory' | 'done'
