import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { h, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import worker from '../../worker/src/index.ts'
import { atlas } from '../../worker/src/maps.ts'
import { loadAtlas } from '../src/static/atlas.ts'
import { staticRequest } from '../src/static/index.ts'
import { defaultProfile, mockWindow, testVite } from './fixtures.mjs'

const origin = 'https://tarkov.wekohyk.com'
const root = new URL('../../', import.meta.url)
const migration = await readFile(new URL('migrations/0001_init.sql', root), 'utf8')
const accountsMigration = await readFile(new URL('migrations/0002_accounts.sql', root), 'utf8')
const pin = {
  mapId: 'reserve',
  mapStyle: '3d',
  layerId: '3d-zh',
  u: 0,
  v: 1,
  label: ' 入口 ',
  note: '',
  color: '#ab12CD',
}

// Only adapt D1's transport and transaction API. Every statement runs in real SQLite.
function database(t) {
  const sql = new DatabaseSync(':memory:')
  t.after(() => sql.close())
  const batches = []
  function prepare(query, values = []) {
    assert.ok(values.length <= 100)
    for (const v of values) if (typeof v === 'string') assert.ok(Buffer.byteLength(v) <= 2_000_000)
    return {
      query,
      bind: (...args) => prepare(query, args),
      run() {
        const stmt = sql.prepare(query)
        if (stmt.columns().length)
          return { success: true, results: stmt.all(...values), meta: { changes: 0 } }
        return { success: true, results: [], meta: stmt.run(...values) }
      },
    }
  }
  // Simulate multiple isolates with independent binding objects over one database.
  function binding() {
    return {
      prepare,
      async batch(statements) {
        batches.push(statements.map((s) => s.query))
        sql.exec('BEGIN')
        try {
          const results = statements.map((stmt) => stmt.run())
          sql.exec('COMMIT')
          return results
        } catch (error) {
          sql.exec('ROLLBACK')
          throw error
        }
      },
    }
  }
  return { sql, batches, binding, DB: binding() }
}

function client(env) {
  async function send(path, method = 'GET', body, headers = {}, site = origin) {
    const request = new Request(site + '/api/' + path, {
      method,
      headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined || body instanceof Uint8Array ? body : JSON.stringify(body),
    })
    const r = await worker.fetch(request, env)
    assert.equal(r.headers.get('Cache-Control'), 'no-store')
    assert.equal(r.headers.get('X-Content-Type-Options'), 'nosniff')
    assert.equal(r.headers.get('Referrer-Policy'), 'no-referrer')
    return r
  }
  async function ok(path, method, body, headers) {
    const response = await send(path, method, body, headers)
    const data = response.status === 204 ? undefined : await response.json()
    assert.ok(response.ok, [path, response.status, JSON.stringify(data)].join(' '))
    return data
  }
  async function fails(status, ...args) {
    const response = await send(...args)
    const { error } = await response.json()
    assert.equal(response.status, status, args[0] + ' ' + error)
    assert.ok(error)
    return error
  }
  return {
    send,
    fails,
    get: (path, headers) => ok(path, 'GET', undefined, headers),
    put: (path, body, headers) => ok(path, 'PUT', body, headers),
    post: (path, body, headers) => ok(path, 'POST', body, headers),
    remove: (path) => ok(path, 'DELETE'),
  }
}

test('D1 initializes once per binding, matches the migration, and retries failed cold starts', async (t) => {
  const db = database(t)
  const schema = (sql) =>
    sql
      .prepare("SELECT sql FROM sqlite_schema WHERE type='table' ORDER BY name")
      .all()
      .map((row) => row.sql.replace(/\s+/g, ''))
  const migrated = database(t)
  migrated.sql.exec(migration)
  migrated.sql.exec(accountsMigration)
  const api = client(db)
  assert.deepEqual(await api.get('config'), {
    protected: false,
    storage: 'd1',
    urls: [origin],
    auth: { accountEnabled: true, authenticated: false, user: null, hasLegacyData: false },
  })
  assert.deepEqual(schema(db.sql), schema(migrated.sql))
  assert.equal(schema(db.sql).length, 6)
  await api.put('memo', { content: 'keep' })
  await api.get('state')
  assert.equal(db.batches.filter(([q]) => q.startsWith('CREATE')).length, 1)
  assert.equal((await client({ DB: db.binding() }).get('state')).memo, 'keep')
  db.sql.exec(migration)
  assert.equal((await api.get('state')).memo, 'keep')
  const retry = database(t)
  const batch = retry.DB.batch
  retry.DB.batch = async () => {
    throw new Error('temporary')
  }
  await client(retry).fails(500, 'state')
  retry.DB.batch = batch
  assert.deepEqual((await client(retry).get('state')).profile, defaultProfile)
})

test('D1 missing binding, unknown routes, origin checks and static asset handoff', async (t) => {
  assert.equal(
    await client({}).fails(503, 'config'),
    '未绑定 Cloudflare D1 数据库（DB），请设置构建变量 D1_DATABASE_ID 后重新构建并部署',
  )
  const db = database(t)
  const api = client(db)
  for (const path of ['missing', 'catalog', 'tasks/id/guide', 'checklist', 'recipes'])
    assert.equal(await api.fails(404, path), '未找到资源')
  const asset = await worker.fetch(new Request(origin + '/maps/2d/woods.webp'), {
    ASSETS: { fetch: (req) => new Response(req.url, { headers: { 'Cache-Control': 'public' } }) },
  })
  assert.equal(await asset.text(), origin + '/maps/2d/woods.webp')
  assert.equal(asset.headers.get('Cache-Control'), 'public')
  for (const method of ['PUT', 'DELETE', 'POST', 'PATCH'])
    for (const headers of [
      { Origin: 'http://tarkov.wekohyk.com' },
      { Origin: 'null' },
      { 'Sec-Fetch-Site': 'same-site', Origin: origin },
      { 'Sec-Fetch-Site': 'cross-site' },
      { 'Sec-Fetch-Site': 'same-origin', Origin: 'https://example.com' },
    ])
      assert.equal(
        await api.fails(403, 'memo', method, { content: 'no' }, headers),
        '请求来源与工具箱地址不符，请从服务地址重新打开页面',
      )
  await api.put('memo', { content: 'yes' }, { Origin: origin, 'Sec-Fetch-Site': 'same-origin' })
  assert.equal((await api.get('state')).memo, 'yes')
})

test('D1 token gate enforces signed 24-hour origin-bound sessions, header auth and logout', async (t) => {
  const db = database(t)
  const token = 'local test token'
  const env = { DB: db.DB, TOOLBOX_TOKEN: token }
  const api = client(env)
  for (const path of ['config', 'state', 'backup/export', 'unknown', 'auth/login'])
    assert.equal(await api.fails(401, path), '请先输入访问令牌')
  await api.fails(401, 'auth/logout', 'POST')
  await api.fails(401, 'auth/login', 'POST', { token: 'wrong' })
  await api.fails(403, 'auth/login', 'POST', { token }, { Origin: 'https://example.com' })
  await api.fails(401, 'config', 'GET', undefined, { 'X-Access-Token': 'wrong' })
  assert.equal((await api.get('config', { 'X-Access-Token': token })).protected, true)
  const login = await api.send('auth/login', 'POST', { token })
  assert.equal(login.status, 204)
  const cookie = login.headers.get('Set-Cookie')
  for (const flag of [
    'toolbox_session=',
    'Path=/api/',
    'HttpOnly',
    'SameSite=Strict',
    'Max-Age=86400',
    'Secure',
  ])
    assert.ok(cookie.includes(flag))
  assert.ok(!cookie.includes(token))
  const session = cookie.split(';')[0]
  const headers = { Cookie: 'other=1; ' + session + '; a=b' }
  assert.equal((await client({ ...env, DB: db.binding() }).get('config', headers)).protected, true)
  await api.put('memo', { content: 'protected' }, headers)
  assert.equal((await api.get('state', { 'X-Access-Token': token })).memo, 'protected')
  const damaged = session.slice(0, -1) + (session.endsWith('0') ? '1' : '0')
  await api.fails(401, 'state', 'GET', undefined, { Cookie: damaged })
  await api.fails(401, 'state', 'GET', undefined, headers, 'https://another.example.com')
  await client({ ...env, TOOLBOX_TOKEN: 'changed' }).fails(401, 'state', 'GET', undefined, headers)
  const logout = await api.send('auth/logout', 'POST', undefined, headers)
  assert.equal(logout.status, 204)
  assert.match(logout.headers.get('Set-Cookie'), /toolbox_session=; .*Max-Age=0; Secure/)
  const local = await api.send('auth/login', 'POST', { token }, {}, 'http://127.0.0.1:8787')
  assert.doesNotMatch(local.headers.get('Set-Cookie'), /Secure/)
  const now = Date.now()
  t.mock.method(Date, 'now', () => now + 86400000)
  await api.fails(401, 'config', 'GET', undefined, headers)
})

test('D1 partitions per-mode progress and shares memo, settings and pins', async (t) => {
  const api = client(database(t))
  const modes = ['regular', 'pve', 'pvp-season']
  for (const [i, mode] of modes.entries()) {
    const q = '?mode=' + mode
    await api.put('tasks/one' + q, { value: i, auto: false, failMutex: false })
    await api.put('levels/s' + q, { value: i + 5 })
    await api.put('inventory/x' + q, { value: i + 10 })
    await api.put('done/a%2Fb%7Cx' + q, { value: i % 2 })
    await api.put('profile' + q, { ...defaultProfile, level: 70 + i, repOverrides: { tr: i - 1.5 } })
    await api.post('memo/items/y' + q, { count: i + 1 })
  }
  await api.put('memo', { content: '共享' })
  const saved = await api.post('pins', pin)
  await api.put('settings', { mode: 'pve' })
  for (const [i, mode] of modes.entries()) {
    const state = await api.get('state?mode=' + mode)
    assert.deepEqual(state, {
      tasks: { one: i },
      levels: { s: i + 5 },
      inventory: { x: i + 10 },
      done: { 'a/b|x': i % 2 },
      memoItems: { y: i + 1 },
      profile: { ...defaultProfile, level: 70 + i, repOverrides: { tr: i - 1.5 } },
      memo: '共享',
      pins: [saved],
      settings: { mode: 'pve' },
    })
  }
  assert.deepEqual(await api.get('state'), await api.get('state?mode=pve'))
  await api.fails(400, 'state?mode=oops')
  await api.fails(400, 'inventory/x?mode=oops', 'PUT', { value: 1 })
  await api.put('inventory/__proto__', { value: 10 })
  assert.equal((await api.get('state?mode=regular')).inventory.__proto__, 10)
})

test('D1 merges sparse concurrent settings, rejects stale revisions across isolates and bounds page history', async (t) => {
  const db = database(t)
  const api = client(db)
  const other = client({ DB: db.binding() })
  const revision = (n, page = 'a'.repeat(24)) => ({ 'X-Settings-Revision': page + ':' + n })
  await api.fails(400, 'settings?initial=1', 'PUT', {})
  await api.fails(400, 'settings?initial=1', 'PUT', { mode: 'pve', panelHidden: false })
  await api.put('settings?initial=1', { mapId: 'customs' })
  await api.put('settings?initial=1', { mode: 'pve', mapId: 'reserve' })
  assert.deepEqual((await api.get('state')).settings, { mapId: 'customs', mode: 'regular' })
  await api.put('settings', { maps: { reserve: { style: '3d', layerId: '3d-zh' } } })
  assert.deepEqual((await api.get('state')).settings.maps.reserve, {
    style: '3d',
    layerId: '3d-zh',
    showLandmarks: true,
    enhanceMap: false,
  })
  await Promise.all([
    api.put('settings', { maps: { customs: { visible: { task: true }, enhanceMap: true } } }),
    other.put('settings', { maps: { customs: { style: '2d', layerId: 'surface', visible: { pin: true } } } }),
  ])
  const max = 2n ** 64n - 1n
  const viewport = { scale: 1, offsetX: 0, offsetY: 0 }
  await api.put('settings', { maps: { customs: { taskId: 'q' } } }, revision(max - 1n))
  await api.put(
    'settings',
    {
      panelHidden: false,
      maps: {
        customs: { taskId: '', showLandmarks: false, visible: { pin: false }, viewport },
      },
    },
    revision(max),
  )
  for (const n of [1, max - 1n, max])
    await other.put('settings', { panelHidden: true, mode: 'pve' }, revision(n))
  for (const invalid of [revision(0), revision(max + 1n), revision(1, 'abc'), revision('n')])
    await api.fails(400, 'settings', 'PUT', { mode: 'pve' }, invalid)
  const current = (await api.get('state')).settings
  assert.equal(current.panelHidden, false)
  assert.equal(current.mode, 'regular')
  assert.deepEqual(current.maps.customs, {
    style: '2d',
    layerId: 'surface',
    visible: { task: true, pin: false },
    taskId: '',
    showLandmarks: false,
    enhanceMap: true,
    viewport,
  })
  for (let i = 0; i < 128; i++)
    await other.put('settings', { mode: 'pve' }, revision(1, String(i).padStart(24, '0')))
  const history = JSON.parse(
    db.sql.prepare("SELECT value FROM user_kv WHERE key='settings_revisions'").get().value,
  )
  assert.equal(Object.keys(history).length, 128)
  assert.ok(!Object.hasOwn(history, 'a'.repeat(24)))
  await api.put('settings', { mode: 'pvp-season' }, revision(1, '0'.repeat(24)))
  assert.equal((await api.get('state')).settings.mode, 'pve')
  await api.put('settings', { mode: 'regular' }, revision(2, '0'.repeat(24)))
  assert.equal((await api.get('state')).settings.mode, 'regular')
})

test('D1 validates complete batches before atomic task writes and retains unrelated item updates', async (t) => {
  const db = database(t)
  const api = client(db)
  await api.put('tasks/other', { value: 2 })
  const changes = { 'a/b': 2, parent: 2, mutex: 3, child: 0 }
  await api.put('tasks/a%2Fb', { value: 2, auto: true, failMutex: true, changes })
  const before = { other: 2, ...changes }
  assert.deepEqual((await api.get('state')).tasks, before)
  for (const bad of [
    null,
    [],
    {},
    { parent: 2 },
    { 'a/b': 3 },
    { ...changes, 'bad id': 1 },
    { ...changes, parent: 4 },
    { ...changes, child: -1 },
    { ...changes, child: 1.5 },
  ])
    await api.fails(400, 'tasks/a%2Fb', 'PUT', { value: 2, changes: bad })
  await api.fails(400, 'inventory/other', 'PUT', { value: 1, changes: { other: 1 } })
  db.sql.exec(`CREATE TRIGGER fail_tasks BEFORE INSERT ON user_values WHEN new.item_id='fail'
    BEGIN SELECT RAISE(ABORT, 'test-only'); END`)
  await api.fails(500, 'tasks/other', 'PUT', { value: 1, changes: { other: 1, parent: 0, fail: 3 } })
  assert.deepEqual((await api.get('state')).tasks, before)
  const many = Object.fromEntries(Array.from({ length: 1500 }, (_, i) => ['task' + i, i % 4]))
  await api.put('tasks/task0', { value: 0, changes: many })
  assert.deepEqual((await api.get('state')).tasks, { ...before, ...many })
})

test('D1 memo items atomically enforce both limits per mode and support replacement and deletion', async (t) => {
  const db = database(t)
  const api = client(db)
  const other = client({ DB: db.binding() })
  await Promise.all([api.post('memo/items/q', { count: 4 }), other.post('memo/items/q', { count: 9995 })])
  assert.equal((await api.get('state')).memoItems.q, 9999)
  await api.fails(400, 'memo/items/q', 'POST', { count: 1 })
  await api.fails(400, 'memo/items/q', 'POST', { count: 0 })
  await api.fails(400, 'memo/items/q', 'PUT', { count: 10000 })
  for (let i = 0; i < 99; i++) await api.post('memo/items/' + i, { count: 1 })
  await api.fails(400, 'memo/items/overflow', 'POST', { count: 1 })
  await api.fails(400, 'memo/items/overflow', 'PUT', { count: 1 })
  await api.put('memo/items/q', { count: 5 })
  await api.post('memo/items/q', { count: 4 })
  await api.post('memo/items/x?mode=pve', { count: 3 })
  assert.equal((await api.get('state')).memoItems.q, 9)
  await api.put('memo/items/q', { count: 0 })
  await api.post('memo/items/next', { count: 1 })
  const items = (await api.get('state')).memoItems
  assert.equal(items.q, undefined)
  assert.equal(Object.keys(items).length, 100)
  assert.deepEqual((await api.get('state?mode=pve')).memoItems, { x: 3 })
})

const offline = async (path) => new Response(await readFile(new URL('internal/assets' + path, root)))
test('D1 whitelist matches every static atlas layer, pin CRUD preserves position, date and text limits', async (t) => {
  t.mock.method(globalThis, 'fetch', offline)
  const browser = await loadAtlas(origin)
  assert.deepEqual([...atlas.byId.keys()], [...browser.byId.keys()])
  for (const map of browser.config.maps) {
    for (const style of ['2d', 'satellite', '3d']) {
      const base = map.styles[style]
      const layers = new Set(base ? [base.defaultLayerId, ...base.layers.map((l) => l.id)] : [])
      assert.deepEqual(atlas.byId.get(map.id).get(style) ?? new Set(), layers)
    }
  }
  const api = client(database(t))
  const stored = await api.post('pins', pin)
  assert.ok(stored.id && stored.createdAt > 0)
  assert.equal(stored.label, '入口')
  const details = { label: '🗺'.repeat(80), note: '📝'.repeat(1000), color: '#000000' }
  await api.put('pins/' + stored.id, details)
  assert.deepEqual((await api.get('state')).pins, [{ ...stored, ...details }])
  for (const patch of [
    { mapId: 'other' },
    { layerId: 'surface' },
    { mapStyle: 'satellite' },
    { u: -0.1 },
    { u: undefined },
    { v: null },
    { v: 1.1 },
    { color: 'bad' },
    { label: '  ' },
    { label: details.label + 'a' },
    { note: details.note + 'a' },
    { note: '\u0000' },
  ])
    await api.fails(400, 'pins', 'POST', { ...pin, ...patch })
  await api.fails(400, 'pins/' + stored.id, 'PUT', { ...details, v: 0 })
  await api.fails(400, 'pins/' + stored.id, 'PUT', { label: 'a', color: '#ffffff' })
  await api.remove('pins/' + stored.id)
  await api.fails(404, 'pins/' + stored.id, 'PUT', details)
  assert.deepEqual((await api.get('state')).pins, [])
})

test('D1 rejects malformed JSON, invalid UTF-8, out-of-range numbers, unknown fields and incomplete preferences', async (t) => {
  const api = client(database(t))
  await api.put('memo', { content: '🌲'.repeat(4000) })
  await api.put('profile', { ...defaultProfile, level: 79, prestige: 10, repOverrides: { t: -50 } })
  await api.put('inventory/y', { value: 2147483647 })
  const before = await api.get('backup/export')
  await api.fails(415, 'memo', 'PUT', { content: 'bad' }, { 'Content-Type': 'text/plain' })
  for (const [path, body] of [
    ['memo', Buffer.from('{"content":"unterminated')],
    ['memo', Buffer.from('{"content":"a"}{}')],
    ['memo', Buffer.concat([Buffer.from('{"content":"'), Buffer.from([0xff]), Buffer.from('"}')])],
    ['memo', { content: 'a'.repeat(32768) }],
    ['memo', { content: '🍄'.repeat(4001) }],
    ['memo', { content: 'x\0' }],
    ['memo', { content: '\ud800' }],
    ['memo', { content: 'a', other: 1 }],
    ['inventory/y', { value: 2147483648 }],
    ['done/k', { value: 2 }],
    ['levels/y', { value: 101 }],
    ['tasks/y', { value: 4 }],
    ['tasks/y', { value: false }],
    ['tasks/y', { value: 3, auto: 1 }],
    ['levels/bad%20id', { value: 0 }],
    ['levels/%zz', { value: 0 }],
    ['levels/' + 'x'.repeat(301), { value: 0 }],
    ['profile', { ...defaultProfile, level: 0 }],
    ['profile', { ...defaultProfile, level: 80 }],
    ['profile', { ...defaultProfile, prestige: 11 }],
    ['profile', { ...defaultProfile, edition: 'other' }],
    ['profile', { ...defaultProfile, faction: 'any' }],
    ['profile', { ...defaultProfile, repOverrides: { a: null } }],
    ['profile', { ...defaultProfile, repOverrides: { a: 50.01 } }],
    [
      'profile',
      { ...defaultProfile, repOverrides: Object.fromEntries(Array.from({ length: 33 }, (_, i) => [i, 0])) },
    ],
    ['settings', {}],
    ['settings', { mode: 'wrong' }],
    ['settings', { mapId: 'wrong' }],
    ['settings', { panelHidden: 'false' }],
    ['settings', { maps: { reserve: { style: '3d' } } }],
    ['settings', { maps: { reserve: { style: '3d', layerId: 'surface' } } }],
    ['settings', { maps: { reserve: { viewport: { scale: 1, offsetX: 0 } } } }],
    ['settings', { maps: { reserve: { viewport: { scale: 1, offsetX: 0, offsetY: 0.6 } } } }],
    ['settings', { maps: { reserve: { visible: { pin: null } } } }],
    ['settings', { maps: { reserve: { visible: { unknown: true } } } }],
    ['settings', { maps: { reserve: { showLandmarks: 0 } } }],
  ])
    await api.fails(400, path, 'PUT', body)
  assert.deepEqual(await api.get('backup/export'), before)
})

async function seed(api) {
  await api.put('profile?mode=pve', {
    level: 64,
    faction: 'BEAR',
    edition: 'unheard',
    prestige: 4,
    repOverrides: { skier: -0.25 },
  })
  await api.put('tasks/start?mode=pvp-season', { value: 3 })
  await api.put('inventory/i?mode=pve', { value: 7 })
  await api.put('levels/workbench', { value: 2 })
  await api.put('done/hideout%7Cs%7C1%7Ci', { value: 1 })
  await api.post('memo/items/i', { count: 10 })
  await api.put('memo', { content: '云端备忘 📝' })
  await api.post('pins', pin)
  await api.put('settings', {
    mode: 'pve',
    panelHidden: false,
    mapId: 'reserve',
    maps: { reserve: { style: '3d', layerId: '3d-zh', showLandmarks: false, visible: { pin: true } } },
  })
  return api.get('backup/export')
}

test('D1 v1 restores fully replace records, preserve omitted settings, fill old profiles and roll back on SQL failures', async (t) => {
  const db = database(t)
  const api = client(db)
  const old = await seed(api)
  const download = await api.send('backup/export')
  assert.match(download.headers.get('Content-Disposition'), /tarkov-toolbox\.json/)
  assert.deepEqual(await download.json(), old)
  await api.fails(400, 'backup/import', 'POST', old, { 'Content-Length': String((16 << 20) + 1) })
  const pin = old.pins[0]
  for (const patch of [
    { version: 2 },
    { modes: {} },
    { memo: null },
    { pins: null },
    { pins: [pin, pin] },
    { pins: [{ ...pin, v: null }] },
    { pins: [{ ...pin, layerId: 'surface' }] },
    { pins: [{ ...pin, createdAt: 0 }] },
    { settings: { maps: { xyz: { taskId: '' } } } },
    ...[
      { profile: null },
      { memoItems: { a: 0 } },
      { tasks: { bad: 4 } },
      { levels: undefined },
      { memoItems: Object.fromEntries(Array.from({ length: 101 }, (_, i) => [i, 1])) },
    ].map((row) => ({ modes: { ...old.modes, pve: { ...old.modes.pve, ...row } } })),
  ])
    await api.fails(400, 'backup/import', 'POST', { ...old, memo: 'invalid', ...patch })
  assert.deepEqual(await api.get('backup/export'), old)
  const next = structuredClone(old)
  next.memo = '替换'
  next.settings = { mode: 'regular' }
  next.modes.pve.inventory = { other: 1 }
  next.pins = [{ ...pin, label: 'new', id: 'new' }]
  db.sql.exec(`CREATE TRIGGER fail_pins BEFORE INSERT ON user_pins
    BEGIN SELECT RAISE(ABORT, 'test-only'); END`)
  await api.fails(500, 'backup/import', 'POST', next)
  assert.deepEqual(await api.get('backup/export'), old)
  db.sql.exec('DROP TRIGGER fail_pins')
  await api.post('backup/import', next)
  assert.deepEqual(await api.get('backup/export'), next)
  delete old.modes.pve.profile
  delete old.settings
  await api.post('backup/import', old)
  const restored = await api.get('backup/export')
  assert.deepEqual(restored.settings, next.settings)
  assert.deepEqual(restored.modes.pve.profile, defaultProfile)
  assert.deepEqual(restored.modes.pve.inventory, { i: 7 })
  assert.deepEqual(restored.pins, old.pins)
})

test('D1 large v1 import chunks both values and Unicode pins into a single transaction', async (t) => {
  const db = database(t)
  const api = client(db)
  const backup = await seed(api)
  backup.modes.regular.inventory = Object.fromEntries(
    Array.from({ length: 8500 }, (_, i) => ['item-' + i + 'a'.repeat(245), i]),
  )
  backup.pins = Array.from({ length: 520 }, (_, i) => ({
    ...backup.pins[0],
    id: 'pin' + i,
    createdAt: i + 1,
    note: '📝'.repeat(1000),
  }))
  const before = db.batches.length
  await api.post('backup/import', backup)
  assert.equal(db.batches.length, before + 1)
  assert.ok(db.batches.at(-1).filter((q) => q.startsWith('INSERT INTO user_pins')).length >= 3)
  assert.deepEqual(await api.get('backup/export'), backup)
})

test('D1 v1 JSON round-trips through the real Go SQLite HTTP API and the static localStorage engine', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'toolbox-go-d1-'))
  const binary = join(dir, process.platform === 'win32' ? 'toolbox.exe' : 'toolbox')
  t.after(() => rm(dir, { recursive: true, force: true }))
  try {
    await promisify(execFile)('go', ['build', '-o', binary, './cmd/tarkov-toolbox'], {
      cwd: root,
      env: { ...process.env, CGO_ENABLED: '0' },
    })
  } catch (error) {
    if (error.code === 'ENOENT') return t.skip('Go is required for the live SQLite interoperability test')
    throw error
  }
  const server = spawn(binary, ['--addr', '127.0.0.1:0', '--db', ':memory:'], {
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(async () => {
    if (server.exitCode !== null || server.signalCode !== null) return
    const stopped = once(server, 'exit')
    server.kill()
    await stopped
  })
  const [line] = await once(server.stdout, 'data', { signal: AbortSignal.timeout(15000) })
  const host = line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0]
  async function go(path, method = 'GET', body) {
    const r = await fetch(host + '/api/' + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!r.ok) assert.fail(path + ' ' + (await r.text()))
    if (r.status !== 204) return r.json()
  }
  const api = client(database(t))
  const fromD1 = await seed(api)
  Object.assign(fromD1.settings, extendedSettings)
  await go('backup/import', 'POST', fromD1)
  assert.deepEqual(await go('backup/export'), fromD1)
  await go('inventory/from-go?mode=pvp-season', 'PUT', { value: 99 })
  await go('pins', 'POST', { ...pin, mapId: 'customs', mapStyle: '2d', layerId: 'underground' })
  await go('settings', 'PUT', { maps: { customs: { enhanceMap: false } } })
  const fromGo = await go('backup/export')
  await api.post('backup/import', fromGo)
  assert.deepEqual(await api.get('backup/export'), fromGo)

  globalThis.location = { origin }
  const local = new Map()
  globalThis.localStorage = { getItem: (k) => local.get(k) ?? null, setItem: (k, v) => local.set(k, v) }
  t.after(() => {
    delete globalThis.location
    delete globalThis.localStorage
  })
  t.mock.method(globalThis, 'fetch', offline)
  await staticRequest('backup/import', { method: 'POST', body: fromGo })
  assert.deepEqual(await staticRequest('backup/export'), fromGo)
  assert.deepEqual((await staticRequest('config')).auth, {
    accountEnabled: false,
    authenticated: false,
    user: null,
  })
  await staticRequest('settings', {
    method: 'PUT',
    body: { lastActivity: { at: 1234 }, recentRecords: [], completePrerequisites: true },
  })
  const localSettings = (await staticRequest('backup/export')).settings
  assert.deepEqual(localSettings, {
    ...fromGo.settings,
    lastActivity: { at: 1234 },
    recentRecords: [],
    completePrerequisites: true,
  })
  await staticRequest('memo', { method: 'PUT', body: { content: '旧静态版' } })
  await api.post('backup/import', JSON.parse(local.get('tarkov-toolbox:v1')))
  assert.deepEqual(await api.get('backup/export'), await staticRequest('backup/export'))
})

test('Vite cf mode gates atlas loading, routes personal data to D1 and computes public results in the browser', async (t) => {
  const vite = await testVite(t, undefined, [], 'cf')
  const { request, storageMode, isCloudD1, isStatic } = await vite.ssrLoadModule('/src/api.ts')
  assert.deepEqual([storageMode, isCloudD1, isStatic], ['d1', true, false])
  assert.equal(vite.config.server.proxy['/api'].target, 'http://127.0.0.1:8787')
  assert.equal(vite.config.server.proxy['/api'].changeOrigin, false)
  mockWindow(t)
  globalThis.location = { origin }
  t.after(() => delete globalThis.location)
  const db = database(t)
  const env = { DB: db.DB, TOOLBOX_TOKEN: 'local' }
  const calls = []
  let cookie = ''
  let expired = 0
  window.addEventListener('session-expired', () => expired++)
  const resources = {
    items: { items: { i: { name: 'n', lastLowPrice: 100 } } },
    tasks: {
      tasks: {
        t: {
          name: 'Test Quest',
          taskRequirements: [{ task: 'p' }, { task: 'failed' }],
          objectives: [{ items: ['i'], count: 5, foundInRaid: true }],
        },
        p: {},
        failed: {},
        m: { failConditions: [{ type: 'taskStatus', task: 't' }] },
        keep: { failConditions: [{ type: 'taskStatus', task: 't' }] },
      },
    },
    maps: { maps: { m: {} } },
    hideout: { s: { levels: [{ level: 1, itemRequirements: [{ item: 'i', count: 3 }] }] } },
    crafts: [{}],
    traders: { tr: {} },
  }
  t.mock.method(globalThis, 'fetch', async (path, options = {}) => {
    calls.push([path, options.method ?? 'GET', options.body && JSON.parse(options.body)])
    if (path.startsWith('/data/')) return offline(path)
    if (path.startsWith('/api/')) {
      const req = new Request(origin + path, {
        ...options,
        headers: { ...options.headers, Cookie: cookie, Origin: origin },
      })
      const response = await worker.fetch(req, env)
      if (response.headers.has('Set-Cookie')) cookie = response.headers.get('Set-Cookie').split(';')[0]
      return response
    }
    assert.equal(options.credentials, 'omit')
    assert.equal(options.headers, undefined)
    if (path.startsWith('https://escapefromtarkov.fandom.com/'))
      return Response.json({
        parse: { title: 'Test Quest', text: '<h2>指南</h2><p>打开房门带回文件</p><script>bad()</script>' },
      })
    assert.match(path, /^https:\/\/json\.tarkov\.dev\//)
    return Response.json({ data: resources[path.split('/').at(-1)] ?? {} })
  })
  await assert.rejects(request('config'), /请先输入访问令牌/)
  assert.equal(expired, 1)
  assert.deepEqual(
    calls.map(([path]) => path),
    ['/api/config'],
  )
  await assert.rejects(request('auth/login', { method: 'POST', body: { token: 'wrong' } }), /令牌不正确/)
  assert.equal(expired, 1)
  await request('auth/login', { method: 'POST', body: { token: 'local' } })
  await assert.rejects(
    request('auth/account-login', { method: 'POST', body: { username: 'absent', password: 'secret' } }),
    /用户名或密码不正确/,
  )
  assert.equal(expired, 1)
  const config = await request('config')
  assert.equal(config.storage, 'd1')
  assert.equal(config.protected, true)
  assert.deepEqual(config.urls, [origin])
  assert.equal(config.maps.length, 13)
  assert.equal(Object.values(config.landmarks).flat().length, 577)
  assert.equal(calls.filter(([path]) => path.startsWith('/data/')).length, 7)
  const put = (path, body) => request(path, { method: 'PUT', body })
  await put('inventory/i?mode=pve', { value: 2, auto: false })
  await put('tasks/failed?mode=pve', { value: 3 })
  await put('tasks/keep?mode=pve', { value: 2 })
  assert.equal(calls.filter(([path]) => path.includes('tarkov.dev')).length, 0)
  const [row] = await request('checklist?mode=pve')
  assert.deepEqual([row.owned, row.required, row.shortage, row.estimate], [2, 8, 6, 600])
  assert.equal((await request('checklist?mode=pve&source=task'))[0].required, 5)
  assert.equal((await request('catalog?mode=pve')).mode, 'pve')
  assert.equal(calls.filter(([path]) => path.includes('json.tarkov.dev')).length, 16)
  await request('refresh?mode=pve', { method: 'POST' })
  assert.equal(calls.filter(([path]) => path.includes('json.tarkov.dev')).length, 32)
  assert.ok((await request('recipes')).recipes.length)
  const guide = await request('tasks/t/guide?mode=pve')
  assert.match(guide.sections[0].html, /带回文件/)
  assert.doesNotMatch(guide.sections[0].html, /bad/)
  await put('tasks/t?mode=pve', { value: 2, auto: true, failMutex: true })
  assert.deepEqual(calls.slice(-2), [
    ['/api/state?mode=pve', 'GET', undefined],
    [
      '/api/tasks/t?mode=pve',
      'PUT',
      { value: 2, auto: true, failMutex: true, changes: { t: 2, p: 2, m: 3 } },
    ],
  ])
  assert.deepEqual((await request('state?mode=pve')).tasks, { t: 2, p: 2, m: 3, failed: 3, keep: 2 })
  assert.deepEqual(await request('checklist?mode=pve&source=task'), [])
  assert.equal((await request('checklist?mode=pve&source=hideout'))[0].required, 3)
  await assert.rejects(put('tasks/missing?mode=pve', { value: 2, auto: true }), /未找到任务/)
  await request('auth/logout', { method: 'POST' })
  await assert.rejects(request('state'), /HTTP 401/)
  assert.equal(expired, 2)
})

test('Vite keeps Go and static modes separate from D1 and their original API transports intact', async (t) => {
  const normal = await testVite(t)
  const go = await normal.ssrLoadModule('/src/api.ts')
  const staticServer = await testVite(t, undefined, [], 'static')
  const local = await staticServer.ssrLoadModule('/src/api.ts')
  assert.deepEqual([go.storageMode, go.isStatic, go.isCloudD1], ['go', false, false])
  assert.deepEqual([local.storageMode, local.isStatic, local.isCloudD1], ['local', true, false])
  globalThis.location = { origin }
  globalThis.localStorage = { getItem: () => null }
  t.after(() => {
    delete globalThis.location
    delete globalThis.localStorage
  })
  const paths = []
  t.mock.method(globalThis, 'fetch', async (path) => {
    paths.push(path)
    return path.startsWith('/data/') ? offline(path) : Response.json({ backend: 'go' })
  })
  assert.deepEqual(await go.request('catalog?mode=pve'), { backend: 'go' })
  assert.equal((await local.request('state')).memo, '')
  assert.deepEqual(
    paths.filter((path) => path.startsWith('/api/')),
    ['/api/catalog?mode=pve'],
  )
})

test('Settings renders cloud sync, token status and legacy import only in the relevant mode', async (t) => {
  const session = {
    name: 'toolbox-test-session',
    enforce: 'pre',
    load(id) {
      if (id.endsWith('/src/session.ts')) return 'export const useSession = () => globalThis.testSession'
    },
  }
  globalThis.testSession = {
    config: { protected: false, urls: [origin] },
    busy: ref(false),
    mode: 'pve',
    pending: ref(false),
    catalog: ref(),
  }
  let local = null
  globalThis.localStorage = {
    getItem(key) {
      assert.equal(key, 'tarkov-toolbox:v1')
      return local
    },
  }
  t.after(() => {
    delete globalThis.testSession
    delete globalThis.localStorage
  })
  for (const mode of ['development', 'static', 'cf']) {
    const vite = await testVite(t, undefined, [session], mode)
    const { default: Page } = await vite.ssrLoadModule('/src/SettingsPage.vue')
    const render = () => renderToString(h(Page))
    const html = await render()
    assert.match(html, /个人数据备份/)
    assert.doesNotMatch(html, /将本机旧数据导入云端 D1/)
    if (mode === 'cf') {
      assert.match(html, /多设备云端同步已启用 · Cloudflare D1/)
      assert.match(html, /立即同步云端/)
      assert.match(html, /TOOLBOX_TOKEN/)
      assert.doesNotMatch(html, /--token|退出登录/)
      local = '{"version":1}'
      globalThis.testSession.config.protected = true
      const loggedIn = await render()
      assert.match(loggedIn, /将本机旧数据导入云端 D1/)
      assert.match(loggedIn, /已登录 · 令牌保护已启用/)
      assert.match(loggedIn, /退出登录/)
      assert.doesNotMatch(loggedIn, /TOOLBOX_TOKEN/)
      globalThis.localStorage.getItem = () => {
        throw new Error('storage disabled')
      }
      assert.doesNotMatch(await render(), /将本机旧数据导入云端 D1/)
    } else {
      assert.doesNotMatch(html, /云端同步|TOOLBOX_TOKEN|云端 D1/)
      if (mode === 'static') {
        assert.match(html, /本地存储模式（纯静态版）/)
        assert.doesNotMatch(html, /服务地址|访问令牌/)
      } else {
        assert.match(html, /服务地址/)
        assert.match(html, /--token/)
      }
    }
  }
})

const extendedSettings = {
  lastPage: 'tasks',
  lastHash: '#tasks/123',
  completePrerequisites: false,
  lastActivity: {
    page: 'tasks',
    hash: '#tasks/123',
    mapId: 'reserve',
    taskId: '123',
    taskName: '任务',
    mode: 'pve',
    at: 123,
    device: 'Mac',
  },
  recentRecords: [
    {
      kind: 'task',
      id: '123',
      label: '任务',
      sublabel: '详情',
      hash: '#tasks/123',
      mode: 'pve',
      at: 123,
      device: 'Mac',
    },
  ],
}

test('D1 upgrades populated v1 data on cold start and preserves account scopes on migration replay', async (t) => {
  const db = database(t)
  db.sql.exec(migration)
  db.sql.exec(`INSERT INTO user_values VALUES('regular','inventory','a',12);
 INSERT INTO user_profiles VALUES('regular','${JSON.stringify({ ...defaultProfile, level: 21 })}');
 INSERT INTO user_pins VALUES('p','reserve','3d','3d-zh',0,1,'pin','','#aaaaaa',1);
 INSERT INTO user_kv VALUES('memo','legacy');`)
  const api = client(db)
  const st = await api.get('state')
  assert.equal(st.inventory.a, 12)
  assert.equal(st.memo, 'legacy')
  assert.equal(st.profile.level, 21)
  assert.equal(st.pins[0].id, 'p')
  db.sql.exec("INSERT INTO user_kv VALUES('signed-in','memo','mine')")
  db.sql.exec(accountsMigration)
  assert.equal(db.sql.prepare("SELECT value FROM user_kv WHERE user_id='signed-in'").get().value, 'mine')
  assert.deepEqual(await client({ DB: db.binding() }).get('state'), st)
})

test('D1 account cookies, password changes, ownership, expiry and explicit logout', async (t) => {
  const db = database(t),
    api = client(db)
  const credentials = { username: ' Alice ', password: 'secret', deviceName: 'Mac' }
  for (const [route, method] of [
    ['auth/password', 'PUT'],
    ['auth/claim-legacy', 'POST'],
    ['auth/sessions/x', 'DELETE'],
  ])
    await api.fails(401, route, method)
  for (const bad of [
    { username: 'aa' },
    { password: 'short' },
    { password: 'bad\0pwd' },
    { displayName: ' ' },
    { deviceName: 'a'.repeat(81) },
  ])
    await api.fails(400, 'auth/register', 'POST', { ...credentials, ...bad })
  const r = await api.send('auth/register', 'POST', credentials)
  const cookie = r.headers.get('Set-Cookie')
  assert.match(
    cookie,
    /^toolbox_user=[a-f0-9]+; Path=\/api\/; HttpOnly; SameSite=Strict; Max-Age=2592000; Secure$/,
  )
  const first = { Cookie: cookie.split(';')[0] }
  const { user, session } = await r.json()
  assert.equal(user.username, 'alice')
  assert.equal(user.displayName, 'Alice')
  assert.equal(session.current, true)
  assert.equal(session.expiresAt - session.createdAt, 2592000000)
  assert.match(
    db.sql.prepare('SELECT password_hash FROM users').get().password_hash,
    /^pbkdf2_sha256\$100000\$[a-f0-9]{32}\$[a-f0-9]{64}$/,
  )
  assert.notEqual(
    db.sql.prepare('SELECT token_hash FROM user_sessions').get().token_hash,
    first.Cookie.split('=')[1],
  )
  await api.fails(409, 'auth/register', 'POST', { ...credentials, username: 'ALICE' })
  await api.fails(401, 'auth/account-login', 'POST', { ...credentials, password: 'not it' })
  const login = async () => ({
    Cookie: (await api.send('auth/account-login', 'POST', { ...credentials, deviceName: 'phone' })).headers
      .get('Set-Cookie')
      .split(';')[0],
  })
  const second = await login()
  db.sql.exec('UPDATE user_sessions SET last_seen_at=1')
  const me = await client({ DB: db.binding() }).get('auth/me', first)
  assert.equal(me.currentSessionId, session.id)
  assert.deepEqual(me.user, user)
  assert.equal(me.sessions.length, 2)
  assert.ok(me.sessions.find((s) => s.current).lastSeenAt > 1)
  const revoke = 'auth/sessions/' + me.sessions.find((s) => !s.current).id
  assert.equal((await api.send(revoke, 'DELETE', undefined, first)).status, 204)
  await api.fails(404, revoke, 'DELETE', undefined, first)
  assert.equal((await api.get('config', second)).auth.authenticated, false)
  const third = await login()
  await api.fails(401, 'auth/password', 'PUT', { currentPassword: 'wrong!', newPassword: 'changed' }, first)
  await api.put('auth/password', { currentPassword: 'secret', newPassword: 'changed' }, first)
  assert.equal((await api.get('auth/me', third)).authenticated, false)
  assert.equal((await api.get('auth/me', first)).sessions.length, 1)
  await api.fails(401, 'auth/account-login', 'POST', credentials)
  credentials.password = 'changed'
  const fourth = await login()
  await api.post('auth/account-logout', undefined, first)
  assert.equal((await api.get('auth/me', first)).authenticated, false)
  db.sql.exec('UPDATE user_sessions SET expires_at=1')
  assert.equal((await api.get('auth/me', fourth)).authenticated, false)
})

test('D1 copies legacy data and isolates all personal writes, pins, settings revisions and backup replacement', async (t) => {
  const db = database(t),
    api = client(db)
  const guest = await seed(api)
  async function register(username, claimLocalData) {
    const res = await api.send('auth/register', 'POST', { username, password: 'secret', claimLocalData })
    assert.equal(res.status, 200)
    assert.equal((await res.json()).hasLegacyData, true)
    return { Cookie: res.headers.get('Set-Cookie').split(';')[0] }
  }
  const alice = await register('alice', true),
    bob = await register('bob', false)
  const a = await api.get('backup/export', alice)
  assert.notEqual(a.pins[0].id, guest.pins[0].id)
  assert.deepEqual({ ...a, pins: a.pins.map((p) => ({ ...p, id: guest.pins[0].id })) }, guest)
  const empty = await api.get('backup/export', bob)
  assert.deepEqual(empty.modes.pve.inventory, {})
  assert.equal(empty.memo, '')
  assert.deepEqual(empty.pins, [])
  await api.fails(
    404,
    'auth/sessions/' + (await api.get('auth/me', alice)).currentSessionId,
    'DELETE',
    undefined,
    bob,
  )
  const path = 'pins/' + a.pins[0].id
  await api.fails(404, path, 'PUT', { label: 'no', note: '', color: '#aaaaaa' }, bob)
  await api.send(path, 'DELETE', undefined, bob)
  await api.post('auth/claim-legacy', undefined, bob)
  assert.equal((await api.get('state', bob)).memo, guest.memo)
  await api.post('backup/import', empty, bob)
  for (const key of ['levels', 'tasks', 'done', 'inventory'])
    await api.put(key + '/item?mode=pve', { value: 1 }, bob)
  await api.put('profile?mode=pve', { ...defaultProfile, level: 5 }, bob)
  await api.post('memo/items/i', { count: 7 }, bob)
  await api.put('memo', { content: 'bob' }, bob)
  await api.post('pins', pin, bob)
  assert.deepEqual(await api.get('backup/export', alice), a)
  const rev = { 'X-Settings-Revision': '0123456789abcdef01234567:1' }
  for (const h of [alice, bob]) {
    await api.put('settings', extendedSettings, { ...h, ...rev })
    assert.deepEqual((await api.get('state', h)).settings.lastActivity, extendedSettings.lastActivity)
  }
  await api.put('settings', { lastActivity: { at: 2 }, recentRecords: [] }, bob)
  const updated = (await api.get('state', bob)).settings
  assert.deepEqual(updated.lastActivity, { at: 2 })
  assert.deepEqual(updated.recentRecords, [])
  assert.deepEqual((await api.get('state', alice)).settings.recentRecords, extendedSettings.recentRecords)
  assert.deepEqual(await api.get('backup/export'), guest)
  db.sql.exec("CREATE TRIGGER reject_claim BEFORE INSERT ON user_pins BEGIN SELECT RAISE(ABORT,'no'); END")
  await api.fails(500, 'auth/claim-legacy', 'POST', undefined, bob)
  assert.equal((await api.get('state', bob)).memo, 'bob')
})
