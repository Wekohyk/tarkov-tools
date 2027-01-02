import { ValidationError } from '../../web/src/personal.ts'
import { accountCookie, accountToken, authorized, matches, sessionCookie } from './auth.ts'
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
    return Response.json({ error: '请先输入访问令牌' }, { status: 401, headers: { 'X-Toolbox-Gate': 'required' } })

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
      '未绑定 Cloudflare D1 数据库（DB），请设置构建变量 D1_DATABASE_ID 后重新构建并部署',
    )

  if (login) {
    const body = await validate.json<{ token: string }>(request, 8192, ['token'])
    if (!token || typeof body.token !== 'string' || !(await matches(token, body.token)))
      throw new HTTPError(401, '访问令牌不正确')
    return empty(await sessionCookie(url, token))
  }
  if (method === 'POST' && path === 'auth/logout') return empty(await sessionCookie(url))

  await store.initialize(db)
  const raw = accountToken(request)
  const account = raw ? await store.resolveSession(db, raw) : null
  const userId = account?.user.id ?? ''
  if (method === 'POST' && (path === 'auth/register' || path === 'auth/account-login')) {
    const register = path === 'auth/register'
    const p = await validate.credentials(request, register)
    const user = register
      ? await store.createUser(db, p.username, p.displayName ?? '', p.password)
      : await store.authenticateUser(db, p.username, p.password)
    if (p.claimLocalData) await store.claimLegacyData(db, user.id)
    const hasLegacyData = await store.hasLegacyData(db)
    const { session, rawToken } = await store.createSession(db, user.id, p.deviceName ?? '')
    return Response.json(
      { user, session, hasLegacyData },
      { headers: { 'Set-Cookie': accountCookie(url, rawToken) } },
    )
  }
  if (method === 'POST' && path === 'auth/account-logout') {
    if (raw) await store.revokeSessionByToken(db, raw)
    return empty(accountCookie(url))
  }
  if (method === 'GET' && (path === 'config' || path === 'auth/me')) {
    const auth = {
      accountEnabled: true,
      authenticated: !!account,
      user: account?.user ?? null,
      currentSessionId: account?.session.id,
      hasLegacyData: await store.hasLegacyData(db),
    }
    if (path === 'auth/me')
      return Response.json({
        ...auth,
        sessions: account ? await store.listSessions(db, userId, account.session.id) : undefined,
      })
    return Response.json({ protected: Boolean(token), storage: 'd1', urls: [url.origin], auth })
  }
  const revoke = method === 'DELETE' && path.match(/^auth\/sessions\/([^/]+)$/)
  if (
    revoke ||
    (method === 'PUT' && path === 'auth/password') ||
    (method === 'POST' && path === 'auth/claim-legacy')
  ) {
    if (!account) throw new HTTPError(401, '请先登录账号')
    if (revoke) {
      const id = revoke[1]
      if (!(await store.revokeSession(db, userId, id))) throw new HTTPError(404, '会话不存在')
      if (id === account.session.id) return empty(accountCookie(url))
    } else if (path === 'auth/password') {
      const p = await validate.json<{ currentPassword: string; newPassword: string }>(request, 8192, [
        'currentPassword',
        'newPassword',
      ])
      if (typeof p.currentPassword !== 'string' || typeof p.newPassword !== 'string')
        throw new HTTPError(400, '数据不符合要求')
      await store.updatePassword(db, userId, p.currentPassword, p.newPassword, account.session.id)
    } else await store.claimLegacyData(db, userId)
    return empty()
  }
  if (method === 'GET' && path === 'state')
    return Response.json(
      await store.state(db, url.searchParams.get('mode') ? modeOf(url) : undefined, userId),
    )
  if (method === 'GET' && path === 'backup/export')
    return Response.json(await store.exportBackup(db, userId), {
      headers: { 'Content-Disposition': 'attachment; filename="tarkov-toolbox.json"' },
    })

  const value = path.match(/^(tasks|levels|inventory|done)\/([^/]+)$/)
  const item = path.match(/^memo\/items\/([^/]+)$/)
  const pin = path.match(/^pins\/([^/]+)$/)
  if (method === 'PUT' && path === 'profile') {
    await store.saveProfile(db, modeOf(url), await validate.profile(request), userId)
  } else if (method === 'PUT' && path === 'settings') {
    await store.saveSettings(
      db,
      await validate.settings(request, url.searchParams.get('initial') === '1'),
      userId,
    )
  } else if (method === 'PUT' && value) {
    const kind = value[1] as Field
    await store.saveValues(
      db,
      modeOf(url),
      kind,
      await validate.values(request, kind, itemId(value[2])),
      userId,
    )
  } else if (method === 'PUT' && path === 'memo') {
    await store.saveMemo(db, await validate.memo(request), userId)
  } else if ((method === 'PUT' || method === 'POST') && item) {
    await store.saveMemoItem(
      db,
      modeOf(url),
      itemId(item[1]),
      await validate.count(request),
      method === 'POST',
      userId,
    )
  } else if (method === 'POST' && path === 'pins') {
    const created = await validate.newPin(request)
    await store.addPin(db, created, userId)
    return Response.json(created)
  } else if (method === 'PUT' && pin) {
    if (!(await store.editPin(db, itemId(pin[1]), await validate.pinDetails(request), userId)))
      throw new HTTPError(404, '地图标记已不存在')
  } else if (method === 'DELETE' && pin) {
    await store.deletePin(db, itemId(pin[1]), userId)
  } else if (method === 'POST' && path === 'backup/import') {
    await store.importBackup(db, await validate.backup(request), userId)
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
