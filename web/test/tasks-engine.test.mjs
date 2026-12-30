import test from 'node:test'
import assert from 'node:assert/strict'
import { effectScope } from 'vue'
import { defaultProfile, taskFixture as task, mockWindow, testVite } from './fixtures.mjs'
import {
  STAGES,
  currentMainStage,
  computeTraders,
  evaluateTasks,
  recommendNext,
  filterChecklist,
  calibration,
  byOrder,
} from '../src/tasks/engine.ts'
import { labels } from '../src/tasks/tasks.ts'

const doctor = {
  ...task('a').trader,
  levels: [
    { level: 2, requiredPlayerLevel: 5, requiredReputation: 0.4 },
    { level: 1, requiredPlayerLevel: 1, requiredReputation: 0 },
  ],
}
const hunter = { id: 'j', name: '猎人', normalizedName: 'jaeger', levels: [] }
const fence = { id: 'fence', name: '黑商', levels: [] }
const catalog = (...tasks) => ({
  traders: { therapist: doctor, j: hunter, fence },
  tasks: Object.fromEntries(tasks.map((t) => [t.id, t])),
})
const reward = { trader: doctor, standing: 0.25 }
const edge = (id, ...conditions) => ({ id, conditions })
function evaluate(c, tasks = {}, profile = defaultProfile) {
  const p = { tasks, profile }
  return evaluateTasks(c, p, computeTraders(c, p))
}
test('stage boundaries and route order take precedence over level zero', () => {
  assert.equal(new Set(STAGES.map((s) => s.id)).size, 14)
  assert.deepEqual([1, 2, 4, 5, 16, 17, 32, 33, 42, 43, 79].map(currentMainStage), [
    's0a',
    's0c',
    's0c',
    's1',
    's1',
    's2',
    's2',
    's3',
    's3',
    's4',
    's4',
  ])
  assert.deepEqual(
    [task('late', { level: 0, stageOrder: 300 }), task('early')].sort(byOrder).map((t) => t.id),
    ['early', 'late'],
  )
})
test('edition bonus, completed rewards, exact calibration and both LL gates', () => {
  const c = catalog(
    task('a', { standingRewards: [reward] }),
    task('b', { standingRewards: [reward] }),
    task('c', { standingRewards: [{ ...reward, standing: -0.05 }] }),
  )
  for (const edition of ['standard', 'left-behind', 'prepare-for-escape', 'eod', 'unheard']) {
    const states = computeTraders(c, { tasks: { a: 2, b: 3, c: 2 }, profile: { ...defaultProfile, edition } })
    const base = ['standard', 'left-behind'].includes(edition) ? 0 : 0.2
    assert.equal(states.j.base, base)
    assert.equal(states.fence.base, 0)
    assert.equal(states.therapist.rep, base + 0.2)
    assert.equal(states.therapist.currentLL, 1)
    assert.equal(states.therapist.nextLevel.levelGap, 4)
    assert.equal(states.therapist.nextLevel.repGap, 0.2 - base)
  }
  const p = { tasks: { a: 2, b: 1 }, profile: { ...defaultProfile, level: 5, edition: 'eod' } }
  const before = computeTraders(c, p).therapist
  assert.equal(before.currentLL, 2)
  assert.equal(before.nextLevel, undefined)
  p.profile.repOverrides = { therapist: calibration(0.32, before) }
  assert.equal(p.profile.repOverrides.therapist, -0.13)
  assert.equal(computeTraders(c, p).therapist.rep, 0.32)
  assert.equal(computeTraders(c, { tasks: {} }).therapist.rep, 0)
})
test('unlock evidence includes a zero override, active or done trader task, or unlock completion', () => {
  const c = catalog(task('unlock', { unlocksTraders: [hunter] }), task('hunt', { trader: hunter }))
  assert.match(evaluate(c).hunt.blockers.join(), /需先解锁商人 猎人/)
  for (const tasks of [{ hunt: 1 }, { hunt: 2 }, { unlock: 2 }])
    assert.equal(computeTraders(c, { tasks }).j.lockedByTask, false)
  assert.equal(computeTraders(c, { tasks: { hunt: 3 } }).j.lockedByTask, true)
  assert.equal(
    computeTraders(c, { tasks: {}, profile: { ...defaultProfile, repOverrides: { j: 0 } } }).j.lockedByTask,
    false,
  )
})
test('four states, alternative prerequisite conditions and directional failure edges', () => {
  const c = catalog(
    task('a'),
    task('b', { failOnTasks: [edge('a', 'complete')] }),
    task('c', { failOnTasks: [edge('a', 'active')] }),
    task('d', { prerequisites: [edge('b', 'failed', 'active')] }),
    task('e', { failOnTasks: [edge('a')] }),
  )
  assert.equal(labels.length, 4)
  const e = evaluate(c, { a: 1, e: 3 })
  assert.equal(e.a.availability, 'active')
  assert.deepEqual(
    e.a.mutexTargets.map((t) => t.id),
    ['b'],
  )
  assert.deepEqual(
    e.b.conflictsWith.map((t) => t.id),
    ['a'],
  )
  assert.equal(e.c.availability, 'mutex-locked')
  assert.equal(e.e.availability, 'failed')
  assert.equal(e.d.availability, 'locked')
  assert.equal(evaluate(c, { a: 2 }).b.availability, 'mutex-locked')
  assert.equal(evaluate(c, { a: 2 }).a.availability, 'done')
  assert.equal(evaluate(c, { b: 3 }).d.availability, 'available')
  assert.equal(evaluate(c, { b: 2, e: 3 }).a.mutexTargets.length, 0)
})
test('reputation comparisons preserve strict boundaries and negative values', () => {
  for (const [compare, value, ok] of [
    ['>=', -0.2, true],
    ['<=', -0.2, true],
    ['<', -0.2, false],
    ['>', -0.2, false],
    ['==', -0.2, true],
    ['<', 0, true],
    ['>=', 0, false],
  ]) {
    const c = catalog(
      task('a', { traderRequirements: [{ trader: fence, type: 'reputation', compare, value }] }),
    )
    const e = evaluate(c, {}, { ...defaultProfile, repOverrides: { fence: -0.2 } })
    assert.equal(e.a.availability, ok ? 'available' : 'locked')
  }
})
test('all gate explanations and manual triggers are retained', () => {
  const c = catalog(
    task('a', {
      faction: 'BEAR',
      requiredPrestige: 2,
      level: 7,
      traderRequirements: [{ type: 'level', trader: doctor, compare: '>=', value: 2 }],
      prerequisites: [edge('b', 'complete')],
    }),
    task('b', {
      otherRequirements: [
        { type: 'dialogue', traders: [doctor] },
        { type: 'globalVariable', value: 3 },
      ],
      delayMin: 5400,
    }),
  )
  const e = evaluate(c)
  assert.equal(e.a.availability, 'wrong-faction')
  assert.equal(e.a.blockers.length, 5)
  assert.match(e.a.blockers.join(), /LL2.*差 4 级.*0.40/)
  assert.equal(e.b.availability, 'needs-trigger')
  assert.deepEqual(e.b.triggers, ['需对话 · 医生', '本档位第 3 波', '冷却 1.5 小时'])
})
test('recommendations rank unlocks, count unique playable maps and exclude repair and locked tasks', () => {
  const tasks = Array.from({ length: 8 }, (_, i) =>
    task(String(i), { maps: [{ id: String(i % 5) }, { id: 'common' }, { id: 'common' }] }),
  )
  const c = catalog(
    ...tasks,
    task('unlock', { unlocksTraders: [hunter], kappa: true, standingRewards: [reward] }),
    task('repair', { stage: 'track-fence-repair', maps: [{ id: 'common' }] }),
    task('locked', { level: 40, maps: [{ id: 'common' }] }),
  )
  const r = recommendNext(
    Object.values(c.tasks),
    evaluate(c),
    computeTraders(c, { tasks: {} }),
    defaultProfile,
  )
  assert.equal(r.picks.length, 5)
  assert.equal(r.picks[0].task.id, 'unlock')
  assert.match(r.picks[0].reasons.join(), /解锁商人.*Kappa.*开局起步.*冲医生/)
  assert.equal(r.maps.length, 4)
  assert.equal(r.maps[0].count, 8)
})
test('stage filtering recomputes FIR, counts, unknown prices and keeps hideout sources', () => {
  const sources = ['s0a', 's0b', 's0c', 's1', 's2', 's3', 's4', 'track-ref'].map((stage) => ({
    stage,
    kind: 'task',
    count: 2,
    fir: stage === 's2',
  }))
  sources.push({ kind: 'hideout', count: 3 }, { kind: 'task', stage: 's1', fir: true, done: true, count: 20 })
  const rows = [{ id: 'a', owned: 4, sources }]
  const get = (level, filter = 'near') => filterChecklist(rows, filter, level, { a: { flea: 10 } })[0]
  assert.equal(get(1).required, 11)
  assert.equal(get(4).fir, false)
  assert.equal(get(5).required, 7)
  assert.equal(get(5).fir, true)
  assert.equal(get(5).shortage, 3)
  assert.equal(get(5).estimate, 30)
  assert.equal(get(43).required, 5)
  assert.equal(get(1, 'track').required, 5)
  assert.equal(filterChecklist(rows, 's0', 1, {})[0].estimate, null)
  assert.equal(filterChecklist(rows, '', 1, {}), rows)
  assert.equal(filterChecklist([{ sources: [sources[0]] }], 's2', 1, {}).length, 0)
})
test('profile and status mutations use mode-specific URLs and refresh progress', async (t) => {
  const scope = effectScope()
  t.after(() => scope.stop())
  mockWindow(t)
  globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  t.after(() => delete globalThis.document)
  const vite = await testVite(t, false)
  const { createSession } = await vite.ssrLoadModule('/src/session.ts')
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init.method, init.body && JSON.parse(init.body)])
    return init.method === 'PUT'
      ? new Response(null, { status: 204 })
      : Response.json({ tasks: { updated: 2 } })
  })
  const session = scope.run(() =>
    createSession({
      mode: 'pve',
      config: { maps: [{ id: 'woods', styles: { '2d': { layers: [] } } }] },
      initial: { settings: {}, memo: '', tasks: {} },
    }),
  )
  assert.ok(await session.saveProfile(defaultProfile))
  assert.ok(await session.setTaskStatus('a/b', 2, { auto: true, failMutex: true }))
  assert.ok(await session.setTaskStatus('a/b', 3))
  assert.deepEqual(calls.slice(1), [
    ['/api/profile?mode=pve', 'PUT', defaultProfile],
    ['/api/state?mode=pve', 'GET', undefined],
    ['/api/tasks/a%2Fb?mode=pve', 'PUT', { value: 2, auto: true, failMutex: true }],
    ['/api/state?mode=pve', 'GET', undefined],
    ['/api/tasks/a%2Fb?mode=pve', 'PUT', { value: 3, auto: false, failMutex: false }],
    ['/api/state?mode=pve', 'GET', undefined],
  ])
  assert.equal(session.progress.value.tasks.updated, 2)
})
