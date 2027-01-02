import type { Mode } from '../types.ts'
import type { Atlas } from './atlas.ts'
import type { Data } from './wire.ts'
import { buildCatalog } from './catalog.ts'
import { get, put, singleFlight } from './idb.ts'

type Resource = keyof Data
type Snapshot = Awaited<ReturnType<typeof buildCatalog>> & { expires: number }
type Entry = { data: Data[Resource]; updated: number }
const ttl = 12 * 3600_000
const resources: Resource[] = ['items', 'tasks', 'maps', 'hideout', 'crafts', 'traders']
for (const name of resources.slice(0, 6))
  if (name !== 'crafts') resources.push((name + '_zh') as Resource, (name + '_en') as Resource)
const flight = singleFlight<Snapshot>()
const live = new Map<Mode, Snapshot>()
const queue: (() => void)[] = []
let active = 0
async function download(key: string, name: Resource, signal: AbortSignal) {
  if (active >= 4) await new Promise<void>((resolve) => queue.push(resolve))
  else active++
  try {
    signal.throwIfAborted()
    // Anonymous simple GET. Custom headers cause an unsupported CORS preflight.
    const response = await fetch('https://json.tarkov.dev/' + key, { credentials: 'omit', signal })
    if (!response.ok) throw new Error('上游返回 HTTP ' + response.status)
    const { data } = await response.json()
    const rows = name === 'items' || name === 'tasks' || name === 'maps' ? data?.[name] : data
    if (
      !rows ||
      typeof rows !== 'object' ||
      Array.isArray(rows) !== (name === 'crafts') ||
      (!name.includes('_') && !Object.keys(rows).length) ||
      Object.values(rows).some((v) =>
        name.includes('_') ? typeof v !== 'string' : !v || typeof v !== 'object',
      )
    )
      throw new Error('公开数据格式不匹配')
    return { data, updated: Date.now() }
  } finally {
    const next = queue.shift()
    if (next) next()
    else active--
  }
}
async function load(mode: Mode, a: Atlas, force: boolean): Promise<Snapshot> {
  const cacheKey = 'catalog:v2:' + mode
  const old = live.get(mode) ?? (await get<Snapshot>(cacheKey))
  if (!force && old && old.expires > Date.now()) {
    live.set(mode, old)
    return old
  }
  // Only commit new resources once the complete domain conversion succeeds.
  const freshEntries = new Map<string, Entry>()
  const d: Partial<Data> = {},
    issues: Record<string, string> = {},
    missing: string[] = [],
    stale: string[] = []
  let expires = Date.now() + ttl,
    updatedAt = 0
  const batch = AbortSignal.timeout(120000)
  await Promise.all(
    resources.map(async (name) => {
      const key = (name.startsWith('traders') ? 'regular' : mode) + '/' + name,
        storageKey = 'resource:v1:' + key
      let entry = await get<Entry>(storageKey)
      if (force || !entry || entry.updated + ttl <= Date.now()) {
        const signal = AbortSignal.any([batch, AbortSignal.timeout(entry && !force ? 8000 : 60000)])
        for (let i = 0; i < 4; i++) {
          try {
            const fresh = await download(key, name, signal)
            entry = fresh
            freshEntries.set(storageKey, fresh)
            break
          } catch (e) {
            const msg =
              e instanceof Error && /^(上游|公开)/.test(e.message)
                ? e.message
                : signal.aborted
                  ? '请求超时'
                  : '连接失败，请检查网络后重试'
            if (i === 3 || signal.aborted || (/^上游返回 HTTP 4/.test(msg) && !/(408|429)$/.test(msg))) {
              issues[key] = msg
              ;(entry ? stale : missing).push(key)
              break
            }
            await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** i))
          }
        }
      }
      if (entry) {
        Object.assign(d, { [name]: entry.data })
        expires = Math.min(expires, entry.updated + ttl)
        if (name === 'items') updatedAt = Math.floor(entry.updated / 1000)
      }
    }),
  )
  try {
    if (!d.items && !d.tasks && !d.maps && !d.hideout)
      throw new Error('无法加载 json.tarkov.dev/' + mode + '/items，' + issues[mode + '/items'])
    const result = await buildCatalog(mode, d, a)
    if (missing.length || stale.length) expires = Date.now() + 60000
    Object.assign(result.catalog, { updatedAt, missing: missing.sort(), stale: stale.sort(), issues })
    const snapshot = { ...result, expires }
    for (const [key, entry] of freshEntries) await put(key, entry)
    await put(cacheKey, snapshot)
    live.set(mode, snapshot)
    return snapshot
  } catch (e) {
    if (!old) throw e
    const fallback = {
      ...old,
      expires: Date.now() + 60000,
      catalog: {
        ...old.catalog,
        issues,
        stale: resources
          .map((n) => (n.startsWith('traders') ? 'regular' : mode) + '/' + n)
          .filter((k) => !old.catalog.missing.includes(k))
          .sort(),
      },
    }
    live.set(mode, fallback)
    return fallback
  }
}
export function catalog(mode: Mode, a: Atlas, force = false) {
  return flight(mode, () => load(mode, a, force))
}
