import { ValidationError } from '../../web/src/personal.ts'
import { authorized, matches, sessionCookie } from './auth.ts'
import * as store from './db.ts'
import * as validate from './validate.ts'
import { HTTPError, itemId, modeOf } from './validate.ts'
import type { Env, Field } from './types.ts'

const empty = (cookie?: string) =>
  new Response(null, { status: 204, headers: cookie ? { 'Set-Cookie': cookie } : undefined })

async function api(request: Request, url: URL, env: Env) {
  const { method, headers } = request
  const path = url.pathname.slice('/api/'.length)
  const token = env.TOOLBOX_TOKEN
  const login = method === 'POST' && path === 'auth/login'
  if (token && !login && !(await authorized(request, url, token)))
    throw new HTTPError(401, '请先输入访问令牌')

  if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(method)) {
    const site = headers.get('Sec-Fetch-Site')
    const origin = headers.get('Origin')
    if ((site !== null && site !== 'same-origin') || (origin !== null && origin !== url.origin))
      throw new HTTPError(403, '请求来源与工具箱地址不符，请从服务地址重新打开页面')
  }
  const db = env.DB
  if (!db)
    throw new HTTPError(
      503,
      '未绑定 Cloudflare D1 数据库（DB），请先创建 D1 并在 wrangler.jsonc 中配置 d1_databases',
    )

  if (login) {
    const body = await validate.json<{ token: string }>(request, 8192, ['token'])
    if (!token || typeof body.token !== 'string' || !(await matches(token, body.token)))
      throw new HTTPError(401, '访问令牌不正确')
    return empty(await sessionCookie(url, token))
  }
  if (method === 'POST' && path === 'auth/logout') return empty(await sessionCookie(url))

  await store.initialize(db)
  if (method === 'GET' && path === 'config')
    return Response.json({ protected: Boolean(token), storage: 'd1', urls: [url.origin] })
  if (method === 'GET' && path === 'state')
    return Response.json(await store.state(db, url.searchParams.get('mode') ? modeOf(url) : undefined))
  if (method === 'GET' && path === 'backup/export')
    return Response.json(await store.exportBackup(db), {
      headers: { 'Content-Disposition': 'attachment; filename="tarkov-toolbox.json"' },
    })

  const value = path.match(/^(tasks|levels|inventory|done)\/([^/]+)$/)
  const item = path.match(/^memo\/items\/([^/]+)$/)
  const pin = path.match(/^pins\/([^/]+)$/)
  if (method === 'PUT' && path === 'profile') {
    await store.saveProfile(db, modeOf(url), await validate.profile(request))
  } else if (method === 'PUT' && path === 'settings') {
    await store.saveSettings(db, await validate.settings(request, url.searchParams.get('initial') === '1'))
  } else if (method === 'PUT' && value) {
    const kind = value[1] as Field
    await store.saveValues(db, modeOf(url), kind, await validate.values(request, kind, itemId(value[2])))
  } else if (method === 'PUT' && path === 'memo') {
    await store.saveMemo(db, await validate.memo(request))
  } else if ((method === 'PUT' || method === 'POST') && item) {
    await store.saveMemoItem(
      db,
      modeOf(url),
      itemId(item[1]),
      await validate.count(request),
      method === 'POST',
    )
  } else if (method === 'POST' && path === 'pins') {
    const created = await validate.newPin(request)
    await store.addPin(db, created)
    return Response.json(created)
  } else if (method === 'PUT' && pin) {
    if (!(await store.editPin(db, itemId(pin[1]), await validate.pinDetails(request))))
      throw new HTTPError(404, '地图标记已不存在')
  } else if (method === 'DELETE' && pin) {
    await store.deletePin(db, itemId(pin[1]))
  } else if (method === 'POST' && path === 'backup/import') {
    await store.importBackup(db, await validate.backup(request))
  } else {
    throw new HTTPError(404, '未找到资源')
  }
  return empty()
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    if (!url.pathname.startsWith('/api/'))
      return env.ASSETS ? env.ASSETS.fetch(request) : new Response('未找到资源', { status: 404 })

    let response: Response
    try {
      response = await api(request, url, env)
    } catch (error) {
      if (error instanceof HTTPError || error instanceof ValidationError)
        response = Response.json(
          { error: error.message },
          { status: error instanceof HTTPError ? error.status : 400 },
        )
      else response = Response.json({ error: '读写云端数据失败，请稍后重试' }, { status: 500 })
    }
    response.headers.set('Cache-Control', 'no-store')
    response.headers.set('X-Content-Type-Options', 'nosniff')
    response.headers.set('Referrer-Policy', 'no-referrer')
    return response
  },
} satisfies ExportedHandler<Env>
