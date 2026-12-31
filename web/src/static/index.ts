import { modes, type Mode } from '../types.ts'
import { loadAtlas, data } from './atlas.ts'
import { catalog } from './tarkovdev.ts'
import { checklist } from './checklist.ts'
import { store, state, type Options } from './store.ts'

let atlas: ReturnType<typeof loadAtlas> | undefined
async function dispatch(path: string, options: Options) {
  const { method = 'GET', signal } = options
  const [route, query] = path.split('?'),
    q = new URLSearchParams(query)
  const mode = (q.get('mode') || 'regular') as Mode
  if (!Object.hasOwn(modes, mode)) throw new Error('未知模式')
  if (route === 'recipes' && method === 'GET') return data('cultist-circle-recipes')
  const a = await (atlas ??= loadAtlas().catch((e) => {
    atlas = undefined
    throw e
  }))
  signal?.throwIfAborted()
  if (route === 'config' && method === 'GET') return a.config
  if ((route === 'catalog' && method === 'GET') || (route === 'refresh' && method === 'POST'))
    return (await catalog(mode, a, route === 'refresh')).catalog
  const guide = route.match(/^tasks\/([^/]+)\/guide$/)
  if (guide && method === 'GET') {
    const { getGuide } = await import('./wiki.ts')
    const id = decodeURIComponent(guide[1])
    return getGuide(
      mode,
      id,
      q.get('refresh') === '1',
      async () => (await catalog(mode, a)).catalog.tasks[id],
    )
  }
  const input = options.body as { auto?: boolean; failMutex?: boolean } | undefined
  const auto = method === 'PUT' && route.startsWith('tasks/') && (input?.auto || input?.failMutex)
  if (auto || (route === 'checklist' && method === 'GET')) {
    const filter = q.get('source') || ''
    if (!['', 'task', 'hideout'].includes(filter)) throw new Error('未知来源')
    const { catalog: c, requirements } = await catalog(mode, a)
    const source =
      auto || filter === 'task' || (!filter && !Object.keys(c.stations).length) ? 'tasks' : filter
    if (source && c.missing.includes(mode + '/' + source)) throw new Error('公开资料暂时缺失 ' + source)
    if (auto) return store(a, route, q, mode, options, c.tasks)
    return checklist(c, requirements, state(a, mode), filter)
  }
  return store(a, route, q, mode, options)
}
// Aborting one view must not cancel another reader's shared refresh.
export async function staticRequest(path: string, options: Options = {}) {
  const { signal } = options
  if (!signal) return dispatch(path, options)
  signal.throwIfAborted()
  let abort: () => void
  const stopped = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
  })
  try {
    return await Promise.race([dispatch(path, options), stopped])
  } finally {
    signal.removeEventListener('abort', abort!)
  }
}
