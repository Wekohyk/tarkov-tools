import assert from 'node:assert/strict'
import { test } from 'node:test'
import { effectScope, nextTick } from 'vue'
import { defaultProfile, mockWindow, testVite } from './fixtures.mjs'
import { cameraFrom, home, safeViewport, viewportFrom } from '../src/maps/geometry.ts'

const maps = [
  { id: 'customs', styles: { '2d': { layers: [{ id: 'underground' }] } } },
  {
    id: 'reserve',
    styles: {
      '2d': { layers: [{ id: 'bunkers' }] },
      satellite: { layers: [{ id: 'bunkers' }, { id: '3rd-floor' }] },
      '3d': {
        kind: '3d',
        defaultLayerId: '3d-zh',
        supportsMarkers: false,
        supportsLandmarks: false,
        supportsPins: true,
        layers: [{ id: '3d-en' }, { id: '3d-zh' }, { id: 'underground-3d' }],
      },
    },
  },
]
const viewport = { scale: 3.5, offsetX: 0.25, offsetY: -0.125 }

async function setup(t, initial = {}) {
  const vite = await testVite(t, false)
  const { useMapSettings } = await vite.ssrLoadModule('/src/maps/useMapSettings.ts')
  const scope = effectScope()
  t.after(() => scope.stop())
  mockWindow(t)
  globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  t.after(() => delete globalThis.document)
  const timers = new Map()
  let timer = 0
  window.setTimeout = (callback, delay) => {
    assert.equal(delay, 400)
    timers.set(++timer, callback)
    return timer
  }
  window.clearTimeout = (id) => timers.delete(id)
  const writes = []
  const { mock } = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/settings')
    assert.equal(options.method, 'PUT')
    assert.equal(options.keepalive, true)
    writes.push(JSON.parse(options.body))
    return new Response(null, { status: 204 })
  })
  const prefs = scope.run(() => useMapSettings(maps, initial))
  return { prefs, timers, writes, mock, scope }
}

test('hydration restores the exact map and switches without writing defaults', async (t) => {
  const visible = { extract: false, transit: true, lock: true, switch: true, task: true, pin: false }
  const initial = {
    mode: 'pve',
    mapId: 'reserve',
    panelHidden: true,
    maps: { reserve: { style: 'satellite', layerId: '3rd-floor', visible, viewport, taskId: 'task-42' } },
  }
  const { prefs, timers, writes } = await setup(t, initial)
  assert.equal(prefs.map.value.id, 'reserve')
  assert.equal(prefs.base.value, maps[1].styles.satellite)
  assert.equal(prefs.floor.value, '3rd-floor')
  assert.equal(prefs.hidden.value, true)
  assert.deepEqual(prefs.visible.value, visible)
  assert.equal(prefs.taskId.value, 'task-42')
  assert.deepEqual(prefs.viewport.value, viewport)
  await nextTick()
  window.dispatchEvent(new Event('pagehide'))
  await prefs.saveSettings()
  assert.equal(timers.size, 0)
  assert.deepEqual(writes, [])
})

test('unavailable maps, styles and floors safely fall back without changing the server', async (t) => {
  const { prefs, timers } = await setup(t, {
    mapId: 'obsolete',
    maps: {
      customs: {
        style: 'satellite',
        layerId: '3rd-floor',
        viewport: { scale: 900, offsetX: -50, offsetY: Infinity },
      },
    },
  })
  assert.equal(prefs.map.value.id, 'customs')
  assert.equal(prefs.styleId.value, '2d')
  assert.equal(prefs.floor.value, 'surface')
  assert.deepEqual(prefs.viewport.value, { scale: 12, offsetX: -0.5, offsetY: 0 })
  assert.deepEqual(prefs.visible.value, {
    extract: true,
    transit: true,
    lock: false,
    switch: false,
    task: false,
    pin: true,
  })
  prefs.chooseMap('invalid')
  assert.equal(timers.size, 0)
})

test('rapid switches, changes and pans coalesce by map and preserve distinct layers and viewports', async (t) => {
  const { prefs, timers, writes } = await setup(t)
  prefs.chooseBase('2d', 'underground')
  prefs.visible.value = { ...prefs.visible.value, switch: true }
  prefs.setViewport({ scale: 1.35, offsetX: 0.1, offsetY: -0.2 })
  prefs.chooseMap('reserve')
  prefs.chooseBase('satellite', '3rd-floor')
  prefs.hidden.value = true
  prefs.visible.value = { ...prefs.visible.value, extract: false, lock: true }
  prefs.visible.value = { ...prefs.visible.value, pin: false }
  for (let i = 0; i < 100; i++) prefs.setViewport({ ...viewport, offsetX: i / 400 })
  prefs.setViewport(viewport)
  prefs.chooseMap('customs')
  assert.equal(prefs.floor.value, 'underground')
  assert.equal(prefs.viewport.value.scale, 1.35)
  assert.equal(prefs.visible.value.switch, true)
  prefs.chooseMap('reserve')
  assert.equal(prefs.floor.value, '3rd-floor')
  assert.deepEqual(prefs.viewport.value, viewport)
  assert.equal(prefs.visible.value.switch, false)
  assert.equal(writes.length, 0)
  assert.equal(timers.size, 1)
  await [...timers.values()][0]()
  assert.equal(writes.length, 1)
  assert.deepEqual(writes[0], {
    mapId: 'reserve',
    panelHidden: true,
    maps: {
      customs: {
        style: '2d',
        layerId: 'underground',
        taskId: '',
        visible: { switch: true },
        viewport: { scale: 1.35, offsetX: 0.1, offsetY: -0.2 },
      },
      reserve: {
        style: 'satellite',
        layerId: '3rd-floor',
        taskId: '',
        visible: { extract: false, lock: true, pin: false },
        viewport,
      },
    },
  })
  assert.equal(timers.size, 0)
  prefs.chooseBase('2d', prefs.floor.value)
  assert.equal(prefs.floor.value, 'surface')
  prefs.setViewport(viewportFrom(home, 880, 1.25))
  document.visibilityState = 'hidden'
  document.dispatchEvent(new Event('visibilitychange'))
  assert.equal(writes.length, 2)
  assert.deepEqual(writes[1].maps.reserve.viewport, { scale: 1, offsetX: 0, offsetY: 0 })
  await prefs.saveSettings()
})

test('settings saves serialize in-flight changes and retain newer edits on failure', async (t) => {
  const { prefs, mock, writes, timers } = await setup(t)
  const first = Promise.withResolvers()
  mock.mockImplementationOnce(() => first.promise)
  prefs.chooseMap('reserve')
  prefs.chooseBase('satellite', '3rd-floor')
  const saving = prefs.saveSettings()
  prefs.chooseBase('satellite', 'bunkers')
  prefs.setViewport(viewport)
  const concurrent = prefs.saveSettings()
  assert.equal(mock.callCount(), 1)
  first.resolve(Response.json({ error: '暂时离线' }, { status: 503 }))
  assert.deepEqual(await Promise.all([saving, concurrent]), [false, false])
  assert.match(prefs.saveError.value, /暂时离线/)
  assert.equal(timers.size, 0)
  assert.equal(prefs.floor.value, 'bunkers')
  window.dispatchEvent(new Event('online'))
  assert.equal(await prefs.saveSettings(), true)
  assert.equal(writes.length, 1)
  assert.equal(writes[0].maps.reserve.layerId, 'bunkers')
  assert.deepEqual(writes[0].maps.reserve.viewport, viewport)
  assert.equal(prefs.saveError.value, '')
  const slow = Promise.withResolvers()
  mock.mockImplementationOnce(() => slow.promise)
  prefs.visible.value = { ...prefs.visible.value, task: true }
  const exporting = prefs.saveSettings()
  prefs.visible.value = { ...prefs.visible.value, pin: false }
  slow.resolve(new Response(null, { status: 204 }))
  assert.equal(await exporting, true)
  assert.deepEqual(writes.at(-1).maps.reserve.visible, { pin: false })
  assert.equal(mock.callCount(), 4)
})

test('a slow background PUT does not interrupt a second pan debounce', async (t) => {
  const { prefs, mock, timers, writes } = await setup(t)
  const slow = Promise.withResolvers()
  mock.mockImplementationOnce(() => slow.promise)
  prefs.setViewport(viewport)
  const background = [...timers.values()][0]()
  prefs.setViewport({ ...viewport, offsetX: 0.3 })
  slow.resolve(new Response(null, { status: 204 }))
  await background
  assert.equal(mock.callCount(), 1)
  assert.equal(timers.size, 1)
  prefs.setViewport({ ...viewport, offsetX: 0.4 })
  await [...timers.values()][0]()
  assert.equal(mock.callCount(), 2)
  assert.equal(writes[0].maps.customs.viewport.offsetX, 0.4)
})

test('mode changes wait for map edits made while the mode request was in flight', async (t) => {
  const vite = await testVite(t, false)
  const { createSession } = await vite.ssrLoadModule('/src/session.ts')
  const scope = effectScope()
  t.after(() => scope.stop())
  mockWindow(t)
  globalThis.document = new EventTarget()
  t.after(() => delete globalThis.document)
  const started = Promise.withResolvers()
  const response = Promise.withResolvers()
  const events = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === '/api/catalog?mode=regular') return Response.json({})
    assert.equal(url, '/api/settings')
    const body = JSON.parse(options.body)
    events.push(body)
    if (body.mode) {
      started.resolve()
      return response.promise
    }
    return new Response(null, { status: 204 })
  })
  const session = scope.run(() =>
    createSession({
      mode: 'regular',
      config: { maps },
      initial: { settings: {}, memo: '' },
      reload: () => events.push('reload'),
    }),
  )
  const switching = session.changeMode('pve')
  await started.promise
  session.mapSettings.chooseMap('reserve')
  session.mapSettings.chooseBase('satellite', '3rd-floor')
  session.mapSettings.setViewport(viewport)
  response.resolve(new Response(null, { status: 204 }))
  await switching
  assert.deepEqual(events, [
    { mode: 'pve' },
    {
      mapId: 'reserve',
      maps: { reserve: { style: 'satellite', layerId: '3rd-floor', taskId: '', viewport } },
    },
    'reload',
  ])
})

test('task links select a real 2D floor, persist selection and flush before page exit', async (t) => {
  const { prefs, scope, timers, writes } = await setup(t, {
    mapId: 'reserve',
    maps: { reserve: { style: 'satellite', layerId: '3rd-floor' } },
  })
  assert.equal(prefs.openLink(new URLSearchParams('map=reserve&floor=bunkers&task=abc')), 'abc')
  assert.equal(prefs.styleId.value, '2d')
  assert.equal(prefs.floor.value, 'bunkers')
  assert.equal(prefs.taskId.value, 'abc')
  assert.equal(prefs.visible.value.task, true)
  window.dispatchEvent(new Event('pagehide'))
  assert.equal(writes.length, 1)
  assert.equal(writes[0].maps.reserve.taskId, 'abc')
  await prefs.saveSettings()
  prefs.visible.value = { ...prefs.visible.value, task: false }
  assert.equal(prefs.taskId.value, '')
  await prefs.saveSettings()
  assert.equal(writes.at(-1).maps.reserve.taskId, '')
  scope.stop()
  window.dispatchEvent(new Event('pagehide'))
  assert.equal(writes.length, 2)
  assert.equal(timers.size, 0)
})

test('the same map center survives resizing and zoom limits are safe', () => {
  const desktop = cameraFrom(viewport, 1000, 2)
  const mobile = cameraFrom(viewport, 320, 2)
  assert.deepEqual(desktop, { zoom: 3.5, x: 875, y: -218.75 })
  assert.deepEqual(mobile, { zoom: 3.5, x: 280, y: -70 })
  assert.deepEqual(viewportFrom(desktop, 1000, 2), viewport)
  assert.deepEqual(viewportFrom(mobile, 320, 2), viewport)
  assert.deepEqual(safeViewport({ scale: 0, offsetX: NaN, offsetY: 2 }), {
    scale: 0.65,
    offsetX: 0,
    offsetY: 0.5,
  })
  assert.deepEqual(safeViewport(), { scale: 1, offsetX: 0, offsetY: 0 })
})

test('only a fresh database can migrate legacy local choices, then re-read the winning mode', async (t) => {
  const vite = await testVite(t, false)
  const { loadState } = await vite.ssrLoadModule('/src/loadState.ts')
  const first = { settings: {}, tasks: {} }
  const persisted = {
    profile: defaultProfile,
    settings: { mode: 'pvp-season', mapId: 'customs' },
    tasks: { correct: 1 },
  }
  const { signal } = new AbortController()
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init.method, init.body && JSON.parse(init.body)])
    if (init.method === 'PUT') return new Response(null, { status: 204 })
    return Response.json(calls.length === 1 ? first : persisted)
  })
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor)
    else delete globalThis.localStorage
  })
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (key) => ({ 'toolbox-mode': 'pve', 'toolbox-map': 'reserve' })[key] },
  })
  assert.deepEqual(await loadState(maps, signal), persisted)
  assert.deepEqual(await loadState(maps, signal), persisted)
  assert.deepEqual(calls, [
    ['/api/state', 'GET', undefined],
    ['/api/settings?initial=1', 'PUT', { mode: 'pve', mapId: 'reserve' }],
    ['/api/state', 'GET', undefined],
    ['/api/state', 'GET', undefined],
  ])
})

test('unavailable browser storage never prevents startup or causes default writes', async (t) => {
  const vite = await testVite(t, false)
  const { loadState } = await vite.ssrLoadModule('/src/loadState.ts')
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor)
    else delete globalThis.localStorage
  })
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('disabled')
    },
  })
  const { mock } = t.mock.method(globalThis, 'fetch', async () => Response.json({ settings: {} }))
  const { signal } = new AbortController()
  assert.deepEqual(await loadState(maps, signal), { settings: {}, profile: defaultProfile })
  assert.equal(mock.callCount(), 1)
  mock.mockImplementationOnce(async () => Response.json({ tasks: {}, pins: [] }))
  await assert.rejects(loadState(maps, signal), /Go 服务未提供地图设置.*make dev/)
})

test('page exit supersedes a slow request without allowing a late rejection to undo newer edits', async (t) => {
  const { prefs, mock, timers, writes } = await setup(t)
  const slow = Promise.withResolvers()
  mock.mockImplementationOnce(() => slow.promise)
  prefs.chooseMap('reserve')
  prefs.chooseBase('satellite', '3rd-floor')
  const saving = prefs.saveSettings()
  prefs.chooseMap('customs')
  prefs.chooseBase('2d', 'underground')
  window.dispatchEvent(new Event('pagehide'))
  assert.equal(mock.callCount(), 2)
  const revisions = mock.calls.map((call) => call.arguments[1].headers['X-Settings-Revision'])
  assert.match(revisions[0], /^[a-f0-9]{24}:1$/)
  assert.equal(revisions[1], revisions[0].replace(/:1$/, ':2'))
  assert.equal(writes[0].mapId, 'customs')
  assert.equal(writes[0].maps.customs.layerId, 'underground')
  assert.equal(writes[0].maps.reserve.layerId, '3rd-floor')
  assert.equal(timers.size, 0)
  slow.reject(new Error('old document closed'))
  assert.equal(await saving, true)
  assert.equal(prefs.saveError.value, '')
  await prefs.saveSettings()
  assert.equal(mock.callCount(), 2)
})

test('3D preferences restore a saved subview and normalize stale selections without writing on load', async (t) => {
  const { prefs, writes, timers } = await setup(t, {
    mapId: 'reserve',
    maps: {
      reserve: { style: '3d', layerId: 'underground-3d', viewport, showLandmarks: false, enhanceMap: true },
    },
  })
  assert.equal(prefs.styleId.value, '3d')
  assert.equal(prefs.floor.value, 'underground-3d')
  assert.equal(prefs.base.value, maps[1].styles['3d'])
  assert.deepEqual(prefs.viewport.value, viewport)
  assert.equal(prefs.showLandmarks.value, false)
  assert.equal(prefs.enhanceMap.value, true)
  prefs.chooseBase('3d', 'underground-3d')
  assert.equal(timers.size, 0)
  prefs.chooseBase('3d', 'surface')
  assert.equal(prefs.floor.value, '3d-zh')
  assert.deepEqual(prefs.viewport.value, safeViewport())
  await prefs.saveSettings()
  assert.deepEqual(writes, [
    {
      mapId: 'reserve',
      maps: { reserve: { style: '3d', layerId: '3d-zh', taskId: '', viewport: safeViewport() } },
    },
  ])
})

test('3D hydration uses the actual style default when a saved layer no longer exists', async (t) => {
  const { prefs, timers } = await setup(t, {
    mapId: 'reserve',
    maps: { reserve: { style: '3d', layerId: 'old-main' } },
  })
  assert.equal(prefs.styleId.value, '3d')
  assert.equal(prefs.floor.value, '3d-zh')
  assert.equal(timers.size, 0)
})

test('changing projections or reference images resets the camera while overlay changes preserve it', async (t) => {
  const { prefs, writes } = await setup(t, { mapId: 'reserve' })
  prefs.setViewport(viewport)
  prefs.chooseBase('2d', 'bunkers')
  assert.deepEqual(prefs.viewport.value, viewport)
  prefs.chooseBase('satellite')
  assert.equal(prefs.floor.value, 'surface')
  assert.deepEqual(prefs.viewport.value, safeViewport())
  prefs.setViewport(viewport)
  prefs.chooseBase('satellite', 'bunkers')
  assert.deepEqual(prefs.viewport.value, viewport)
  prefs.chooseBase('3d')
  assert.equal(prefs.floor.value, '3d-zh')
  assert.deepEqual(prefs.viewport.value, safeViewport())
  prefs.setViewport(viewport)
  prefs.chooseBase('3d', '3d-en')
  assert.deepEqual(prefs.viewport.value, safeViewport())
  prefs.setViewport(viewport)
  prefs.chooseMap('customs')
  prefs.chooseMap('reserve')
  assert.equal(prefs.floor.value, '3d-en')
  assert.deepEqual(prefs.viewport.value, viewport)
  prefs.chooseBase('2d')
  assert.equal(prefs.floor.value, 'surface')
  assert.deepEqual(prefs.viewport.value, safeViewport())
  await prefs.saveSettings()
  assert.equal(writes.length, 1)
  assert.deepEqual(writes[0].maps.reserve.viewport, safeViewport())
})

test('landmark and enhancement switches debounce independently per map and preserve explicit false', async (t) => {
  const { prefs, timers, writes } = await setup(t)
  assert.equal(prefs.showLandmarks.value, true)
  assert.equal(prefs.enhanceMap.value, false)
  prefs.showLandmarks.value = true
  prefs.enhanceMap.value = false
  assert.equal(timers.size, 0)
  prefs.showLandmarks.value = false
  prefs.enhanceMap.value = true
  prefs.chooseMap('reserve')
  assert.equal(prefs.showLandmarks.value, true)
  assert.equal(prefs.enhanceMap.value, false)
  prefs.enhanceMap.value = true
  prefs.chooseMap('customs')
  assert.equal(prefs.showLandmarks.value, false)
  assert.equal(prefs.enhanceMap.value, true)
  assert.equal(timers.size, 1)
  assert.equal(writes.length, 0)
  await [...timers.values()][0]()
  assert.deepEqual(writes, [
    {
      mapId: 'customs',
      maps: { customs: { showLandmarks: false, enhanceMap: true }, reserve: { enhanceMap: true } },
    },
  ])
  prefs.enhanceMap.value = false
  await prefs.saveSettings()
  assert.deepEqual(writes[1], { mapId: 'customs', maps: { customs: { enhanceMap: false } } })
})

test('a landmark hit exits the reference view, reveals the matching floor and retains unrelated filters', async (t) => {
  const { prefs, writes } = await setup(t, {
    mapId: 'reserve',
    maps: {
      reserve: {
        style: '3d',
        layerId: '3d-en',
        showLandmarks: false,
        enhanceMap: true,
        viewport,
        visible: { pin: false, lock: true },
      },
    },
  })
  prefs.openResult({ kind: 'landmark', style: '2d', layerId: 'bunkers', point: { id: 'black-knight' } })
  assert.equal(prefs.styleId.value, '2d')
  assert.equal(prefs.floor.value, 'bunkers')
  assert.equal(prefs.showLandmarks.value, true)
  assert.equal(prefs.enhanceMap.value, true)
  assert.equal(prefs.visible.value.pin, false)
  assert.equal(prefs.visible.value.lock, true)
  await prefs.saveSettings()
  assert.deepEqual(writes[0].maps.reserve, {
    style: '2d',
    layerId: 'bunkers',
    taskId: '',
    showLandmarks: true,
    viewport: safeViewport(),
  })
  prefs.openResult({
    kind: 'marker',
    style: '2d',
    layerId: 'surface',
    point: { type: 'task', taskId: 'search' },
  })
  assert.equal(prefs.visible.value.task, true)
  assert.equal(prefs.taskId.value, 'search')
  assert.equal(prefs.floor.value, 'surface')
})

test('task navigation from 3D always resolves the public 2D floor and resets the reference offset', async (t) => {
  const { prefs, writes } = await setup(t, {
    mapId: 'reserve',
    maps: { reserve: { style: '3d', layerId: 'underground-3d', viewport } },
  })
  assert.equal(prefs.openLink(new URLSearchParams('map=reserve&task=task42&floor=bunkers')), 'task42')
  assert.equal(prefs.styleId.value, '2d')
  assert.equal(prefs.floor.value, 'bunkers')
  assert.deepEqual(prefs.viewport.value, safeViewport())
  await prefs.saveSettings()
  assert.deepEqual(writes[0].maps.reserve, {
    style: '2d',
    layerId: 'bunkers',
    taskId: 'task42',
    visible: { task: true },
    viewport: safeViewport(),
  })
})

test('activity and recent records enforce exact keys, safe timestamps, text and map limits', async () => {
  const { validateSettings, ValidationError } = await import('../src/personal.ts')
  const atlas = { byId: new Set(['reserve']) }
  const record = { kind: 'task', id: 'x', label: '任务', hash: '#tasks', at: 1 }
  const validate = (s) => validateSettings(s, atlas)
  validate({})
  for (const lastPage of ['maps', 'market', 'tasks', 'checklist', 'hideout', 'cultist', 'memo', 'settings'])
    validate({ lastPage })
  validate({
    lastHash: '#' + '🍄'.repeat(299),
    completePrerequisites: false,
    lastActivity: { at: Number.MAX_SAFE_INTEGER, mapId: 'reserve' },
    recentRecords: Array(20).fill(record),
  })
  for (const patch of [
    { lastPage: 'map' },
    { lastHash: '' },
    { lastHash: '#' + 'x'.repeat(300) },
    { completePrerequisites: 1 },
    { recentRecords: null },
    { recentRecords: Array(21).fill(record) },
    ...[
      { at: 0 },
      { at: 1.5 },
      { at: 2 ** 53 },
      { mapId: 'no' },
      { mode: 'bad' },
      { page: 'bad' },
      { taskId: 'bad id' },
      { hash: 'bad' },
      { taskName: 'x'.repeat(121) },
      { device: 'x'.repeat(81) },
      { extra: true },
    ].map((x) => ({ lastActivity: { at: 1, ...x } })),
    ...[
      { kind: 'bad' },
      { id: '' },
      { id: 'x'.repeat(301) },
      { label: ' ' },
      { sublabel: 'x'.repeat(121) },
      { hash: 'bad' },
      { mode: 'bad' },
      { at: 0 },
      { device: '\0' },
      { extra: true },
    ].map((x) => ({ recentRecords: [{ ...record, ...x }] })),
  ])
    assert.throws(() => validate(patch), ValidationError)
})

test('activity is bounded and account refresh respects dirty edits and visibility duration', async (t) => {
  const vite = await testVite(t, false)
  const { createSession } = await vite.ssrLoadModule('/src/session.ts')
  const scope = effectScope()
  t.after(() => {
    scope.stop()
    delete globalThis.document
  })
  mockWindow(t)
  globalThis.document = new EventTarget()
  const auth = { accountEnabled: true, authenticated: true, user: { id: 'u' } }
  let now = 100000
  t.mock.method(Date, 'now', () => now)
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url) => {
    requests.push(url)
    if (url.includes('/state'))
      return Response.json({ memo: '远端', settings: { completePrerequisites: true, recentRecords: [] } })
    if (url.includes('auth/me')) return Response.json(auth)
    return Response.json({})
  })
  const session = scope.run(() =>
    createSession({ mode: 'regular', config: { maps, auth }, initial: { memo: '', settings: {} } }),
  )
  for (let i = 0; i < 23; i++)
    session.recordActivity({
      kind: 'task',
      id: String(i % 21),
      label: '任务',
      hash: '#tasks?task=' + (i % 21),
      page: 'tasks',
    })
  const prefs = session.mapSettings.settings.value
  assert.equal(prefs.recentRecords.length, 20)
  assert.equal(new Set(prefs.recentRecords.map((r) => r.id)).size, 20)
  assert.equal(prefs.lastHash, '#tasks?task=1')
  await session.syncAccount(true)
  assert.equal(requests.length, 1)
  await session.saveChanges()
  function hideFor(ms) {
    document.visibilityState = 'hidden'
    document.dispatchEvent(new Event('visibilitychange'))
    now += ms
    document.visibilityState = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
  }
  hideFor(19999)
  assert.equal(requests.length, 2)
  hideFor(20000)
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(requests.slice(2), ['/api/state?mode=regular', '/api/auth/me'])
  assert.equal(session.note.value, '远端')
  assert.equal(session.completePrerequisites.value, true)
  assert.deepEqual(session.mapSettings.settings.value.recentRecords, [])
  session.editNote('未保存')
  hideFor(25000)
  assert.equal(requests.length, 4)
})
