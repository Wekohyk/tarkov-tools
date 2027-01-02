import {
  playerProfile,
  type Mode,
  type Settings,
  type Progress,
  type Pin,
  type Field,
  type Task,
} from '../types.ts'
import type { Atlas } from './atlas.ts'
import type { RequestOptions } from '../api.ts'
import {
  boolean,
  check,
  integer,
  limits,
  localBackupKey as key,
  object,
  parseRevision,
  validateBackup as validate,
  validateSettings,
  validId,
  withDefaults as defaults,
  type Backup,
} from '../personal.ts'

const revisions = new Map<string, bigint>()
function read(a: Atlas): Backup {
  let raw
  try {
    raw = localStorage.getItem(key)
  } catch {
    throw new Error('无法读取本地存储，请允许此网站使用 localStorage')
  }
  if (raw === null) {
    const empty = () => ({
      tasks: {},
      levels: {},
      inventory: {},
      done: {},
      memoItems: {},
      profile: playerProfile({}),
    })
    return {
      version: 1,
      modes: { regular: empty(), pve: empty(), 'pvp-season': empty() },
      memo: '',
      pins: [],
      settings: {},
    }
  }
  try {
    return validate(JSON.parse(raw), a)
  } catch {
    throw new Error('本地数据损坏，已保留原数据。请先备份 localStorage 中的 ' + key + ' 再恢复')
  }
}
function save(b: Backup, a: Atlas) {
  validate(b, a)
  try {
    localStorage.setItem(key, JSON.stringify(b))
  } catch (e) {
    throw new Error(
      (e as Error)?.name === 'QuotaExceededError'
        ? '本地存储空间不足，请释放空间后重试'
        : '无法写入本地存储，请允许此网站使用 localStorage',
    )
  }
}
export function state(a: Atlas, mode?: Mode): Progress {
  const { modes, settings, pins, memo } = defaults(read(a))
  return { ...modes[mode ?? settings.mode ?? 'regular'], settings, pins, memo }
}
export function statusChanges(
  tasks: Record<string, Task>,
  id: string,
  value: number,
  auto: boolean,
  failMutex: boolean,
  current: Record<string, number>,
) {
  const changes: Record<string, number> = { [id]: value }
  const accepts = (c: string[] | null) => !c?.length || c.includes('complete')
  if (failMutex && value === 2)
    for (const t of Object.values(tasks)) {
      if (
        t.id !== id &&
        current[t.id] !== 2 &&
        t.failOnTasks.some((e) => e.id === id && accepts(e.conditions))
      )
        changes[t.id] = 3
    }
  const seen = new Set<string>()
  function visit(node: string) {
    seen.add(node)
    for (const e of tasks[node].prerequisites) {
      if (
        seen.has(e.id) ||
        current[e.id] === 3 ||
        changes[e.id] === 3 ||
        !accepts(e.conditions) ||
        e.conditions?.includes('failed') ||
        !Object.hasOwn(tasks, e.id)
      )
        continue
      changes[e.id] = 2
      visit(e.id)
    }
  }
  if (auto && (value === 1 || value === 2)) visit(id)
  return changes
}
function update(b: Backup, a: Atlas, s: Settings, initial: boolean, header?: string) {
  validateSettings(s, a)
  if (initial) {
    check((s.mode || s.mapId) && s.panelHidden === undefined && !s.maps)
    if (Object.keys(b.settings).length) return
  }
  let page = '',
    revision = 0n
  if (!initial && header) {
    const parsed = parseRevision(header)
    page = parsed.page
    revision = parsed.revision
    if (revision <= (revisions.get(page) ?? 0n)) return
  }
  check(initial || Object.keys(s).length)
  const { maps, ...patch } = s
  // Activity and history replace the previous snapshot, including an empty history.
  Object.assign(b.settings, patch)
  b.settings.mode ??= 'regular'
  for (const [id, v] of Object.entries(maps ?? {})) {
    const views = (b.settings.maps ??= {})
    const before = views[id]
    views[id] = { ...before, ...v }
    if (v.visible) views[id].visible = { ...before?.visible, ...v.visible }
  }
  save(b, a)
  if (page) {
    if (!revisions.has(page) && revisions.size === 128) revisions.delete(revisions.keys().next().value!)
    revisions.set(page, revision)
  }
}
// Keep the read/modify/write synchronous inside the cross-tab lock.
export function store(
  a: Atlas,
  path: string,
  q: URLSearchParams,
  mode: Mode,
  options: RequestOptions,
  tasks?: Record<string, Task>,
) {
  const { method = 'GET', headers } = options
  if (method === 'GET' && path === 'state') return state(a, q.get('mode') ? mode : undefined)
  if (method === 'GET' && path === 'backup/export') return defaults(read(a))
  const body = options.body === undefined ? undefined : JSON.parse(JSON.stringify(options.body))
  function write() {
    options.signal?.throwIfAborted()
    const b = read(a),
      p = b.modes[mode]
    if (method === 'POST' && path === 'backup/import') {
      object(body)
      body.settings ??= b.settings
      return save(body, a)
    }
    if (method === 'PUT' && path === 'settings')
      return update(b, a, body, q.get('initial') === '1', headers?.['X-Settings-Revision'])
    let result: Pin | undefined
    const id = decodeURIComponent(path.split('/').at(-1)!)
    check(validId(id))
    if (method === 'PUT' && path === 'profile') {
      object(body)
      p.profile = body
    } else if (method === 'PUT' && path === 'memo') {
      object(body, ['content'])
      b.memo = body.content
    } else if (/^(PUT|POST)$/.test(method) && /^memo\/items\/[^/]+$/.test(path)) {
      object(body, ['count'])
      const add = method === 'POST'
      check(integer(body.count, add ? 1 : 0, 9999))
      const count = body.count + (add && Object.hasOwn(p.memoItems, id) ? p.memoItems[id] : 0)
      check(count <= 9999, '每种备忘物品最多 9999 件')
      if (count) p.memoItems = { ...p.memoItems, [id]: count }
      else delete p.memoItems[id]
    } else if (method === 'POST' && path === 'pins') {
      object(body)
      check(typeof body.label === 'string')
      result = { ...body, id: crypto.randomUUID(), createdAt: Date.now(), label: body.label.trim() } as Pin
      b.pins.push(result)
    } else if (/^pins\/[^/]+$/.test(path) && method === 'DELETE') {
      b.pins = b.pins.filter((x) => x.id !== id)
    } else if (/^pins\/[^/]+$/.test(path) && method === 'PUT') {
      object(body, ['label', 'note', 'color'])
      const pin = b.pins.find((x) => x.id === id)
      check(pin, '地图标记已不存在')
      check(typeof body.label === 'string' && typeof body.note === 'string')
      Object.assign(pin, { label: body.label.trim(), note: body.note, color: body.color })
    } else if (method === 'PUT' && /^(tasks|levels|inventory|done)\/[^/]+$/.test(path)) {
      object(body, ['value', 'auto', 'failMutex'])
      const field = path.split('/')[0] as Field
      check(boolean(body.auto) && boolean(body.failMutex) && integer(body.value, 0, limits[field]))
      if (field === 'tasks' && (body.auto || body.failMutex)) {
        check(tasks && Object.hasOwn(tasks, id), '未找到任务')
        p.tasks = { ...p.tasks, ...statusChanges(tasks, id, body.value, body.auto, body.failMutex, p.tasks) }
      } else p[field] = { ...p[field], [id]: body.value }
    } else throw new Error('未找到资源')
    save(b, a)
    return result
  }
  return globalThis.navigator?.locks ? navigator.locks.request(key, async () => write()) : write()
}
