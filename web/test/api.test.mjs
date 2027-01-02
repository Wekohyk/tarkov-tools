import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { mockWindow, testVite } from './fixtures.mjs'
import { checkDevServer, request } from '../src/api.ts'

async function serve(t, handler) {
  const server = createServer(handler).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.listening && server[Symbol.asyncDispose]())
  return { server, url: new URL('http://127.0.0.1:' + server.address().port) }
}

async function devProxy(t, backend) {
  const previous = process.env.TOOLBOX_PORT
  process.env.TOOLBOX_PORT = backend.url.port
  t.after(() => {
    if (previous === undefined) delete process.env.TOOLBOX_PORT
    else process.env.TOOLBOX_PORT = previous
  })
  const vite = await testVite(t)
  const { url: site } = await serve(t, vite.middlewares)
  return { site, vite }
}

test('Vite forwards same-origin writes with the original Host even without Fetch Metadata', async (t) => {
  const backend = await serve(t, (req, res) => {
    res.setHeader('Content-Type', 'application/json')
    res.end(
      JSON.stringify({
        path: req.url,
        method: req.method,
        host: req.headers.host,
        origin: req.headers.origin,
      }),
    )
  })
  const { site } = await devProxy(t, backend)
  const send = globalThis.fetch
  t.mock.method(globalThis, 'fetch', (url, init) =>
    send(new URL(url, site), { ...init, headers: { ...init.headers, Origin: site.origin } }),
  )
  assert.deepEqual(await request('refresh?mode=pve', { method: 'POST' }), {
    path: '/api/refresh?mode=pve',
    method: 'POST',
    host: site.host,
    origin: site.origin,
  })
  for (const path of [
    '/maps/2d/woods.webp',
    '/maps/2d-layers/customs--4th-floor.webp',
    '/maps/3d/reserve--3d-zh.webp',
  ]) {
    const map = await send(new URL(path, site))
    assert.deepEqual(await map.json(), { path, method: 'GET', host: site.host })
  }
})

test('Vite reports how to start Go on the configured port when the connection is refused', async (t) => {
  const backend = await serve(t, (_req, res) => {
    res.writeHead(503, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: '公开资料未就绪' }))
  })
  const { site, vite } = await devProxy(t, backend)
  t.mock.method(vite.config.logger, 'error', () => {})
  await backend.server[Symbol.asyncDispose]()
  const send = globalThis.fetch
  t.mock.method(globalThis, 'fetch', (url, init) => send(new URL(url, site), init))
  const { signal } = new AbortController()
  await assert.rejects(checkDevServer(signal), /无法连接 Go 服务.*make dev.*重试/)
  for (const path of ['/api/config', '/maps/2d/woods.webp', '/maps/3d/reserve--3d-zh.webp']) {
    const response = await fetch(new URL(path, site))
    assert.equal(response.status, 502)
    assert.match(response.headers.get('content-type'), /application\/json/)
    const { error } = await response.json()
    assert.ok(error.includes('make dev ARGS="--addr ' + backend.url.host + '"'))
    assert.match(error, /重试/)
  }
  await assert.rejects(request('config'), /make dev.*重试.*HTTP 502/)
  backend.server.listen(Number(backend.url.port), '127.0.0.1')
  await once(backend.server, 'listening')
  await checkDevServer(signal)
  await assert.rejects(request('config'), /公开资料未就绪.*HTTP 503/)
})

test('only an expired session returns the app to the login gate', async (t) => {
  mockWindow(t)
  let expired = 0
  window.addEventListener('session-expired', () => expired++)
  const { mock } = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ error: '令牌错误' }, { status: 401 }),
  )
  for (const path of ['auth/login', 'auth/account-login', 'auth/register', 'auth/password']) {
    await assert.rejects(request(path, { method: path === 'auth/password' ? 'PUT' : 'POST' }), /令牌错误/)
  }
  assert.equal(expired, 0)
  await assert.rejects(request('state?mode=pve'), /令牌错误.*HTTP 401/)
  assert.equal(expired, 1)
  mock.mockImplementation(async () => Response.json({ error: '请求来源不符' }, { status: 403 }))
  await assert.rejects(request('settings', { method: 'PUT' }), /请求来源不符.*HTTP 403/)
  mock.mockImplementation(async () => new Response(null, { status: 403 }))
  await assert.rejects(request('memo', { method: 'PUT' }), /请从工具箱服务地址重新打开页面/)
  assert.equal(expired, 1)
})

test('aborted requests keep their cancellation error', async (t) => {
  const signal = AbortSignal.abort()
  t.mock.method(globalThis, 'fetch', async () => {
    throw signal.reason
  })
  await assert.rejects(request('catalog', { signal }), (error) => error === signal.reason)
})

test('request distinguishes local connection, proxy, upstream and invalid JSON errors', async (t) => {
  const { mock } = t.mock.method(globalThis, 'fetch', async () => {
    throw new TypeError('Failed to fetch')
  })
  await assert.rejects(request('config'), /无法连接工具箱.*GET \/api\/config/)
  mock.mockImplementation(async () => new Response('Bad Gateway', { status: 502 }))
  await assert.rejects(request('state'), /代理端口.*HTTP 502/)
  mock.mockImplementation(async () => Response.json({ error: 'json.tarkov.dev 请求超时' }, { status: 503 }))
  await assert.rejects(request('refresh', { method: 'POST' }), /请求超时.*HTTP 503.*POST \/api\/refresh/)
  mock.mockImplementation(async () => new Response('<html>'))
  await assert.rejects(request('catalog'), /响应不完整或格式有误/)
  mock.mockImplementation(async () => new Response(null, { status: 204 }))
  assert.equal(await request('memo', { method: 'PUT', body: { content: '笔记' } }), undefined)
})

test('the proxy preserves reference metadata, landmark keys, sparse settings and WebP bytes', async (t) => {
  const config = {
    maps: [
      {
        id: 'reserve',
        styles: {
          '3d': {
            defaultLayerId: '3d-zh',
            supportsMarkers: false,
            supportsLandmarks: false,
            supportsPins: true,
            layers: [{ id: '3d-zh', image: '3d/reserve--3d-zh.webp' }],
          },
        },
      },
    ],
    landmarks: { 'reserve/2d/surface': [{ id: 'black-knight', name: '黑马楼', aliases: ['黑马'] }] },
  }
  const updates = []
  const image = await readFile(new URL('../../internal/assets/maps/3d/reserve--3d-zh.webp', import.meta.url))
  const backend = await serve(t, async (req, res) => {
    if (req.url === '/api/config') {
      res.setHeader('Content-Type', 'application/json')
      return res.end(JSON.stringify(config))
    }
    if (req.url === '/api/settings' && req.method === 'PUT') {
      let raw = ''
      for await (const part of req) raw += part
      updates.push(JSON.parse(raw))
      res.writeHead(204)
      return res.end()
    }
    if (req.url === '/maps/3d/reserve--3d-zh.webp') {
      res.writeHead(200, { 'Content-Type': 'image/webp' })
      return res.end(image)
    }
    res.writeHead(404)
    res.end()
  })
  const { site } = await devProxy(t, backend)
  const send = globalThis.fetch
  t.mock.method(globalThis, 'fetch', (url, init) => send(new URL(url, site), init))
  const result = await request('config')
  assert.deepEqual(result, config)
  const bytes = await fetch('/maps/' + result.maps[0].styles['3d'].layers[0].image)
  assert.equal(bytes.status, 200)
  assert.equal(bytes.headers.get('content-type'), 'image/webp')
  assert.deepEqual(Buffer.from(await bytes.arrayBuffer()), image)
  const body = {
    maps: { reserve: { style: '3d', layerId: '3d-zh', showLandmarks: false, enhanceMap: true } },
  }
  await request('settings', { method: 'PUT', body })
  assert.deepEqual(updates, [body])
})
