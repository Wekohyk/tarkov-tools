import test from 'node:test'
import assert from 'node:assert/strict'
import { effectScope } from 'vue'
import { defaultProfile, taskFixture as task, mockWindow, testVite } from './fixtures.mjs'
import {
  STAGES,
  beginnerStationNote,
  hasPvpKillObjective,
  isStarterTask,
  currentMainStage,
  computeTraders,
  evaluateTasks,
  recommendNext,
  filterChecklist,
  calibration,
  byOrder,
} from '../src/tasks/engine.ts'
import { buildLootIndex, sellAdvice, keepVerdict } from '../src/lootAdvisor.ts'
import { buildRaidPrep } from '../src/tasks/raidPrep.ts'
import { labels } from '../src/tasks/tasks.ts'
import { prestigeFixture, collector, fourth } from './prestige-fixture.mjs'
import {
  planPrestige,
  defaultTargetPrestige,
  prestigeTiers,
  taskPrestigeTargets,
  formatPrestigeBadge,
} from '../src/tasks/prestige.ts'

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

for (const mode of ['regular', 'pve']) {
  const tiers = prestigeFixture(mode)
  for (const level of [1, 2, 3, 4, 5, 6])
    test(mode + ' prestige ' + level + ' checks, route and manual gates', () => {
      const ids =
        mode === 'regular'
          ? [
              '6761f28a022f60bb320f3e95',
              '6761ff17cdc36bd66102e9d0',
              '6848100b00afffa81f09e365',
              fourth,
              collector,
              collector,
            ]
          : [null, '6aad73ddedf6e9696e0f60d4', '6aad73e67a336545ed0657f3', null, collector, collector]
      const required = ids[level - 1]
      const c = catalog(
        ...ids.filter(Boolean).map((id) => task(id)),
        task('new-beginning-2'),
        task('new-beginning-3'),
        task(collector, {
          prerequisites: [edge('a')],
          traderRequirements: [
            ...Array.from({ length: 7 }, (_, i) => ({
              trader: { id: String(i), name: '商人' + i },
              type: 'level',
              value: 4,
            })),
            { trader: fence, type: 'reputation', value: 3 },
          ],
        }),
        task('a', { prerequisites: [edge('b'), edge('wrong')] }),
        task('b', { prerequisites: [edge('a')] }),
        task('wrong', { faction: 'BEAR', kappa: true }),
        task('extra', { kappa: true }),
        task('repair', { kappa: true, stage: 'track-fence-repair' }),
      )
      c.prestiges = tiers.toReversed()
      const progress = {
        profile: { ...defaultProfile, level: 40, prestige: 3 },
        tasks: { b: 2 },
        levels: { '5d484fdf654e7600691aadf8': 1 },
        inventory: { rub: 99999999 },
      }
      const states = computeTraders(c, progress),
        evals = evaluateTasks(c, progress, states)
      const plan = planPrestige(c, progress, states, evals, level)
      assert.equal(defaultTargetPrestige(prestigeTiers(c), 3), 4)
      assert.equal(defaultTargetPrestige(tiers, 6), 6)
      assert.equal(plan.alreadyReached, level <= 3)
      assert.equal(plan.missingPrevPrestige, level > 4 ? level - 1 : 0)
      assert.deepEqual([...plan.directTaskIds], required ? [required] : [])
      assert.equal(plan.hasTaskRequirements, !!required)
      assert.equal(plan.checks.find((x) => x.task)?.task, c.tasks[required])
      const levels = mode === 'regular' ? [25, 30, 35, 40, 47, 47] : [15, 25, 35, 40, 47, 47]
      const cash = mode === 'regular' ? [10, 15, 15, 15, 20, 20] : [5, 10, 15, 15, 20, 20]
      assert.equal(plan.checks[0].label, 'PMC 等级 ≥ Lv' + levels[level - 1])
      assert.equal(plan.checks[0].status, level <= 4 ? 'done' : 'todo')
      const labels = (kind) => plan.checks.filter((x) => x.kind === kind).map((x) => x.label)
      assert.deepEqual(labels('haveItem'), ['卢布 × ' + cash[level - 1] + ',000,000'])
      assert.deepEqual(
        labels('skill'),
        level === 1
          ? []
          : level <= 3
            ? ['力量 Lv10', '耐力 Lv10', '魅力 Lv7']
            : level === 4
              ? ['力量 Lv15', '耐力 Lv15', '魅力 Lv12']
              : ['力量 Lv20', '耐力 Lv20', '魅力 Lv20'],
      )
      assert.deepEqual(
        labels('hideoutStation'),
        mode === 'pve' && level === 1
          ? []
          : level < 5
            ? ['情报中心 Lv1', '休息区 Lv2', '营养部 Lv2']
            : ['情报中心 Lv2', '安保 Lv3', '休息区 Lv3'],
      )
      assert.equal(plan.manualCount, level === 1 ? 1 : 4)
      for (const x of plan.checks.filter((x) => ['skill', 'haveItem'].includes(x.kind)))
        assert.equal(x.status, 'manual')
      assert.equal(plan.requiresCollector, level >= 5)
      if (level < 5) {
        assert.deepEqual(plan.plannedTaskIds, plan.directTaskIds)
        return
      }
      assert.deepEqual([...plan.plannedTaskIds], [collector, 'a', 'b', 'extra'])
      assert.equal(plan.doneTasks, 1)
      assert.equal(plan.collectorTraderChecks.length, 8)
      assert.match(plan.collectorTraderChecks[7].text, /黑商 声望 >= 3/)
      assert.match(plan.collectorTraderChecks[0].text, /LL4/)
      assert.deepEqual(
        [...planPrestige(c, progress, states, evals, level, false).plannedTaskIds],
        [collector, 'a', 'b'],
      )
      assert.equal(formatPrestigeBadge(taskPrestigeTargets(tiers, collector)), '转生 5–6 必备')
    })
}
test('prestige priority scores and direct task badges', () => {
  const c = catalog(task('x'), task('y')),
    p = { profile: defaultProfile, tasks: {} }
  const states = computeTraders(c, p),
    evals = evaluateTasks(c, p, states)
  const args = [Object.values(c.tasks), evals, states, p.profile]
  const before = recommendNext(...args).picks
  const after = recommendNext(...args, new Set(['x']), new Set(['y'])).picks
  assert.deepEqual(
    after.map((x) => x.score - before.find((b) => b.task.id === x.task.id).score),
    [45, 25],
  )
  assert.deepEqual(
    after.map((x) => x.reasons[0]),
    ['转生目标', '转生前置'],
  )
  assert.equal(formatPrestigeBadge(taskPrestigeTargets(prestigeFixture('regular'), fourth)), '转生 4 必备')
})

test('loot index combines direct and shared shortages without duplicating choice inventory', () => {
  const future = { kind: 'task', stage: 's3', count: 3, fir: true }
  const soon = { kind: 'task', stage: 's2', count: 2 }
  const bench = { kind: 'hideout', id: 'bench', level: 2, count: 1 }
  const rows = [
    { id: 'a', owned: 1, sources: [future, { ...soon, done: true }] },
    { id: 'choice', choices: ['a', 'b', 'b'], owned: 1, sources: [soon] },
    { id: 'c', owned: 1, sources: [bench] },
    { id: 'd', owned: 0, sources: [future] },
  ]
  const { a, b, c, d } = buildLootIndex(rows, 5, { bench: 1 })
  assert.deepEqual(a, {
    totalRequired: 5,
    owned: 1,
    shortage: 3,
    firCount: 3,
    firNeeded: true,
    nearNeeded: true,
    sources: [future, soon],
  })
  assert.equal(b.owned, 0)
  assert.equal(b.shortage, 1)
  assert.equal(c.nearNeeded, true)
  assert.equal(d.nearNeeded, false)
  assert.equal(buildLootIndex(rows, 5, {}).c.nearNeeded, false)
  const item = { sell: [{ trader: '医生', price: 99 }], flea: 100 }
  assert.equal(keepVerdict(a, item).badge, '必留 FIR ×3')
  assert.equal(keepVerdict(b, item).kind, 'keep')
  assert.equal(keepVerdict(c, item).kind, 'owned')
  assert.equal(keepVerdict(undefined, item).kind, 'sell')
  assert.equal(sellAdvice(item).channel, 'flea')
  assert.equal(sellAdvice({ ...item, flea: 99 }).channel, 'trader')
  assert.equal(sellAdvice({ ...item, flea: null }).label, '直接卖给 医生')
  assert.equal(sellAdvice({ sell: [], flea: 1 }).channel, 'flea')
  assert.equal(sellAdvice({ sell: [], flea: null }).channel, 'none')
})

test('raid prep orders actionable tasks, scopes keys and counts mandatory gear', () => {
  const maps = [{ id: 'a b', name: '工厂' }]
  const obj = (item, description = '', count = 1) => ({ items: [item], description, count })
  const tasks = [
    task('next', {
      maps,
      keys: ['工厂  甲', '森林  乙', '丙'],
      objectives: [obj('m'), obj('c'), obj('j'), obj('x', '藏匿'), obj('y'), { ...obj('m'), optional: true }],
    }),
    task('active', { maps, stageOrder: 50, keys: ['甲', '甲'], objectives: [obj('m', '', 2)] }),
    task('wrong', { maps, faction: 'BEAR' }),
    task('repair', { maps, stage: 'track-fence-repair' }),
    task('other'),
  ]
  const items = Object.fromEntries(
    ['MS2000', '无线摄像头', 'Jammer', '工具', '普通'].map((name, i) => ['mcjxy'[i], { name }]),
  )
  const prep = buildRaidPrep('a b', '工厂', tasks, evaluate(catalog(...tasks), { active: 1 }), items)
  assert.deepEqual(
    prep.tasks.map((t) => t.id),
    ['active', 'next'],
  )
  assert.deepEqual([prep.activeCount, prep.availableCount, prep.mapHref], [1, 1, '#maps?map=a%20b'])
  assert.deepEqual(
    prep.keys.map((k) => [k.text, k.tasks.length]),
    [
      ['甲', 2],
      ['丙', 1],
    ],
  )
  assert.deepEqual(
    prep.gearItems.map((i) => [i.id, i.count]),
    [
      ['m', 3],
      ['c', 1],
      ['j', 1],
      ['x', 1],
    ],
  )
  assert.deepEqual(prep.gearItems[0].tasks, ['active', 'next'])
})

test('next hideout level recomputes all figures and preserves matching task sources', () => {
  const source = { kind: 'hideout', id: 'bench', level: 2, count: 3 }
  const rows = [
    {
      id: 'x',
      owned: 1,
      sources: [
        source,
        { ...source, level: 3, fir: true },
        { ...source, done: true, fir: true },
        { kind: 'task', stage: 's2', count: 1 },
      ],
    },
  ]
  const opts = { nextHideoutOnly: true, levels: { bench: 1 } }
  const [r] = filterChecklist(rows, 's1', 5, { x: { flea: 25 } }, opts)
  assert.deepEqual([r.sources.length, r.required, r.shortage, r.fir, r.estimate], [2, 3, 2, false, 50])
  assert.equal(filterChecklist(rows, '', 5, {}, opts)[0].required, 4)
  assert.equal(filterChecklist(rows, 's1', 5, {}, { nextHideoutOnly: true }).length, 0)
  assert.equal(filterChecklist(rows, '', 5, {}), rows)
  assert.match(beginnerStationNote({ english: 'Nutrition-Unit', name: '' }), /补给/)
  assert.match(beginnerStationNote({ name: '医疗站' }), /Salewa/)
  assert.equal(beginnerStationNote({ name: '仓库' }), '')
})

test('starter route includes Jaeger and applies experience and non-PvP bonuses only below 15', () => {
  const early = task('early', { level: 15, stage: 's1', experience: 2500 })
  assert.ok(isStarterTask(early))
  assert.ok(!isStarterTask({ ...early, level: 16 }))
  assert.ok(isStarterTask({ ...early, stage: 's3', unlocksTraders: [hunter] }))
  for (const description of ['消灭 3 名 PMC', '击杀PMC', '淘汰敌方 PMC'])
    assert.ok(hasPvpKillObjective({ ...early, objectives: [{ description }] }))
  const pvp = { ...early, id: 'pvp', objectives: [{ english: 'Eliminate 3 PMCs' }] }
  assert.ok(hasPvpKillObjective(pvp))
  const picks = (level) =>
    recommendNext(
      [early, pvp],
      { early: { availability: 'available' }, pvp: { availability: 'available' } },
      {},
      { ...defaultProfile, level },
    ).picks
  assert.deepEqual(
    picks(14).map((t) => t.score),
    [52, 42],
  )
  assert.deepEqual(
    picks(15).map((t) => t.score),
    [20, 20],
  )
  assert.match(picks(1)[0].reasons.join(), /冲 15 级跳蚤.*跑图/)
})
