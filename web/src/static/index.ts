import { modes, type Config, type Mode, type Progress } from '../types.ts'
import type { RequestOptions } from '../api.ts'
import { loadAtlas, data } from './atlas.ts'
import { catalog } from './tarkovdev.ts'
import { checklist } from './checklist.ts'
import { store, state, statusChanges } from './store.ts'

type Remote = <T>(path: string, options: RequestOptions) => Promise<T>
let atlas: ReturnType<typeof loadAtlas> | undefined
async function dispatch(path: string, options: RequestOptions, remote?: Remote) {
  const { method = 'GET', signal } = options
  const [route, query] = path.split('?'),
    q = new URLSearchParams(query)
  if (remote && route.startsWith('auth/')) return remote(path, options)
  const mode = (q.get('mode') || 'regular') as Mode
  if (!Object.hasOwn(modes, mode)) throw new Error('未知模式')
  if (route === 'recipes' && method === 'GET') return data('cultist-circle-recipes')
  const config = route === 'config' && method === 'GET'
  const publicData = (route === 'catalog' && method === 'GET') || (route === 'refresh' && method === 'POST')
  const guide = method === 'GET' && route.match(/^tasks\/([^/]+)\/guide$/)
  const list = route === 'checklist' && method === 'GET'
  const input = options.body as { value: number; auto?: boolean; failMutex?: boolean } | undefined
  const auto = method === 'PUT' && /^tasks\/[^/]+$/.test(route) && (input?.auto || input?.failMutex)
  if (remote && !config && !publicData && !guide && !list && !auto) return remote(path, options)
  // Check the session before downloading any atlas data on a protected site.
  const service =
    remote && config
      ? await remote<Pick<Config, 'protected' | 'storage' | 'urls' | 'auth'>>(path, options)
      : undefined
  signal?.throwIfAborted()
  const a = await (atlas ??= loadAtlas().catch((e) => {
    atlas = undefined
    throw e
  }))
  signal?.throwIfAborted()
  if (config)
    return service
      ? { ...a.config, ...service }
      : { ...a.config, auth: { accountEnabled: false, authenticated: false, user: null } }
  if (publicData) return (await catalog(mode, a, route === 'refresh')).catalog
  if (guide) {
    const { getGuide } = await import('./wiki.ts')
    const id = decodeURIComponent(guide[1])
    return getGuide(
      mode,
      id,
      q.get('refresh') === '1',
      async () => (await catalog(mode, a)).catalog.tasks[id],
    )
  }
  if (auto || list) {
    const filter = q.get('source') || ''
    if (!['', 'task', 'hideout'].includes(filter)) throw new Error('未知来源')
    const [{ catalog: c, requirements }, progress] = await Promise.all([
      catalog(mode, a),
      remote?.<Progress>('state?mode=' + mode, { signal }),
    ])
    signal?.throwIfAborted()
    const source =
      auto || filter === 'task' || (!filter && !Object.keys(c.stations).length) ? 'tasks' : filter
    if (source && c.missing.includes(mode + '/' + source)) throw new Error('公开资料暂时缺失 ' + source)
    if (!auto) return checklist(c, requirements, remote ? progress! : state(a, mode), filter)
    if (!remote) return store(a, route, q, mode, options, c.tasks)
    const id = decodeURIComponent(route.slice('tasks/'.length))
    if (!Object.hasOwn(c.tasks, id)) throw new Error('未找到任务')
    const { value, auto: includeParents = false, failMutex = false } = input!
    const changes = statusChanges(c.tasks, id, value, includeParents, failMutex, progress!.tasks)
    return remote(path, { ...options, body: { value, auto: includeParents, failMutex, changes } })
  }
  return store(a, route, q, mode, options)
}
// Aborting one view must not cancel another reader's shared refresh.
export async function staticRequest(path: string, options: RequestOptions = {}, remote?: Remote) {
  const { signal } = options
  if (!signal) return dispatch(path, options, remote)
  signal.throwIfAborted()
  let abort: () => void
  const stopped = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
  })
  try {
    return await Promise.race([dispatch(path, options, remote), stopped])
  } finally {
    signal.removeEventListener('abort', abort!)
  }
}
