import { readdirSync, readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import vue from '@vitejs/plugin-vue'
import { createRenderer, h, nextTick, ssrContextKey } from 'vue'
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
import { mockWindow, taskFixture, testVite } from './fixtures.mjs'
import { prestigeFixture, collector, fourth } from './prestige-fixture.mjs'
import { planPrestige } from '../src/tasks/prestige.ts'
import { evaluateTasks } from '../src/tasks/engine.ts'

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
      ([, pressed, name]) => [name.replace(/<!--.*?-->/g, '').trim(), pressed === 'true'],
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
    assert.match(html.replace(/<!--.*?-->/g, ''), /aria-pressed="true"[^>]*>\s*宿舍楼详图/)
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

const nativeWidgets =
  /<(?:select|option|dialog|details|summary)\b|\btype\s*=\s*["'](?:checkbox|number)["']|window\s*\.\s*(?:confirm|alert|prompt)\s*\(|\.showModal\s*\(/i
test('business views use only custom controls and never expose browser tooltips', () => {
  const root = new URL('../src/', import.meta.url)
  const css = readFileSync(new URL('base.css', root), 'utf8')
  assert.match(
    css,
    /:focus,\s*:focus-visible,\s*:focus-within\s*\{\s*outline: none !important;\s*box-shadow: none !important;/,
  )
  for (const path of readdirSync(root, { recursive: true })) {
    if (!/\.(vue|ts|html|js)$/.test(path)) continue
    const source = readFileSync(new URL(path, root), 'utf8')
    assert.doesNotMatch(source, nativeWidgets, path)
    for (const [tag, name] of source.matchAll(/<([a-z][\w-]*)(?=\s|>)(?:[^>"']|"[^"]*"|'[^']*')*>/g)) {
      assert.doesNotMatch(tag, /\s(?:v-bind:|:)?title\s*=/i, path)
      if (name === 'form') assert.match(tag, /\snovalidate\b/, path)
    }
    if (path !== 'ui/UiButton.vue') assert.doesNotMatch(source, /<button\b/i, path)
    if (path !== 'ui/TextArea.vue') assert.doesNotMatch(source, /<textarea\b/, path)
    if (!['ui/TextInput.vue', 'ui/NumberInput.vue', 'ui/FilePicker.vue'].includes(path))
      assert.doesNotMatch(source, /<input\b/i, path)
    if (path !== 'ui/FilePicker.vue') assert.doesNotMatch(source, /\btype=["']file["']/i, path)
    else assert.match(source, /<input\b[^>]*\bhidden\b/)
  }
})

test('custom controls render accessible SSR markup without native widgets', async (t) => {
  const vite = await testVite(t, false, [vue()])
  const { confirmDialog, alertDialog, answer } = await vite.ssrLoadModule('/src/ui/confirm.ts')
  const pending = confirmDialog({ title: '删除', message: '确认删除？', danger: true })
  const alert = alertDialog({ title: '完成', message: '已保存' })
  const cases = [
    [
      'SelectBox',
      { modelValue: 'a', options: [{ value: 'a', label: '选项甲' }], label: '筛选' },
      /role="combobox".*aria-expanded="false".*选项甲/,
    ],
    ['Checkbox', { controlled: true, checked: true, label: '清单' }, /role="checkbox".*aria-checked="true"/],
    ['Modal', { title: '配图' }, /role="dialog".*配图/],
    ['Drawer', { title: '工具' }, /role="dialog".*工具/],
    ['Collapse', { title: '更多' }, /aria-expanded="false".*更多/],
    ['Tooltip', { text: '提示' }, /触发/],
    ['TextInput', { type: 'password', error: '无效' }, /显示密码.*无效/],
    [
      'NumberInput',
      { modelValue: 0.25, step: 0.01, controls: true },
      /role="spinbutton".*inputmode="decimal".*0\.25/,
    ],
    ['TextArea', { modelValue: '内容', maxlength: 20, showCount: true }, /内容.*2.*\/ 20/],
    ['ConfirmDialog', {}, /确认删除？.*取消.*确定/],
    [
      'UiButton',
      { tooltip: '操作提示', disabled: true, variant: 'primary' },
      /btn-primary.*disabled.*操作提示/,
    ],
  ]
  for (const [name, props, expected] of cases) {
    const { default: component } = await vite.ssrLoadModule('/src/ui/' + name + '.vue')
    const html = await renderToString(h(component, props, { default: () => '触发' }))
    assert.doesNotMatch(html, nativeWidgets, name)
    assert.doesNotMatch(html, /\stitle\s*=/i, name)
    assert.match(html, expected, name + ' ' + html)
  }
  answer(false)
  assert.equal(await pending, false)
  const { default: Dialog } = await vite.ssrLoadModule('/src/ui/ConfirmDialog.vue')
  const html = await renderToString(h(Dialog))
  assert.match(html, /已保存/)
  assert.doesNotMatch(html, /取消/)
  answer(true)
  await alert
})

test('account forms, history and settings render custom controls for guests and users', async (t) => {
  const vite = await testVite(t, false, [vue()])
  const { provideSession } = await vite.ssrLoadModule('/src/session.ts')
  mockWindow(t)
  globalThis.document = new EventTarget()
  t.after(() => delete globalThis.document)
  t.mock.method(globalThis, 'fetch', async () => Response.json({ missing: [], stale: [] }))
  async function render(name, loggedIn = false, mode = 'login', enabled = true) {
    const { default: view } = await vite.ssrLoadModule('/src/' + name + '.vue')
    const user = loggedIn ? { id: 'u1', username: 'forest', displayName: '林地' } : null
    const auth = { accountEnabled: enabled, user, authenticated: loggedIn, hasLegacyData: true }
    const lastActivity = {
      at: Date.now(),
      mode: 'pve',
      device: 'iPhone · Safari',
      hash: '#tasks?task=a',
      taskName: '旧任务',
    }
    const settings = {
      lastActivity,
      recentRecords: [{ ...lastActivity, kind: 'task', id: 'a', label: '旧任务' }],
    }
    const html = await renderToString(
      h({
        setup() {
          const session = provideSession({
            mode: 'regular',
            config: { maps: [], urls: [], auth },
            initial: { memo: '', settings },
          })
          session.authModalMode.value = mode
          return () => h(view)
        },
      }),
    )
    assert.doesNotMatch(html, nativeWidgets, name)
    assert.doesNotMatch(html, /\stitle\s*=/i, name)
    return html
  }
  assert.match(await render('AuthModal'), /novalidate.*current-password.*登录并同步记录/)
  assert.match(
    await render('AuthModal', false, 'register'),
    /确认密码.*aria-checked="true".*同时导入.*创建账号并登录/,
  )
  assert.match(
    await render('AccountDrawer', true),
    /林地.*立即同步.*PVE.*旧任务.*iPhone · Safari.*继续上次查看.*最近记录.*账号与设备管理/,
  )
  assert.match(await render('AccountDrawer', false, 'login', false), /记录仅保存在当前浏览器/)
  assert.match(await render('SettingsPage'), /账号与多设备同步.*当前为游客模式.*登录账号.*注册新账号/)
  assert.match(
    await render('SettingsPage', true),
    /林地.*@forest.*立即同步.*退出账号.*导入原有未登录数据.*已登录设备.*修改密码.*novalidate.*更新密码/,
  )
})

test('device labels distinguish mobile browsers and time uses local calendar dates', async (t) => {
  const { detectDeviceName, relativeTime } = await import('../src/device.ts')
  const now = new Date(2026, 10, 25, 13, 5).getTime()
  t.mock.method(Date, 'now', () => now)
  assert.deepEqual(
    [0, 3, 120, 4320, 14400].map((m) => relativeTime(now - m * 60000)),
    ['刚刚', '3 分钟前', '2 小时前', '3 天前', '2026/11/15 13:05'],
  )
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  t.after(() => Object.defineProperty(globalThis, 'navigator', original))
  for (const [userAgent, label] of [
    ['iPhone Mac OS X Safari/1', 'iPhone · Safari'],
    ['Windows Chrome/1 Safari/2 Edg/3', 'Windows · Edge'],
    ['Android Linux Firefox/1', 'Android · Firefox'],
    ['Macintosh Chrome/1 Safari/2', 'macOS · Chrome'],
  ]) {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent } })
    assert.equal(detectDeviceName(), label)
  }
  delete globalThis.navigator
  assert.equal(detectDeviceName(), '当前设备')
})

test('workspace restores a saved hash only when no explicit route was provided', async (t) => {
  const vite = await testVite(t, false, [vue()])
  const { default: Workspace } = await vite.ssrLoadModule('/src/Workspace.vue')
  mockWindow(t)
  t.mock.method(window, 'setTimeout', () => 1)
  t.mock.method(globalThis, 'fetch', async () => Response.json({ missing: [], stale: [] }))
  globalThis.document = new EventTarget()
  globalThis.location = { hash: '' }
  const targets = []
  globalThis.history = { replaceState: (_, __, hash) => targets.push(location.hash = hash) }
  t.after(() => {
    delete globalThis.document
    delete globalThis.location
    delete globalThis.history
  })
  const render = (lastHash) => renderToString(h(Workspace, {
    mode: 'regular',
    config: { maps: [], urls: [] },
    initial: { memo: '', memoItems: {}, settings: { lastHash } },
  }))
  assert.match(await render('#settings'), /账号与多设备同步/)
  assert.deepEqual(targets, ['#settings'])
  assert.match(await render('#memo'), /账号与多设备同步/)
  assert.deepEqual(targets, ['#settings'])
})

test('restoring another device’s map or task preserves activity until interaction', async (t) => {
  const vite = await testVite(t, false, [vue()])
  const { default: Workspace } = await vite.ssrLoadModule('/src/Workspace.vue')
  const { useSession } = await vite.ssrLoadModule('/src/session.ts')
  mockWindow(t)
  globalThis.document = new EventTarget()
  globalThis.location = { hash: '' }
  globalThis.history = { replaceState: (_, __, hash) => { location.hash = hash } }
  t.after(() => {
    delete globalThis.document
    delete globalThis.location
    delete globalThis.history
  })
  const writes = []
  const catalog = { missing: [], stale: [], tasks: { a: taskFixture('a'), b: taskFixture('b') } }
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === '/api/settings' && options.method === 'PUT') writes.push(JSON.parse(options.body))
    return Response.json(catalog)
  })
  // Mount the real setup functions and watchers without the canvas or drawer DOM.
  const renderer = createRenderer({ createComment: () => ({}), insert() {}, remove() {} })
  for (const page of ['maps', 'tasks']) {
    location.hash = ''
    writes.length = 0
    const maps = page === 'maps'
    const hash = maps ? '#maps?map=customs' : '#tasks?task=a'
    const lastActivity = { device: '设备 A', at: 123, page, hash, ...(maps ? { mapId: 'customs' } : { taskId: 'a' }) }
    const settings = { lastHash: hash, lastActivity, mapId: 'customs' }
    const { default: Page } = await vite.ssrLoadModule(maps ? '/src/maps/MapPage.vue' : '/src/tasks/Tasks.vue')
    let session, controls
    const child = {
      setup(props, context) {
        session = useSession()
        session.catalog.value = catalog
        controls = Page.setup(props, context)
        return () => null
      },
    }
    const app = renderer.createApp({ ...Workspace, render: () => h(child) }, {
      mode: 'regular',
      config: { maps: [{ ...atlas, name: '海关' }], urls: [] },
      initial: { memo: '', settings, tasks: {}, pins: [] },
    })
    app.provide(ssrContextKey, {})
    app.mount({})
    await nextTick()
    await session.mapSettings.saveSettings()
    assert.deepEqual(writes, [])
    assert.deepEqual(session.mapSettings.settings.value.lastActivity, lastActivity)
    if (maps) controls.chooseStyle('3d')
    else controls.detail.value = 'b'
    await nextTick()
    await session.mapSettings.saveSettings()
    assert.equal(writes.length, 1)
    assert.equal(writes[0].lastActivity.hash, maps ? hash : '#tasks?task=b')
    assert.notEqual(writes[0].lastActivity.device, lastActivity.device)
    app.unmount()
  }
})

test('prestige planner renders mode-specific gates and only custom controls', async (t) => {
  const vite = await testVite(t, false, [vue()])
  const { default: Planner } = await vite.ssrLoadModule('/src/tasks/PrestigePlanner.vue')
  const tasks = {
    [fourth]: taskFixture(fourth, { name: '新的开始' }),
    [collector]: taskFixture(collector, {
      name: '收藏家',
      traderRequirements: [{ trader: { id: 'f', name: '黑商' }, type: 'reputation', value: 3 }],
    }),
  }
  for (const mode of ['regular', 'pve'])
    for (const level of [4, 5, 6]) {
      const tiers = prestigeFixture(mode),
        catalog = { mode, tasks, prestiges: tiers },
        progress = { tasks: {}, levels: {} }
      const plan = planPrestige(catalog, progress, {}, evaluateTasks(catalog, progress, {}), level)
      const html = await renderToString(h(Planner, { mode, current: 3, tiers, plan, includeKappa: true }))
      assert.doesNotMatch(html, nativeWidgets)
      assert.doesNotMatch(html, /\stitle\s*=/i)
      assert.match(html, /转生任务规划/)
      assert.match(html, /需游戏内确认/)
      assert.match(html, /查看藏身处/)
      if (level === 4) assert.match(html, mode === 'regular' ? /新的开始/ : /PVE 转生 4 暂无前置任务要求/)
      else {
        assert.match(html, /包含全部 Kappa 必需任务/)
        assert.match(html, /商人门槛/)
        assert.match(html, /黑商 声望 &gt;= 3/)
        assert.match(html, /20,000,000/)
      }
    }
})
test('profile select resolves every prestige from zero through six', async (t) => {
  const vite = await testVite(t, false, [vue()])
  const { provideSession } = await vite.ssrLoadModule('/src/session.ts')
  const { default: Bar } = await vite.ssrLoadModule('/src/tasks/PlayerProfileBar.vue')
  mockWindow(t)
  globalThis.document = new EventTarget()
  t.after(() => delete globalThis.document)
  t.mock.method(globalThis, 'fetch', async () => Response.json({ missing: [], stale: [] }))
  for (let prestige = 0; prestige <= 6; prestige++) {
    const html = await renderToString(
      h({
        setup() {
          provideSession({
            mode: 'regular',
            config: { maps: [], urls: [] },
            initial: {
              memo: '',
              settings: {},
              profile: { level: 1, prestige, faction: 'USEC', edition: 'standard', repOverrides: {} },
            },
          })
          return () => h(Bar, { states: {} })
        },
      }),
    )
    assert.match(html, new RegExp('转生 ' + prestige))
    assert.doesNotMatch(html, nativeWidgets)
  }
})

test('planning views SSR show retention, task links, raid tools, commerce and branch penalties', async (t) => {
  const vite = await testVite(t, false, [vue()])
  const { provideSession } = await vite.ssrLoadModule('/src/session.ts')
  mockWindow(t)
  globalThis.document = new EventTarget()
  t.after(() => delete globalThis.document)
  const item = {
    id: 'm',
    name: '标记器',
    english: 'Marker',
    short: '标记',
    shortEN: 'MS2000',
    width: 1,
    height: 1,
    flea: 150,
    sell: [{ trader: '医生', price: 100 }],
    buy: [],
    average: null,
    base: null,
    perSlot: 150,
  }
  const source = {
    kind: 'task',
    id: 'a b',
    key: 'task-a',
    title: '标记车队',
    stage: 's0a',
    count: 2,
    fir: true,
    done: false,
  }
  const rows = [
    {
      id: 'm',
      name: item.name,
      required: 2,
      owned: 0,
      shortage: 2,
      estimate: 300,
      fir: true,
      sources: [source],
    },
  ]
  t.mock.method(globalThis, 'fetch', async (url) =>
    Response.json(
      url.startsWith('/api/checklist?')
        ? rows
        : url.startsWith('/api/catalog')
          ? catalog
          : { missing: [], stale: [] },
    ),
  )
  const task = taskFixture('a b', {
    name: source.title,
    experience: 500,
    rewards: ['经验 +500', '医生 声望 +0.01', '物品一', '物品二', '物品三', '物品四'],
    standingRewards: [{ trader: taskFixture('x').trader, standing: 0.01 }],
  })
  const alt = taskFixture('alt', { kappa: true, standingRewards: [{ trader: task.trader, standing: -0.25 }] })
  const catalog = {
    mode: 'regular',
    tasks: { [task.id]: task, alt },
    traders: {},
    items: { m: item },
    markers: {},
  }
  async function render(path, props = {}, init) {
    const { default: View } = await vite.ssrLoadModule('/src/' + path + '.vue')
    // Seed interaction state after the mocked request resolves, before rendering the original template.
    const Component = init
      ? {
          ...View,
          async setup(props, ctx) {
            const state = View.setup(props, ctx)
            await new Promise((resolve) => setImmediate(resolve))
            init(state)
            return state
          },
        }
      : View
    const html = await renderToString(
      h({
        setup() {
          const session = provideSession({
            mode: 'regular',
            config: { maps: [], urls: [] },
            initial: { tasks: {}, levels: {}, settings: {}, memo: '' },
          })
          session.catalog.value = catalog
          return () => h(Component, props)
        },
      }),
    )
    assert.doesNotMatch(html, nativeWidgets)
    return html
  }
  const expand = (state) => {
    state.expanded.value = 'm'
  }
  const market = await render('Market', {}, expand)
  for (const text of [
    '必留 FIR ×2',
    '近期急需',
    '推荐挂跳蚤',
    '留存与出售建议',
    '#tasks?task=a%20b',
    '#checklist',
  ])
    assert.ok(market.includes(text), text)
  const sale = await render('Market', {}, (state) => {
    expand(state)
    state.list.value = []
  })
  assert.match(sale, /未完成任务与藏身处均不需要/)
  assert.match(sale, /推荐挂跳蚤/)
  const checklist = await render('Checklist', {}, expand)
  for (const text of ['仅看藏身处下一级', '查看任务', '#tasks?task=a%20b', '加入备忘录'])
    assert.ok(checklist.includes(text), text)
  assert.match(checklist, /role="checkbox"[^>]*>[\s\S]*?<\/span>\s*<a class="action-link flex-none"/)
  const prep = {
    mapName: '海关',
    tasks: [task],
    activeCount: 1,
    availableCount: 0,
    mapHref: '#maps?map=customs',
    keys: [{ text: '宿舍钥匙', tasks: [task] }],
    gearItems: [{ ...item, count: 2, tasks: [task.name] }],
  }
  const raid = await render('tasks/RaidPrepCard', { prep, evals: { [task.id]: { availability: 'active' } } })
  for (const text of ['出击准备 · 海关', '标记车队', '宿舍钥匙', '标记器', '×2', '#maps?map=customs'])
    assert.ok(raid.includes(text), text)
  const bar = await render('tasks/PlayerProfileBar', {
    states: {
      doctor: {
        trader: task.trader,
        currentLL: 1,
        rep: 0,
        nextLevel: { requiredReputation: 0.1, requiredPlayerLevel: 10, requiredCommerce: 750000 },
      },
    },
  })
  assert.match(bar, /交易额 75万 ₽/)
  assert.match(bar, /未统计当前交易额/)
  const drawer = await render('tasks/TaskDrawer', {
    task,
    all: [task, alt],
    evaluation: {
      availability: 'active',
      checks: [],
      triggers: [],
      blockers: [],
      mutexTargets: [alt],
      conflictsWith: [alt],
    },
  })
  const comparison = drawer.split('分支收益对比')[1].split('</section>')[0]
  for (const text of ['当前任务', 'Kappa', '医生 +0.01', '医生 -0.25', '经验 +500', '物品三'])
    assert.ok(comparison.includes(text), text)
  assert.equal(comparison.match(/含负声望惩罚/g)?.length, 1)
  assert.doesNotMatch(comparison, /物品四|医生 声望/)
})
