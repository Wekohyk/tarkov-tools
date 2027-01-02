import {
  modes,
  playerProfile,
  type Mode,
  type PlayerProfile,
  type Progress,
  type Pin,
  type Settings,
  type Style,
} from './types.ts'

// Both storage engines validate v1 records against the same rules without loading the public catalog.
export const localBackupKey = 'tarkov-toolbox:v1'
export const limits = { tasks: 3, levels: 100, inventory: 2147483647, done: 1, memoItems: 9999 }
export type Personal = Omit<Progress, 'memo' | 'settings' | 'pins'>
export type Backup = {
  version: 1
  modes: Record<Mode, Personal>
  memo: string
  pins: Pin[]
  settings: Settings
}
type MapRules = {
  byId: { has(id: string): boolean }
  hasLayer(id: string, style: Style, layer: string): boolean
}

export class ValidationError extends Error {}
export function check(ok: unknown, message = '数据不符合要求'): asserts ok {
  if (!ok) throw new ValidationError(message)
}
export function object(value: unknown, fields?: string[]) {
  check(value && typeof value === 'object' && !Array.isArray(value))
  if (fields) check(Object.keys(value).every((k) => fields.includes(k)))
}
const range = (n: number, min: number, max: number) => Number.isFinite(n) && n >= min && n <= max
export const integer = (n: number, min: number, max: number) => Number.isInteger(n) && range(n, min, max)
export const validId = (s: string) => typeof s === 'string' && /^[a-zA-Z0-9_:.|/-]{1,300}$/.test(s)
export const text = (s: string, n: number) =>
  typeof s === 'string' && s.length <= 2 * n && !/[\0\p{Cs}]/u.test(s) && [...s].length <= n
export const boolean = (b: unknown) => b === undefined || typeof b === 'boolean'
export function validateSettings(s: Settings, a: MapRules) {
  object(s, [
    'mode',
    'mapId',
    'panelHidden',
    'maps',
    'lastPage',
    'lastHash',
    'completePrerequisites',
    'lastActivity',
    'recentRecords',
  ])
  const page = (p: string) =>
    ['maps', 'market', 'tasks', 'checklist', 'hideout', 'cultist', 'memo', 'settings'].includes(p)
  const hash = (h: string) => text(h, 300) && h.startsWith('#')
  function activity(v: { at: number; device?: string; mode?: Mode }) {
    check(Number.isSafeInteger(v.at) && v.at > 0)
    check(v.device === undefined || text(v.device, 80))
    check(v.mode === undefined || (typeof v.mode === 'string' && Object.hasOwn(modes, v.mode)))
  }
  check(s.lastPage === undefined || page(s.lastPage))
  check(s.lastHash === undefined || hash(s.lastHash))
  check(boolean(s.completePrerequisites))
  const v = s.lastActivity
  if (v !== undefined) {
    object(v, ['page', 'hash', 'mapId', 'taskId', 'taskName', 'mode', 'at', 'device'])
    activity(v)
    check(v.page === undefined || page(v.page))
    check(v.hash === undefined || hash(v.hash))
    check(v.mapId === undefined || a.byId.has(v.mapId))
    check(v.taskId === undefined || validId(v.taskId))
    check(v.taskName === undefined || text(v.taskName, 120))
  }
  if (s.recentRecords !== undefined) {
    check(Array.isArray(s.recentRecords) && s.recentRecords.length <= 20)
    for (const r of s.recentRecords) {
      object(r, ['kind', 'id', 'label', 'sublabel', 'hash', 'mode', 'at', 'device'])
      activity(r)
      check(['page', 'map', 'task', 'item'].includes(r.kind) && hash(r.hash))
      check(text(r.id, 300) && r.id.trim() && text(r.label, 120) && r.label.trim())
      check(r.sublabel === undefined || text(r.sublabel, 120))
    }
  }
  check(s.mode === undefined || (typeof s.mode === 'string' && Object.hasOwn(modes, s.mode)))
  check((s.mapId === undefined || a.byId.has(s.mapId)) && boolean(s.panelHidden))
  if (s.maps === undefined) return
  object(s.maps)
  for (const [id, v] of Object.entries(s.maps)) {
    object(v, ['style', 'layerId', 'visible', 'viewport', 'taskId', 'showLandmarks', 'enhanceMap'])
    check(a.byId.has(id) && boolean(v.showLandmarks) && boolean(v.enhanceMap))
    if (v.style !== undefined || v.layerId !== undefined)
      check(v.style && v.layerId && a.hasLayer(id, v.style, v.layerId))
    if (v.taskId !== undefined) check(v.taskId === '' || validId(v.taskId))
    if (v.viewport !== undefined) {
      object(v.viewport, ['scale', 'offsetX', 'offsetY'])
      const { scale, offsetX, offsetY } = v.viewport
      check(range(scale, 0.65, 12) && range(offsetX, -0.5, 0.5) && range(offsetY, -0.5, 0.5))
    }
    if (v.visible !== undefined) {
      object(v.visible, ['extract', 'transit', 'lock', 'switch', 'task', 'pin'])
      check(Object.values(v.visible).every((x) => typeof x === 'boolean'))
      if (!Object.keys(v.visible).length) delete v.visible
    }
    check(Object.keys(v).length)
  }
  if (!Object.keys(s.maps).length) delete s.maps
}
export function validateBackup(b: Backup, a: MapRules) {
  object(b, ['version', 'modes', 'settings', 'pins', 'memo'])
  check(b.version === 1 && Array.isArray(b.pins) && text(b.memo, 4000))
  object(b.modes, Object.keys(modes))
  for (const mode of Object.keys(modes) as Mode[]) {
    const p = b.modes[mode]
    object(p, ['profile', ...Object.keys(limits)])
    for (const f of Object.keys(limits) as (keyof typeof limits)[]) {
      object(p[f])
      for (const [id, n] of Object.entries(p[f]))
        check(validId(id) && integer(n, f === 'memoItems' ? 1 : 0, limits[f]))
    }
    check(Object.keys(p.memoItems).length <= 100, '备忘物品最多 100 种')
    if (p.profile === undefined) p.profile = playerProfile({})
    validateProfile(p.profile)
  }
  const ids = new Set<string>()
  for (const p of b.pins) {
    validatePin(p, a)
    check(!ids.has(p.id), '地图标记无效')
    ids.add(p.id)
  }
  b.pins.sort((x, y) => x.createdAt - y.createdAt || (x.id < y.id ? -1 : 1))
  if (b.settings === undefined) b.settings = {}
  validateSettings(b.settings, a)
  return b
}
export function validateProfile(r: PlayerProfile) {
  object(r, ['level', 'faction', 'edition', 'prestige', 'repOverrides'])
  if (r.prestige === undefined) r.prestige = 0
  r.repOverrides ??= {}
  object(r.repOverrides)
  check(
    integer(r.level, 1, 79) &&
      ['USEC', 'BEAR'].includes(r.faction) &&
      integer(r.prestige, 0, 10) &&
      ['standard', 'left-behind', 'prepare-for-escape', 'eod', 'unheard'].includes(r.edition),
  )
  check(Object.keys(r.repOverrides).length <= 32)
  for (const [id, n] of Object.entries(r.repOverrides)) check(validId(id) && range(n, -50, 50))
}

export function validatePinDetails(p: Pick<Pin, 'label' | 'note' | 'color'>) {
  check(
    text(p.label, 80) &&
      p.label.trim() &&
      text(p.note, 1000) &&
      typeof p.color === 'string' &&
      /^#[a-fA-F0-9]{6}$/.test(p.color),
    '地图标记无效',
  )
}

export function validatePin(p: Pin, a: MapRules) {
  object(p, ['id', 'mapId', 'mapStyle', 'layerId', 'u', 'v', 'label', 'note', 'color', 'createdAt'])
  if (p.note === undefined) p.note = ''
  validatePinDetails(p)
  check(
    validId(p.id) &&
      a.hasLayer(p.mapId, p.mapStyle, p.layerId) &&
      range(p.u, 0, 1) &&
      range(p.v, 0, 1) &&
      Number.isSafeInteger(p.createdAt) &&
      p.createdAt > 0,
    '地图标记无效',
  )
}

export function parseRevision(header: string) {
  check(/^[a-f0-9]{24}:\d+$/.test(header))
  const digits = header.slice(25).replace(/^0+/, '')
  check(digits.length > 0 && digits.length <= 20)
  const revision = BigInt(digits)
  check(revision > 0n && revision < 2n ** 64n)
  return { page: header.slice(0, 24), revision }
}

export function withDefaults(b: Backup) {
  for (const v of Object.values(b.settings.maps ?? {})) {
    v.showLandmarks ??= true
    v.enhanceMap ??= false
  }
  return b
}
