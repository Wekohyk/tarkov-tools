export const modes = { regular: 'PVP', pve: 'PVE', 'pvp-season': '赛季服' } as const
export type Mode = keyof typeof modes
export type Page = 'maps' | 'market' | 'tasks' | 'checklist' | 'hideout' | 'cultist' | 'memo' | 'settings'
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
export type Config = {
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
export type Task = Identity & {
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
export type Catalog = {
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
