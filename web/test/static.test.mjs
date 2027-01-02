import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { defaultProfile, taskFixture } from './fixtures.mjs'
import { loadAtlas } from '../src/static/atlas.ts'
import { project, visibleLayers } from '../src/static/projection.ts'
import { buildCatalog } from '../src/static/catalog.ts'
import { fleaFee, calculateCraft } from '../src/static/market.ts'
import { roundToEven } from '../src/static/wire.ts'
import { checklist } from '../src/static/checklist.ts'
import { statusChanges } from '../src/static/store.ts'
import { staticRequest as request } from '../src/static/index.ts'
import { put as cache } from '../src/static/idb.ts'
import { extract, getGuide } from '../src/static/wiki.ts'

const origin = 'https://tarkov.wekohyk.com'
const offline = async (path) =>
  new Response(await readFile(new URL('../../internal/assets' + path, import.meta.url)))
globalThis.location = { origin }
globalThis.fetch = offline
const atlas = await loadAtlas()
const put = (path, body, headers) => request(path, { method: 'PUT', body, headers })
const post = (path, body) => request(path, { method: 'POST', body })
function storage() {
  const values = new Map()
  globalThis.localStorage = { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) }
  return values
}

test('static atlas projects real maps, bounds, landmarks and extraction rules', async () => {
  const config = await request('config')
  assert.equal(config.maps.length, 13)
  assert.deepEqual(config.urls, [origin])
  assert.equal(config.protected, false)
  assert.equal(Object.values(config.landmarks).flat().length, 577)
  assert.ok(config.landmarks['customs/2d/surface'].some((p) => p.id === 'customs--big-red'))
  const styles = atlas.byId.get('customs').styles
  assert.equal(styles['3d'].defaultLayerId, '3d-en')
  assert.equal(styles['3d'].supportsMarkers, false)
  assert.equal(styles.satellite.image, 'satellite/customs.webp')
  const floor = styles['2d'].layers[0]
  assert.ok(floor.focusBounds.minU < floor.focusBounds.maxU && floor.coverage > 0)
  assert.deepEqual(visibleLayers([floor], 630, -130, 0), ['underground'])
  assert.deepEqual(visibleLayers([floor], 630, -130, 0, true), ['underground', 'surface'])
  assert.deepEqual(project(atlas.projections.get('customs/2d'), 698, -307), { u: 0, v: 0 })
  assert.equal(project(atlas.projections.get('customs/2d'), 9999, 0), undefined)
  const sat = project(
    {
      zoom: 2,
      coordinateRotation: 90,
      transform: [2, 40, 3, 70],
      crop: { x: 40, y: 20, width: 200, height: 400 },
    },
    5,
    10,
  )
  assert.ok(Math.abs(sat.u - 0.2) < 1e-9 && Math.abs(sat.v - 0.5) < 1e-9)
  assert.match(atlas.rule('customs', 'ZB-1013 撤离点', 'PMC').conditions, /供电/)
  assert.equal(atlas.rule('customs', 'ZB-1011', 'PMC').availability, '固定开放')
  assert.ok((await request('recipes')).recipes.length)
})

test('market and crafts use even rounding, cheapest inputs, net proceeds and nullable prices', () => {
  assert.deepEqual([0.5, 1.5, 2.5, -1.5, -2.5].map(roundToEven), [0, 2, 2, -2, -2])
  for (const [b, p, n, w] of [
    [1000, 2300, 3, 639],
    [4500, 1234, 2, 1003],
    [17500, 61234, 5, 33453],
    [5, 5, 1, 0],
  ])
    assert.equal(fleaFee(b, p, n), w)
  const craft = {
    id: 'c',
    station: 's',
    duration: 7200,
    requiredItems: [
      { item: { id: 'i' }, count: 3 },
      { item: 'tool', count: 1, attributes: [{ name: 'tool', value: 'TRUE' }] },
    ],
    productItem: { item: 'o', count: 2 },
  }
  const items = {
    i: { flea: 310, buy: [{ price: 200, trader: 'T', level: 2 }] },
    o: { base: 1000, flea: 1000, sell: [{ price: 750, trader: 'T' }] },
  }
  const r = calculateCraft(craft, items)
  assert.deepEqual([r.cost, r.fleaFee, r.revenue, r.profit, r.hourly], [600, 200, 1800, 1200, 600])
  items.o.sell[0].price = 950
  assert.equal(calculateCraft(craft, items).revenue, 1900)
  delete items.i
  assert.equal(calculateCraft(craft, items).profit, null)
  assert.equal(calculateCraft(craft, {}).revenue, null)
})

test('stage assignment, prerequisite ordering, tracks and cycle breaking match Go', async () => {
  const pool = [{ type: 'globalVariable', variableId: 'dynamic', value: 5 }]
  const tasks = {
    a: { experience: 3000, otherRequirements: pool },
    b: { experience: 28000, otherRequirements: pool },
    c: { experience: 28000, otherRequirements: pool },
    child: { taskRequirements: [{ task: 'a' }] },
    high: { minPlayerLevel: 46, requiredPrestige: 'p' },
    collector: { normalizedName: 'collector' },
    late: { minPlayerLevel: 42 },
    ref: { trader: 'r', taskRequirements: [{ task: 'unlock' }] },
    unlock: {},
    lk: { normalizedName: 'information-source' },
    next: { taskRequirements: [{ task: 'lk' }] },
    light: { normalizedName: 'to-the-light-test' },
    x: { taskRequirements: [{ task: 'y' }] },
    y: { taskRequirements: [{ task: 'x' }] },
  }
  const d = {
    traders: { r: { normalizedName: 'ref' } },
    tasks: { tasks, prestige: [{ id: 'p', prestigeLevel: 3 }] },
  }
  for (const mode of ['regular', 'pve', 'pvp-season']) {
    const {
      catalog: { tasks: t },
    } = await buildCatalog(mode, d, atlas)
    for (const [id, stage] of Object.entries({
      a: 's2',
      child: 's2',
      high: 's4',
      unlock: 'track-ref',
      next: 'track-lk',
      collector: 's3',
    }))
      assert.equal(t[id].stage, stage)
    assert.equal(t.high.requiredPrestige, 3)
    assert.equal(t.light.stage === 'track-pve-light', mode === 'pve')
    assert.ok(t.child.stageOrder > t.a.stageOrder && t.collector.stageOrder > t.late.stageOrder)
    assert.equal(new Set(Object.values(t).map((v) => v.stageOrder)).size, Object.keys(tasks).length)
  }
})

test('automatic prerequisites skip failed and alternative branches and respect mutexes', () => {
  const edge = (id, conditions = null) => ({ id, conditions })
  const tasks = {
    a: taskFixture('a', {
      prerequisites: [edge('b'), edge('c', ['complete', 'failed']), edge('d'), edge('e')],
    }),
    b: taskFixture('b', { prerequisites: [edge('a')] }),
    c: taskFixture('c'),
    d: taskFixture('d'),
    e: taskFixture('e', { failOnTasks: [edge('a', ['complete'])] }),
  }
  assert.deepEqual(statusChanges(tasks, 'a', 2, true, true, { d: 3 }), { a: 2, b: 2, e: 3 })
  assert.deepEqual(statusChanges(tasks, 'a', 1, true, false, { d: 3 }), { a: 1, b: 2, e: 2 })
  assert.deepEqual(statusChanges(tasks, 'a', 2, false, true, { e: 2 }), { a: 2 })
})

test('checklist hashes sorted alternatives, merges FIR and filters progress per source', async () => {
  const objectives = [
    { items: ['b', 'a'], count: 2, foundInRaid: true },
    { items: ['a', 'b'], count: 3 },
    { items: ['a'], count: 4 },
  ]
  const { catalog, requirements } = await buildCatalog(
    'regular',
    {
      items: { items: { a: { lastLowPrice: 40 } } },
      tasks: { tasks: { t: { objectives, factionName: 'USEC' } } },
      hideout: {
        s: {
          levels: [
            {
              level: 1,
              itemRequirements: [
                { item: 'a', count: 2, attributes: { foundInRaid: true } },
                { item: 'a', count: 1 },
              ],
            },
          ],
        },
      },
    },
    atlas,
  )
  const p = { profile: defaultProfile, tasks: {}, inventory: { a: 2 }, done: {}, levels: {} }
  const [a, choice] = checklist(catalog, requirements, p)
  assert.equal(choice.id, 'choice:t:' + createHash('sha256').update('a\0b').digest('hex').slice(0, 24))
  assert.deepEqual([choice.required, choice.fir, choice.estimate], [3, true, null])
  assert.deepEqual([a.required, a.shortage, a.estimate, a.fir], [7, 5, 200, true])
  p.done['hideout|s|1|a'] = 1
  assert.equal(checklist(catalog, requirements, p)[0].fir, false)
  assert.equal(checklist(catalog, requirements, p, 'hideout')[0].required, 0)
  for (const status of [2, 3])
    assert.deepEqual(checklist(catalog, requirements, { ...p, tasks: { t: status } }, 'task'), [])
  assert.deepEqual(
    checklist(catalog, requirements, { ...p, profile: { faction: 'BEAR' }, levels: { s: 1 } }),
    [],
  )
})

test('v1 store isolates modes, merges latest writes and migrates preferences only once', async () => {
  const values = storage()
  await assert.rejects(put('settings?initial=1', {}))
  await assert.rejects(put('settings?initial=1', { mode: 'pve', panelHidden: false }))
  await put('settings?initial=1', { mode: 'pve', mapId: 'customs' })
  await put('settings?initial=1', { mode: 'regular' })
  for (const [i, mode] of ['regular', 'pve', 'pvp-season'].entries()) {
    await put('inventory/i?mode=' + mode, { value: i })
    await post('memo/items/i?mode=' + mode, { count: i + 1 })
  }
  await put('settings', {
    maps: { customs: { style: '2d', layerId: 'surface', visible: { task: true }, enhanceMap: true } },
  })
  const header = (n) => ({ 'X-Settings-Revision': 'a'.repeat(24) + ':' + n })
  await put(
    'settings',
    {
      panelHidden: false,
      maps: {
        customs: {
          visible: { pin: false },
          showLandmarks: false,
          viewport: { scale: 1, offsetX: 0, offsetY: 0 },
        },
      },
    },
    header(2),
  )
  await put('settings', { panelHidden: true }, header(1))
  await assert.rejects(put('settings', { panelHidden: true }, header(0)))
  assert.equal(values.size, 1)
  const [key, raw] = [...values][0]
  values.set(key, JSON.stringify({ ...JSON.parse(raw), memo: 'other tab' }))
  await put('tasks/t?mode=pve', { value: 2 })
  const state = await request('state')
  assert.equal(state.memo, 'other tab')
  assert.equal(state.inventory.i, 1)
  assert.equal(state.settings.panelHidden, false)
  assert.deepEqual(state.settings.maps.customs, {
    style: '2d',
    layerId: 'surface',
    visible: { task: true, pin: false },
    showLandmarks: false,
    enhanceMap: true,
    viewport: { scale: 1, offsetX: 0, offsetY: 0 },
  })
  const backup = await request('backup/export')
  assert.equal(backup.version, 1)
  assert.deepEqual(
    Object.values(backup.modes).map((p) => p.memoItems.i),
    [1, 2, 3],
  )
  assert.deepEqual(backup.modes.regular.tasks, {})
  delete backup.settings
  delete backup.modes.pve.profile
  await post('backup/import', backup)
  assert.deepEqual(await request('state'), state)
})

test('invalid values and invalid restores never replace the previous data', async () => {
  storage()
  await put('memo', { content: '📝'.repeat(4000) })
  await put('profile', { ...defaultProfile, level: 79, prestige: 10, repOverrides: { a: -50 } })
  const pin = {
    mapId: 'reserve',
    mapStyle: '3d',
    layerId: '3d-zh',
    label: ' A ',
    note: '',
    color: '#123abc',
    u: 0,
    v: 1,
  }
  const saved = await post('pins', pin)
  assert.equal(saved.label, 'A')
  const backup = await request('backup/export')
  await post('backup/import', backup)
  for (const [path, body] of [
    ['tasks/a', { value: 4 }],
    ['inventory/i', { value: 2147483648 }],
    ['done/k', { value: 2 }],
    ['levels/a', { value: 101 }],
    ['levels/bad%20id', { value: 0 }],
    ['memo', { content: 'x\0' }],
    ['memo', { content: 'a'.repeat(4001) }],
    ['profile', { ...defaultProfile, level: 80 }],
    ['profile', { ...defaultProfile, repOverrides: { a: null } }],
    ['settings', { maps: { reserve: { style: '3d', layerId: 'surface' } } }],
    ['settings', { maps: { customs: { viewport: { scale: 1, offsetX: 0 } } } }],
  ])
    await assert.rejects(put(path, body))
  for (const patch of [
    { pins: [saved, saved] },
    { pins: [{ ...saved, v: null }] },
    { modes: {} },
    { memo: null },
    { version: 2 },
    { modes: { ...backup.modes, pve: { ...backup.modes.pve, profile: null } } },
  ])
    await assert.rejects(post('backup/import', { ...backup, ...patch }))
  assert.deepEqual(await request('backup/export'), backup)
  await put('pins/' + saved.id, { label: 'B', note: 'n', color: '#123456' })
  await request('pins/' + saved.id, { method: 'DELETE' })
  assert.deepEqual((await request('state')).pins, [])
  for (let i = 0; i < 100; i++) await post('memo/items/' + i, { count: 1 })
  await assert.rejects(post('memo/items/100', { count: 1 }))
  await assert.rejects(post('memo/items/0', { count: 9999 }))
  await put('memo/items/0', { count: 0 })
  await post('memo/items/100', { count: 9999 })
})

test('storage failure, corruption and quota errors are visible and non-destructive', async () => {
  const values = storage()
  await put('memo', { content: 'safe' })
  localStorage.setItem = () => {
    throw new DOMException('full', 'QuotaExceededError')
  }
  await assert.rejects(put('memo', { content: 'lost' }), /空间不足/)
  assert.equal((await request('state')).memo, 'safe')
  values.set([...values.keys()][0], '{')
  await assert.rejects(request('state'), /损坏/)
  localStorage.getItem = () => {
    throw new Error()
  }
  await assert.rejects(request('state'), /无法读取/)
})

test('public snapshots use anonymous bounded GET, single flight, partial and stale results', async (t) => {
  storage()
  const rows = {
    items: { items: { i: { name: 'n', avg24hPrice: 123 } } },
    items_en: { n: 'Item' },
    items_zh: { n: 'n' },
    tasks: {
      tasks: {
        t: { taskRequirements: [{ task: 'p' }] },
        p: {},
        m: { failConditions: [{ type: 'taskStatus', task: 't' }] },
      },
    },
    maps: {
      maps: { m: { normalizedName: 'customs', extracts: [{ name: 'ZB-1013', position: { x: 0, z: 0 } }] } },
    },
    crafts: [{}],
    traders: { tr: {} },
    hideout: { s: {} },
  }
  let active = 0,
    peak = 0,
    calls = 0,
    refresh = false
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(init.headers, undefined)
    assert.equal(init.credentials, 'omit')
    assert.equal(init.method ?? 'GET', 'GET')
    const name = url.split('/').at(-1)
    assert.equal(
      url,
      'https://json.tarkov.dev/' + (name.startsWith('traders') ? 'regular' : 'pve') + '/' + name,
    )
    calls++
    peak = Math.max(peak, ++active)
    await new Promise((r) => setImmediate(r))
    active--
    if (name === 'maps_en' || (refresh && name === 'items')) return new Response(null, { status: 404 })
    return Response.json({ data: rows[name] ?? {} })
  })
  const [a, b] = await Promise.all([request('catalog?mode=pve'), request('catalog?mode=pve')])
  assert.equal(a, b)
  assert.equal(calls, 16)
  assert.equal(peak, 4)
  assert.deepEqual(a.missing, ['pve/maps_en'])
  assert.match(a.markers['customs/2d/surface'][0].detail, /供电/)
  assert.equal(a.items.i.name, 'Item')
  await put('tasks/t?mode=pve', { value: 2, auto: true, failMutex: true })
  assert.deepEqual((await request('state?mode=pve')).tasks, { t: 2, m: 3, p: 2 })
  assert.equal(calls, 16)
  refresh = true
  const c = await post('refresh?mode=pve')
  assert.deepEqual(c.stale, ['pve/items'])
  assert.equal(c.items.i.flea, 123)
  assert.match(c.issues['pve/items'], /404/)
})

test('Wiki rebuilds safe sections and rejects stubs, hidden content and foreign images', () => {
  const { sections, images } = extract(
    `<h2>备注</h2>待补充<h2>指南<span class="mw-editsection">bad</span></h2>
 <p onclick="bad()">打开房门取回文件<a href="/wiki/Room">房间</a></p><script>bad</script><iframe>bad</iframe><svg>bad</svg>
 <aside>bad</aside><div hidden>bad</div><a href="javascript:bad()">文本</a>
 <h3>路线</h3><img onerror="bad()" data-src="//static.wikia.nocookie.net/map.png/revision/latest/scale-to-width-down/300?cb=1" alt="&quot;test" width="300" height="200">
 <img src="https://bad.example/a"><img src="https://images.fandom.com/bad.svg"><img src="https://user@images.fandom.com/bad.png">
 <table><tr><th>任务相关物品</th></tr><tr><td>钥匙</td></tr></table><h2>奖励</h2>bad`,
    'zh',
  )
  assert.equal(sections.length, 1)
  assert.deepEqual(images, ['https://static.wikia.nocookie.net/map.png/revision/latest?cb=1'])
  assert.doesNotMatch(sections[0].html, /bad|script|onerror|onclick|iframe|svg|scale-to/)
  assert.match(sections[0].html, /class="wiki-image" role="button" tabindex="0"/)
  assert.match(
    sections[0].html,
    /data-wiki-collapse.*aria-expanded="false">任务相关物品.*class="wiki-collapse-body" hidden>.*钥匙/,
  )
  assert.doesNotMatch(sections[0].html, /<(?:button|details|summary)\b|\stitle=/)
  assert.match(sections[0].html, /referrerpolicy="no-referrer"/)
  assert.match(sections[0].html, /<h5>路线<\/h5>/)
  assert.match(sections[0].html, /fandom.com\/zh\/wiki\/Room/)
  assert.deepEqual(
    extract('<h2>Guide</h2><table><tr><td>Related Quest Items</td></tr></table>', 'en').sections,
    [],
  )
})

test('Wiki checks language links before English, then uses cached and stale guides', async (t) => {
  const pages = []
  const mock = t.mock.method(globalThis, 'fetch', async (raw, init) => {
    const u = new URL(raw),
      title = u.searchParams.get('page')
    pages.push(title)
    assert.equal(u.searchParams.get('origin'), '*')
    assert.equal(init.headers, undefined)
    assert.equal(init.credentials, 'omit')
    if (title === '中文') return Response.json({ error: { code: 'missingtitle' } })
    return Response.json({
      parse: { title, text: '<h2>Guide</h2>打开房门带回文件', langlinks: [{ lang: 'zh', title: '别名' }] },
    })
  })
  const lookup = async () => ({ name: '中文', english: 'English', wiki: '' })
  const guide = await getGuide('regular', 't', false, lookup)
  assert.deepEqual(pages, ['中文', 'English', '别名'])
  assert.equal(guide.language, 'zh')
  assert.equal(guide.expiresAt - guide.updatedAt, 86400)
  assert.equal((await getGuide('regular', 't', false, lookup)).cached, true)
  mock.mock.mockImplementation(async () => new Response(null, { status: 503 }))
  assert.equal((await getGuide('regular', 't', true, lookup)).stale, true)
})

test('transient failures retry, expiration falls back to the previous snapshot', async (t) => {
  const now = Date.now()
  let offline = false,
    attempts = 0,
    calls = 0
  t.mock.method(globalThis, 'fetch', async (url) => {
    calls++
    const name = url.split('/').at(-1)
    if (offline) return new Response(null, { status: 404 })
    if (name === 'items' && ++attempts === 1) return new Response(null, { status: 503 })
    const rows = {
      items: { items: { x: { lastLowPrice: 33 } } },
      tasks: { tasks: { t: {} } },
      maps: { maps: { m: {} } },
      hideout: { s: {} },
      crafts: [{}],
      traders: { tr: {} },
    }
    return Response.json({ data: rows[name] ?? {} })
  })
  const c = await request('catalog?mode=pvp-season')
  assert.equal(attempts, 2)
  assert.deepEqual(c.stale, [])
  const before = calls
  await request('catalog?mode=pvp-season')
  assert.equal(calls, before)
  offline = true
  t.mock.method(Date, 'now', () => now + 13 * 3600000)
  const stale = await request('catalog?mode=pvp-season')
  assert.equal(stale.stale.length, 16)
  assert.equal(stale.items.x.flea, 33)
  assert.equal(stale.updatedAt, c.updatedAt)
})

test('Wiki falls back to English when Chinese is only a stub', async (t) => {
  t.mock.method(globalThis, 'fetch', async (raw) => {
    const zh = new URL(raw).pathname === '/zh/api.php'
    return Response.json({
      parse: {
        title: zh ? '中文' : 'Quest',
        text: zh ? '<h2>攻略</h2>待补充' : '<h2>Guide</h2>Find the key on the second floor.',
      },
    })
  })
  const guide = await getGuide('pve', 'q', false, async () => ({ name: '中文', english: 'Quest', wiki: '' }))
  assert.equal(guide.fallbackUsed, true)
  assert.equal(guide.language, 'en')
})

test('legacy offline Wiki controls are upgraded before rendering', async () => {
  const html =
    '<details><summary>任务相关物品</summary><button type="button" class="wiki-image" aria-label="放大"><img alt="地图"></button></details>'
  await cache('guide:v1:regular/legacy', {
    guide: { expiresAt: Date.now() / 1000 + 60, sections: [{ html }] },
  })
  const guide = await getGuide('regular', 'legacy', false, () => assert.fail('unexpected lookup'))
  const body = guide.sections[0].html
  assert.match(
    body,
    /data-wiki-collapse.*aria-expanded="false">任务相关物品.*wiki-collapse-body" hidden>.*wiki-image" role="button" tabindex="0" aria-label="放大"/,
  )
  assert.doesNotMatch(body, /<\/?(?:button|details|summary)\b/)
})

test('prestige wire preserves localized gates, nullable counts and rewards in level order', async () => {
  const { catalog } = await buildCatalog(
    'pve',
    {
      items: { items: { rub: { name: '卢布' } } },
      hideout: { s: { name: '情报中心' } },
      tasks_zh: { goal: '目标', first: '转一' },
      tasks_en: { goal: 'Goal' },
      tasks: {
        prestige: [
          {
            id: 'p4',
            name: '',
            prestigeLevel: 4,
            conditions: [
              { id: 'l', type: 'playerLevel', description: 'goal', count: 40 },
              { id: 'q', type: 'taskStatus', task: { id: 'task' }, count: null, status: ['complete'] },
              { id: 'k', type: 'skill', skill: 'Strength', level: 15 },
              { id: 's', type: 'hideoutStation', station: 's', stationLevel: 1 },
              { id: 'r', type: 'haveItem', items: ['rub'], count: 15000000, foundInRaid: true },
            ],
            rewards: {
              items: [{ item: 'rub', count: 10 }],
              skillLevelReward: [{ skill: 'Strength', level: 1 }],
              achievement: ['win'],
            },
          },
          { id: 'p1', name: 'first', prestigeLevel: 1 },
        ],
      },
    },
    atlas,
  )
  assert.deepEqual(
    catalog.prestiges.map((p) => p.name),
    ['转一', '转生 4'],
  )
  const { conditions: x, rewards } = catalog.prestiges[1]
  assert.deepEqual([x[0].description, x[0].english, x[0].playerLevel], ['目标', 'Goal', 40])
  assert.deepEqual(
    [x[1].taskId, x[1].taskStatus, x[2].skill, x[2].skillLevel],
    ['task', ['complete'], 'Strength', 15],
  )
  assert.deepEqual(
    [x[3].stationName, x[3].stationLevel, x[4].itemName, x[4].count, x[4].fir],
    ['情报中心', 1, '卢布', 15000000, true],
  )
  assert.deepEqual(rewards, ['卢布 × 10', 'Strength +1 级', '成就 · win'])
})
