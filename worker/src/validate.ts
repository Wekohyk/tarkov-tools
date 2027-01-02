import { modes } from '../../web/src/types.ts'
import {
  boolean,
  check,
  integer,
  limits,
  object,
  parseRevision,
  text,
  validId,
  validateBackup,
  validatePin,
  validatePinDetails,
  validateProfile,
  validateSettings,
} from '../../web/src/personal.ts'
import { atlas } from './maps.ts'
import type { Backup, Field, Mode, Pin, PlayerProfile, Settings } from './types.ts'

export class HTTPError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function json<T>(request: Request, limit: number, fields?: string[]): Promise<T> {
  const media = request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()
  if (media !== 'application/json') throw new HTTPError(415, '需要 JSON 请求')
  let result: T
  try {
    // Enforce limits even when Content-Length is absent. Reject malformed UTF-8 before JSON parsing.
    const decoder = new TextDecoder('utf-8', { fatal: true })
    let raw = ''
    check(request.body && Number(request.headers.get('Content-Length')) <= limit)
    for await (const bytes of request.body) {
      limit -= bytes.byteLength
      check(limit >= 0)
      raw += decoder.decode(bytes, { stream: true })
    }
    result = JSON.parse(raw + decoder.decode())
  } catch {
    throw new HTTPError(400, '数据格式有误或超过大小限制')
  }
  object(result, fields)
  return result
}

export function modeOf(url: URL): Mode {
  const mode = url.searchParams.get('mode') || 'regular'
  check(Object.hasOwn(modes, mode), '未知模式')
  return mode as Mode
}

export function itemId(encoded: string) {
  let id
  try {
    id = decodeURIComponent(encoded)
  } catch {
    throw new HTTPError(400, '数据不符合要求')
  }
  check(validId(id))
  return id
}

export async function profile(request: Request) {
  const p = await json<PlayerProfile>(request, 32 << 10)
  validateProfile(p)
  return p
}

export async function settings(request: Request, initial: boolean) {
  const patch = await json<Settings>(request, 32 << 10)
  validateSettings(patch, atlas)
  if (initial) check((patch.mode || patch.mapId) && patch.panelHidden === undefined && !patch.maps)
  else check(Object.keys(patch).length)
  const header = request.headers.get('X-Settings-Revision')
  return { patch, initial, order: !initial && header ? parseRevision(header) : undefined }
}

export async function values(request: Request, kind: Field, id: string) {
  const input = await json<{
    value: number
    auto?: boolean
    failMutex?: boolean
    changes?: Record<string, number>
  }>(request, kind === 'tasks' ? 1 << 20 : 4096, [
    'value',
    'auto',
    'failMutex',
    ...(kind === 'tasks' ? ['changes'] : []),
  ])
  check(boolean(input.auto) && boolean(input.failMutex) && integer(input.value, 0, limits[kind]))
  if (input.changes === undefined) return { [id]: input.value }
  object(input.changes)
  check(Object.hasOwn(input.changes, id) && input.changes[id] === input.value)
  for (const [key, n] of Object.entries(input.changes)) check(validId(key) && integer(n, 0, 3))
  return input.changes
}

export async function memo(request: Request) {
  const { content } = await json<{ content: string }>(request, 32 << 10, ['content'])
  check(text(content, 4000))
  return content
}

export async function count(request: Request) {
  const { count } = await json<{ count: number }>(request, 1024, ['count'])
  check(integer(count, request.method === 'POST' ? 1 : 0, 9999))
  return count
}

export async function newPin(request: Request) {
  const p = await json<Pin>(request, 16 << 10)
  check(atlas.hasLayer(p.mapId, p.mapStyle, p.layerId), '所选地图或楼层不可用')
  check(typeof p.label === 'string')
  p.id = crypto.randomUUID()
  p.createdAt = Date.now()
  p.label = p.label.trim()
  validatePin(p, atlas)
  return p
}

export async function pinDetails(request: Request) {
  const p = await json<Pick<Pin, 'label' | 'note' | 'color'>>(request, 16 << 10, ['label', 'note', 'color'])
  check(typeof p.label === 'string')
  p.label = p.label.trim()
  validatePinDetails(p)
  return p
}

export async function backup(request: Request) {
  const data = await json<Backup>(request, 16 << 20)
  const keepSettings = data.settings == null
  if (keepSettings) data.settings = {}
  validateBackup(data, atlas)
  return { data, keepSettings }
}

export async function credentials(request: Request, register: boolean) {
  const p = await json<{
    username: string
    password: string
    deviceName?: string
    displayName?: string
    claimLocalData?: boolean
  }>(request, 8192, [
    'username',
    'password',
    'deviceName',
    ...(register ? ['displayName', 'claimLocalData'] : []),
  ])
  check(typeof p.username === 'string' && typeof p.password === 'string')
  check(p.deviceName === undefined || (typeof p.deviceName === 'string' && text(p.deviceName.trim(), 80)))
  check(
    p.displayName === undefined ||
      (typeof p.displayName === 'string' && p.displayName.trim() && text(p.displayName.trim(), 32)),
  )
  check(boolean(p.claimLocalData))
  return p
}
