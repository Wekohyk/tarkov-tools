import assert from 'node:assert/strict'
import { test } from 'node:test'
import vue from '@vitejs/plugin-vue'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { amount, comparePrice, duration, matchesItem, money } from '../src/format.ts'
import {
  cameraFrom,
  clusterMarkers,
  focusBounds,
  focusPoint,
  home,
  layoutLandmarks,
  layoutMarkerLabels,
  markerBoxes,
  pointAt,
  safeViewport,
  zoomAt,
} from '../src/maps/geometry.ts'
import { mapImages, selection, viewOptions } from '../src/maps/atlas.ts'
import { markerSummary } from '../src/maps/categories.ts'
import { mapMarkers, searchMap } from '../src/maps/search.ts'
import { condition, followUps, mapLink, names } from '../src/tasks/tasks.ts'
import { mockWindow, testVite } from './fixtures.mjs'

test('floor buttons keep the surface first and mark only the current floor as pressed', async (t) => {
  const vite = await testVite(t, false, [vue()])
  const { default: FloorButtons } = await vite.ssrLoadModule('/src/maps/FloorButtons.vue')
  async function render(surfaceName, layers, floor, toolbar = false) {
    const html = await renderToString(h(FloorButtons, { base: { surfaceName, layers }, floor, toolbar }))
    assert.match(html, /role="group"/)
    assert.match(html, /aria-label="选择楼层"/)
    assert.doesNotMatch(html, /<select\b/)
    return Array.from(
      html.matchAll(/<button\b[^>]*aria-pressed="(true|false)"[^>]*>(.*?)<\/button>/g),
      ([, pressed, name]) => [name.trim(), pressed === 'true'],
    )
  }
  assert.deepEqual(await render('', [], 'surface'), [['地面', true]])
  const layers = [{ id: 'bunkers', name: '地下掩体' }]
  assert.deepEqual(await render('地面', layers, 'bunkers'), [
    ['地面', false],
    ['地下掩体', true],
  ])
  const decks = Array.from({ length: 15 }, (_, i) => ({ id: 'deck-' + i, name: '甲板' + i }))
  decks[14].name = '发动机舱（上层）'
  const expected = [['医务室', false], ...decks.map(({ name }, i) => [name, i === 14])]
  assert.deepEqual(await render('医务室', decks, 'deck-14'), expected)
  assert.deepEqual(await render('医务室', decks, 'deck-14', true), expected)
})

test('map zoom preserves the cursor anchor and supports a moving pinch midpoint', () => {
  const camera = { zoom: 2, x: 40, y: -20 }
  const anchor = { x: 130, y: 65 }
  const next = zoomAt(camera, 1.5, anchor.x, anchor.y, 4, -7)
  assert.equal((anchor.x + 4 - next.x) / next.zoom, (anchor.x - camera.x) / camera.zoom)
  assert.equal((anchor.y - 7 - next.y) / next.zoom, (anchor.y - camera.y) / camera.zoom)
  assert.deepEqual(zoomAt(home, 100, 1, 2), { x: -11, y: -22, zoom: 12 })
  assert.equal(zoomAt(home, 0.01, 0, 0).zoom, 0.65)
})

test('pins use normalized map coordinates and reject clicks outside the image', () => {
  const image = { left: -10, top: 20, width: 200, height: 100 }
  assert.deepEqual(pointAt(90, 45, image), { u: 0.5, v: 0.25 })
  assert.deepEqual(pointAt(190, 120, image), { u: 1, v: 1 })
  assert.equal(pointAt(191, 120, image), undefined)
  assert.equal(pointAt(70, 19, image), undefined)
  assert.equal(pointAt(0, 0, { ...image, width: 0 }), undefined)
})

test('clusters separate at higher zoom without dropping or reordering stacked pins', () => {
  const markers = [
    { u: 0, v: 0 },
    { u: 0.12, v: 0.2 },
    { u: 0.26, v: 0 },
  ]
  const groups = clusterMarkers(markers, 100, 100)
  assert.deepEqual(
    groups.map((g) => g.items),
    [markers.slice(0, 2), markers.slice(2)],
  )
  assert.equal(clusterMarkers(markers, 200, 200).length, 3)
})

test('search accepts Chinese, English, both short names and item IDs', () => {
  const item = {
    id: 'a001',
    name: '皮肤透照仪',
    english: 'Skin Transilluminator',
    short: '仪器',
    shortEN: 'LEDX',
  }
  for (const q of ['', '  ', '皮肤', ' SKIN ', '仪器', 'ledX', 'A001']) assert.ok(matchesItem(item, q), q)
  assert.equal(matchesItem(item, '任务'), false)
  assert.equal(matchesItem(undefined, ''), false)
})

test('unknown prices stay at the end in both directions and zero remains a real value', () => {
  const values = [null, 10, -1, 0, 10]
  assert.deepEqual(
    values.toSorted((a, b) => comparePrice(a, b, true)),
    [10, 10, 0, -1, null],
  )
  assert.deepEqual(
    values.toSorted((a, b) => comparePrice(a, b, false)),
    [-1, 0, 10, 10, null],
  )
  assert.equal(money(null), '—')
  assert.equal(amount(0), '0 ₽')
  assert.equal(amount(1010), '+1,010 ₽')
  assert.equal(duration(3723), '1 时 2 分 3 秒')
})

test('task links target real map floors, preferring the surface when both have zones', () => {
  const map = { id: 'woods', styles: { '2d': { layers: [{ id: 'lower' }] } } }
  const markers = { 'woods/2d/lower': [{ taskId: 'id' }] }
  assert.equal(mapLink(map, markers, 'id'), '#maps?map=woods&floor=lower&task=id')
  markers['woods/2d/surface'] = [{ taskId: 'id' }]
  assert.equal(mapLink(map, markers, 'id'), '#maps?map=woods&floor=surface&task=id')
  assert.equal(mapLink(map, markers, 'unknown'), '#maps?map=woods')
  assert.equal(mapLink(undefined, markers, 'id'), '')
})

test('task filters deduplicate by ID and preserve prerequisite conditions and successor order', () => {
  const a = { id: 'a', name: '甲', prerequisites: [] }
  const b = { id: 'b', name: '乙', prerequisites: [{ id: 'a' }] }
  const c = { id: 'c', name: '丙', prerequisites: [{ id: 'b' }, { id: 'a' }] }
  assert.equal(names([a, b, { ...a }]).length, 2)
  assert.deepEqual(followUps([a, b, c], 'a'), [b, c])
  assert.equal(condition({ conditions: null }), '完成')
  assert.equal(condition({ conditions: ['active', 'failed', 'new'] }), '进行中 / 失败 / new')
})

const reference = {
  image: '3d/zh.webp',
  surfaceName: '中文主图',
  kind: '3d',
  defaultLayerId: '3d-zh',
  supportsMarkers: false,
  supportsLandmarks: false,
  supportsPins: true,
  layers: [
    { id: '3d-en', name: '英文主图', image: '3d/en.webp' },
    { id: '3d-zh', name: '中文主图', image: '3d/zh.webp' },
    { id: 'dorms', name: '宿舍楼详图', image: '3d/dorms.webp' },
  ],
}
const bounds = { minU: 0.395, minV: 0.4179, maxU: 0.422, maxV: 0.5605 }
const plan = {
  image: '2d/main.webp',
  surfaceName: '地面',
  layers: [
    { id: 'upper', name: '四层', image: 'old.webp', overlay: 'floor.webp', focusBounds: bounds },
    { id: 'lower', name: '地下层', image: 'lower.webp' },
  ],
}
const atlas = { id: 'customs', styles: { '2d': plan, '3d': reference } }

test('independent reference views use one full image and never synthesize a ground floor', async (t) => {
  const vite = await testVite(t, false, [vue()])
  const { default: FloorButtons } = await vite.ssrLoadModule('/src/maps/FloorButtons.vue')
  for (const kind of ['3d', 'isometric', 'annotated']) {
    const base = { ...reference, kind }
    assert.deepEqual(viewOptions(base), base.layers)
    const html = await renderToString(h(FloorButtons, { base, floor: 'dorms' }))
    assert.equal((html.match(/中文主图/g) ?? []).length, 1)
    assert.match(html, /aria-label="选择视图"/)
    assert.match(html, /aria-pressed="true"[^>]*>\s*宿舍楼详图/)
    assert.doesNotMatch(html, /地面|聚焦楼层/)
    assert.equal(mapImages(base, '3d', 'dorms').image, '3d/dorms.webp')
    assert.equal(mapImages(base, '3d', 'dorms').overlay, undefined)
  }
  const noDefault = { ...reference, defaultLayerId: undefined }
  assert.equal(selection({ styles: { '3d': noDefault } }, '3d', 'surface').layerId, '3d-en')
  assert.equal(selection(atlas, '3d', 'obsolete').layerId, '3d-zh')
  assert.equal(selection(atlas, 'unavailable').style, '2d')
})

test('floor overlays prefer overlay over legacy image and only expose focus with bounds', async (t) => {
  const vite = await testVite(t, false, [vue()])
  const { default: FloorButtons } = await vite.ssrLoadModule('/src/maps/FloorButtons.vue')
  for (const toolbar of [false, true]) {
    for (const floor of ['surface', 'upper', 'lower']) {
      const html = await renderToString(h(FloorButtons, { base: plan, floor, toolbar }))
      assert.equal(html.includes('聚焦楼层'), floor === 'upper')
    }
  }
  assert.deepEqual(mapImages(plan, '2d', 'upper'), {
    image: '2d/main.webp',
    overlay: 'floor.webp',
    name: '四层',
    bounds,
  })
  assert.equal(mapImages(plan, 'satellite', 'lower').overlay, 'lower.webp')
  assert.equal(mapImages(plan, '2d', 'surface').overlay, undefined)
})

test('style controls honor server names and explain missing modes on desktop and mobile', async (t) => {
  const vite = await testVite(t, false, [vue()])
  const { default: Buttons } = await vite.ssrLoadModule('/src/maps/MapStyleButtons.vue')
  const map = { styles: { '2d': plan, '3d': { ...reference, styleName: '3D / 标注图' } } }
  for (const compact of [false, true]) {
    const html = await renderToString(h(Buttons, { map, compact, styleId: '3d' }))
    assert.equal((html.match(/<button\b/g) ?? []).length, 3)
    assert.match(html, /disabled[^>]*此地图暂无卫星图/)
    assert.match(html, /aria-label="3D \/ 标注图" aria-pressed="true"/)
    assert.ok(html.includes(compact ? '二维' : '二维图'))
  }
})

test('focus fits a real tiny floor into the available viewport and centers both axes', () => {
  for (const [w, h, boxW, boxH] of [
    [1000, 500, 1000, 720],
    [310, 155, 310, 550],
    [250, 500, 900, 500],
  ]) {
    const view = focusBounds(bounds, w, h, boxW, boxH)
    const cam = cameraFrom(view, w, w / h)
    assert.ok(view.scale > 1 && view.scale <= 12)
    assert.ok(Math.abs(cam.x + ((bounds.minU + bounds.maxU) / 2 - 0.5) * w * cam.zoom) < 1e-8)
    assert.ok(Math.abs(cam.y + ((bounds.minV + bounds.maxV) / 2 - 0.5) * h * cam.zoom) < 1e-8)
    assert.ok((bounds.maxV - bounds.minV) * h * cam.zoom <= boxH)
    assert.ok((bounds.maxU - bounds.minU) * w * cam.zoom <= boxW)
  }
  assert.equal(focusBounds({ minU: 0, minV: 0, maxU: 0.01, maxV: 0.01 }, 800, 400).scale, 12)
  assert.deepEqual(focusBounds({ ...bounds, maxV: bounds.minV }, 800, 400), safeViewport())
  assert.deepEqual(focusBounds(bounds, 0, 0), safeViewport())
  assert.deepEqual(focusPoint({ u: 0.25, v: 0.875 }, 1), { scale: 2.25, offsetX: 0.25, offsetY: -0.375 })
  assert.equal(focusPoint({ u: 0.5, v: 0.5 }, 5).scale, 5)
})

const bigRed = {
  id: 'red',
  name: '大红厂',
  enName: 'Big Red',
  aliases: ['大红楼', '红厂'],
  tier: 1,
  u: 0.2,
  v: 0.3,
}
const fortress = { id: 'fort', name: '堡垒', enName: 'Fortress', tier: 2, u: 0.5, v: 0.4 }
const room = { id: 'room', name: '警卫室', enName: 'Guard Room', tier: 3, u: 0.9, v: 0.5 }

function disjoint(boxes) {
  for (const [index, a] of boxes.entries()) {
    for (const b of boxes.slice(index + 1)) {
      assert.ok(
        Math.abs(a.x - b.x) * 2 >= a.width + b.width || Math.abs(a.y - b.y) * 2 >= a.height + b.height,
      )
    }
  }
}

test('landmarks reveal exact tiers at 135% and 220%, keeping screen pixels clear and order stable', () => {
  const points = [room, fortress, bigRed]
  const ids = (zoom) => layoutLandmarks(points, 900, 600, zoom).map((l) => l.id)
  assert.deepEqual(ids(1.349), ['red'])
  assert.deepEqual(ids(1.35), ['red', 'fort'])
  assert.deepEqual(ids(2.199), ['red', 'fort'])
  assert.deepEqual(ids(2.2), ['red', 'fort', 'room'])
  assert.deepEqual(points, [room, fortress, bigRed])
  assert.deepEqual(layoutLandmarks(points, 0, 0, 2.2), [])
  const dense = [{ ...room, u: 0.201, v: 0.3 }, bigRed, { ...fortress, u: 0.3, v: 0.3 }]
  const tight = layoutLandmarks(dense, 320, 200, 3)
  assert.deepEqual(
    tight.map((l) => l.id),
    ['red'],
  )
  assert.equal(layoutLandmarks(dense, 320, 200, 3, [], 'room')[0].id, 'room')
  const wide = layoutLandmarks(dense, 1600, 1000, 3)
  assert.deepEqual(
    wide.map((l) => l.id),
    ['red', 'fort'],
  )
  disjoint(wide)
})

test('single marker tags respect zoom, category, task highlighting and all occupied boxes', () => {
  const points = ['extract', 'pin', 'transit', 'task', 'task', 'lock', 'switch'].map((type, i) => ({
    type,
    u: (i + 1) / 8,
    v: 0.5,
    label: type + i,
    taskId: type === 'task' ? 'a' + i : undefined,
  }))
  const groups = clusterMarkers(points, 1200, 600)
  const icons = markerBoxes(groups)
  const landmarks = layoutLandmarks([{ ...bigRed, u: 0.125, v: 0.55 }], 1200, 600, 2, icons)
  assert.equal(layoutMarkerLabels(groups, 1.599, 'a3', landmarks).size, 0)
  const labels = layoutMarkerLabels(groups, 1.6, 'a3', landmarks)
  assert.deepEqual([...labels.keys()], points.slice(0, 4))
  disjoint([...labels.values(), ...landmarks, ...icons])
  const mixed = [points[0], { ...points[1], u: points[0].u }, points[0]]
  assert.equal(layoutMarkerLabels(clusterMarkers(mixed, 400, 400), 3, '', []).size, 0)
  const summary = markerSummary(mixed)
  assert.match(summary.title, /3 个点位 · 撤离点、自定义标记/)
  assert.match(summary.mix, /^conic-gradient/)
  assert.equal(markerSummary([points[0], points[0]]).mix, undefined)
})

test('map search handles aliases, English, cross-floor hits and projection-specific pins', () => {
  const landmarks = {
    'customs/2d/surface': [bigRed, fortress],
    'customs/2d/upper': [bigRed, room],
    'other/2d/surface': [{ ...bigRed, id: 'foreign' }],
  }
  const pin = {
    id: 'a',
    label: '私人笔记',
    note: '箱子',
    mapId: 'customs',
    layerId: 'dorms',
    mapStyle: '3d',
    u: 0.4,
    v: 0.6,
  }
  const marker = { type: 'lock', label: '门锁', detail: '房门', english: 'Dorm door', u: 0.2, v: 0.8 }
  const raw = { 'customs/2d/lower': [marker], 'customs/3d/dorms': [marker] }
  const groups = mapMarkers(atlas, '2d', [pin], raw)
  const search = (q, floor = 'surface') => searchMap(q, atlas, '2d', floor, groups, landmarks)
  for (const q of ['大红厂', ' BIg ReD ', '红厂', '大红楼']) {
    assert.equal(search(q).length, 1)
    assert.equal(search(q)[0].layerId, 'surface')
    assert.equal(search(q, 'upper')[0].layerId, 'upper')
  }
  assert.equal(search('guard')[0].layerId, 'upper')
  assert.equal(search('堡垒')[0].point, fortress)
  assert.equal(search('door')[0].layerId, 'lower')
  assert.deepEqual(search('私人笔记'), [])
  assert.deepEqual(search('  '), [])
  const pins = mapMarkers(atlas, '3d', [pin], raw)
  assert.equal(pins.dorms.length, 1)
  assert.equal(pins.dorms[0].pin, pin)
  assert.deepEqual(pins['3d-zh'], [])
  assert.equal(searchMap('箱子', atlas, '3d', '3d-zh', pins)[0].style, '3d')
  const [destination] = searchMap('guard', atlas, '3d', '3d-zh', pins, landmarks)
  assert.equal(destination.style, '2d')
  assert.equal(destination.layerId, 'upper')
})

test('reference panel credits the selected translation, keeps pins and hides unprojectable controls', async (t) => {
  const vite = await testVite(t, false, [vue()])
  const { default: MapLayers } = await vite.ssrLoadModule('/src/maps/MapLayers.vue')
  const { provideSession } = await vite.ssrLoadModule('/src/session.ts')
  mockWindow(t)
  globalThis.document = new EventTarget()
  t.after(() => delete globalThis.document)
  t.mock.method(globalThis, 'fetch', async () => Response.json({ missing: [], stale: [] }))
  const base = {
    ...reference,
    subtitle: '海关立体图',
    attribution: {
      author: 'RE3MR',
      translator: 'KevinDev',
      sourceUrl: 'https://reemr.se/customs/',
      license: 'CC BY-NC-SA 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
    },
    layers: reference.layers.map((layer) =>
      layer.id === '3d-zh' ? { ...layer, language: 'zh', note: '汉化版基于 1.0C' } : layer,
    ),
  }
  const render = (styleId, current, floor) =>
    renderToString(
      h({
        setup() {
          provideSession({ mode: 'regular', config: { maps: [atlas] }, initial: { memo: '', settings: {} } })
          return () =>
            h(MapLayers, {
              styleId,
              map: atlas,
              base: current,
              floor,
              items: [],
              adding: false,
              mobile: false,
              visible: { pin: true },
              showLandmarks: true,
              enhanceMap: false,
            })
        },
      }),
    )
  const html = await render('3d', base, '3d-zh')
  assert.equal((html.match(/layer-row/g) ?? []).length, 1)
  assert.doesNotMatch(html, /全部显示|全部隐藏|中文地标|清晰增强|转移点|钥匙与门锁|任务区域/)
  for (const text of [
    '海关立体图',
    '汉化版基于 1.0C',
    'RE3MR',
    'KevinDev',
    'CC BY-NC-SA 4.0',
    '切回二维图',
    '自定义标记',
    '添加标记',
  ])
    assert.ok(html.includes(text), text)
  const normal = await render('2d', plan, 'surface')
  assert.equal((normal.match(/layer-row/g) ?? []).length, 6)
  assert.match(normal, /中文地标/)
  assert.match(normal, /清晰增强/)
  assert.doesNotMatch(normal, /切回二维图|汉化版基于/)
})

test('map tags render without pointer targets or focus outlines and show mixed categories', async (t) => {
  const vite = await testVite(t, false, [vue()])
  const { default: Annotations } = await vite.ssrLoadModule('/src/maps/MapAnnotations.vue')
  const markers = [
    { type: 'extract', label: '东门', u: 0.4, v: 0.4 },
    { type: 'lock', label: '门锁', u: 0.4, v: 0.4 },
    { type: 'transit', label: '通往储备站', u: 0.8, v: 0.8 },
  ]
  const html = await renderToString(
    h(Annotations, {
      width: 800,
      height: 500,
      zoom: 2,
      landmarks: [bigRed],
      markers,
      selectedTask: '',
    }),
  )
  assert.match(html, /landmark pointer-events-none/)
  assert.match(html, /marker-label pointer-events-none/)
  assert.match(html, /conic-gradient/)
  assert.match(html, /撤离点、钥匙与门锁/)
  assert.match(html, /大红厂/)
  assert.doesNotMatch(html, /outline-solid/)
})
