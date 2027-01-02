import {
  playerProfile,
  type Catalog,
  type Dependency,
  type Identity,
  type Item,
  type PlayerProfile,
  type Progress,
  type Requirement,
  type Task,
  type Trader,
  type TraderLevel,
} from '../types.ts'

function stage(id: string, title: string, subtitle: string, minLevel = 1, maxLevel = 79) {
  return {
    id,
    title,
    subtitle,
    minLevel,
    maxLevel,
    kind: id.startsWith('track-') ? ('track' as const) : ('main' as const),
  }
}
export const STAGES = [
  stage('s0a', '0A · 零地带', 'Lv1 · 开局起步', 1, 1),
  stage('s0b', '0B · 初识商人', 'Lv1–4 · 解锁基础任务', 1, 4),
  stage('s0c', '0C · 开荒准备', 'Lv1–4 · 分波任务', 1, 4),
  stage('s1', '阶段 1 · 站稳脚跟', 'Lv5–16 · 提升商人等级', 5, 16),
  stage('s2', '阶段 2 · 扩展路线', 'Lv17–32 · 多图推进', 17, 32),
  stage('s3', '阶段 3 · 主干收尾', 'Lv33–42 · Kappa 目标', 33, 42),
  stage('s4', '阶段 4 · 高阶挑战', 'Lv43 起规划 · Lv45–55', 43),
  stage('track-btr', 'BTR 司机', '装甲车专题'),
  stage('track-lk', '灯塔商人', '接触与解锁'),
  stage('track-ref', 'Ref', '竞技场专题'),
  stage('track-fence', '黑商', '建立联系'),
  stage('track-icebreaker', '破冰船', '地图专题'),
  stage('track-pve-light', '走向光明', 'PVE 专题'),
  stage('track-fence-repair', '黑商声望修复', '负声望补偿'),
]
export function currentMainStage(level: number) {
  if (level <= 1) return 's0a'
  if (level < 5) return 's0c'
  if (level < 17) return 's1'
  if (level < 33) return 's2'
  if (level < 43) return 's3'
  return 's4'
}
export function byOrder(a: Task, b: Task) {
  return (
    (a.stageOrder || Infinity) - (b.stageOrder || Infinity) ||
    a.level - b.level ||
    a.name.localeCompare(b.name, 'zh-CN')
  )
}
export const regular = ['prapor', 'therapist', 'skier', 'peacekeeper', 'mechanic', 'ragman', 'jaeger']
const core = [...regular, 'fence', 'ref']
const traderIds: Record<string, string> = {
  '54cb50c76803fa8b248b4571': 'prapor',
  '54cb57776803fa99248b456e': 'therapist',
  '58330581ace78e27b8b10cee': 'skier',
  '5935c25fb3acc3127c3d8cd9': 'peacekeeper',
  '5a7c2eca46aef81a7ca2145d': 'mechanic',
  '5ac3b934156ae10c4430e83c': 'ragman',
  '5c0647fdd443bc2504c2d371': 'jaeger',
  '579dc571d53a0658a154fbec': 'fence',
  '6617beeaa9cfa777ca915b7c': 'ref',
}
export function traderKey(t: Identity & { normalizedName?: string }) {
  return (
    traderIds[t.id] ??
    [t.normalizedName, t.english, t.id].map((x) => x?.toLowerCase()).find((x) => x && core.includes(x))
  )
}
export type TraderState = {
  trader: Trader
  base: number
  taskRep: number
  rep: number
  currentLL: number
  lockedByTask: boolean
  nextLevel?: TraderLevel & { levelGap: number; repGap: number }
}
export type Traders = Record<string, TraderState>
const round = (n: number) => Math.round(n * 1e8) / 1e8
export function calibration(target: number, state: TraderState) {
  return Math.round(round(target - state.base - state.taskRep) * 100) / 100
}
export function computeTraders(catalog: Catalog, progress: Progress): Traders {
  const p = playerProfile(progress)
  const bonus = ['prepare-for-escape', 'eod', 'unheard'].includes(p.edition)
  const gated = new Set<string>(),
    open = new Set<string>()
  const earned: Record<string, number> = {}
  const roster = { ...catalog.traders }
  function include(t: Identity) {
    roster[t.id] ??= { ...t, levels: [] }
  }
  for (const t of Object.values(catalog.tasks)) {
    include(t.trader)
    for (const r of t.traderRequirements ?? []) include(r.trader)
    const status = progress.tasks[t.id]
    if (status === 1 || status === 2) open.add(t.trader.id)
    for (const u of t.unlocksTraders ?? []) {
      include(u)
      gated.add(u.id)
      if (status === 2) open.add(u.id)
    }
    for (const { trader, standing } of t.standingRewards ?? []) {
      include(trader)
      if (status === 2) earned[trader.id] = (earned[trader.id] ?? 0) + standing
    }
  }
  const result: Traders = {}
  for (const trader of Object.values(roster)) {
    const id = trader.id
    const base = bonus && regular.includes(traderKey(trader) ?? '') ? 0.2 : 0
    const taskRep = round(earned[id] ?? 0)
    const rep = round(base + taskRep + (p.repOverrides[id] ?? 0))
    const lockedByTask = gated.has(id) && !open.has(id) && !Object.hasOwn(p.repOverrides, id)
    const levels = [...(trader.levels ?? [])].sort((a, b) => a.level - b.level)
    const currentLL =
      levels.filter((l) => p.level >= l.requiredPlayerLevel && rep >= l.requiredReputation - 1e-6).at(-1)
        ?.level ?? 0
    const next = levels.find((l) => l.level > currentLL)
    result[id] = {
      trader,
      base,
      taskRep,
      rep,
      lockedByTask,
      currentLL,
      nextLevel: next && {
        ...next,
        levelGap: Math.max(0, next.requiredPlayerLevel - p.level),
        repGap: Math.max(0, round(next.requiredReputation - rep)),
      },
    }
  }
  return result
}

export const availabilityLabels = {
  done: '已完成',
  failed: '已失败',
  active: '进行中',
  'mutex-locked': '互斥锁定',
  'wrong-faction': '阵营不符',
  available: '可接',
  'needs-trigger': '待触发',
  locked: '未解锁',
}
export type TaskEval = {
  availability: keyof typeof availabilityLabels
  blockers: string[]
  triggers: string[]
  mutexTargets: Task[]
  conflictsWith: Task[]
  checks: { ok: boolean; text: string; traderRequirement?: boolean }[]
}
function compare(n: number, op: string, v: number) {
  switch (op) {
    case '<':
      return n < v
    case '<=':
      return n <= v
    case '>':
      return n > v
    case '==':
    case '=':
      return n === v
    case '>=':
    case '':
      return n >= v
    default:
      return false
  }
}
function accepts(edge: Dependency, status: number) {
  return acceptsStatus(edge.conditions, status)
}
export function acceptsStatus(conditions: string[] | null | undefined, status: number) {
  return conditions?.length
    ? conditions.includes(['inactive', 'active', 'complete', 'failed'][status])
    : status === 2
}
export function evaluateTasks(
  catalog: Catalog,
  progress: Progress,
  states: Traders,
): Record<string, TaskEval> {
  const p = playerProfile(progress),
    statuses = progress.tasks
  const tasks = Object.values(catalog.tasks)
  // A completion affects tasks whose own failure conditions reference it.
  const targets = new Map<string, Set<Task>>()
  for (const t of tasks) {
    if (statuses[t.id] === 2 || statuses[t.id] === 3) continue
    for (const edge of t.failOnTasks ?? []) {
      if (edge.id === t.id || !accepts(edge, 2)) continue
      if (!targets.has(edge.id)) targets.set(edge.id, new Set())
      targets.get(edge.id)!.add(t)
    }
  }
  const result: Record<string, TaskEval> = {}
  for (const t of tasks) {
    const checks: TaskEval['checks'] = [],
      triggers: string[] = []
    function check(ok: boolean, text: string, traderRequirement = false) {
      checks.push({ ok, text, ...(traderRequirement && { traderRequirement }) })
    }
    const wrong = !!t.faction && t.faction !== 'Any' && t.faction !== p.faction
    if (t.faction && t.faction !== 'Any') check(!wrong, wrong ? '阵营不符 · 仅限 ' + t.faction : t.faction)
    check(
      p.level >= t.level,
      t.level > p.level
        ? '差 ' + (t.level - p.level) + ' 级 · Lv' + t.level
        : 'PMC Lv' + Math.max(1, t.level),
    )
    if (t.requiredPrestige) check(p.prestige >= t.requiredPrestige, '需转生 ' + t.requiredPrestige + ' 级')
    const checked = new Set<string>()
    function unlocked(trader: Identity) {
      if (!checked.has(trader.id) && states[trader.id]?.lockedByTask)
        check(false, '需先解锁商人 ' + trader.name)
      checked.add(trader.id)
    }
    unlocked(t.trader)
    for (const r of t.traderRequirements ?? []) {
      const s = states[r.trader.id],
        op = r.compare || '>='
      unlocked(r.trader)
      const isRep = r.type === 'reputation'
      const value = isRep ? s?.rep : s?.currentLL
      const ok = value !== undefined && compare(value, op, r.value)
      const level = s?.trader.levels?.find((l) => l.level === r.value)
      const gaps = []
      if (isRep && !ok && value !== undefined && op === '>=')
        gaps.push('差声望 ' + (r.value - value).toFixed(2))
      if (!isRep && !ok && level) {
        if (level.requiredPlayerLevel > p.level)
          gaps.push('差 ' + (level.requiredPlayerLevel - p.level) + ' 级')
        if (level.requiredReputation > s.rep)
          gaps.push('差声望 ' + (level.requiredReputation - s.rep).toFixed(2))
      }
      check(
        ok,
        r.trader.name +
          (isRep ? ' 声望 ' + op + ' ' + r.value : ' ' + (op === '>=' ? '' : op) + 'LL' + r.value) +
          ' · 当前 ' +
          (value ?? '未知') +
          (gaps.length ? ' · ' + gaps.join(' / ') : ''),
        true,
      )
    }
    for (const edge of t.prerequisites ?? []) {
      const names: Record<string, string> = {
        active: '进行中',
        complete: '已完成',
        failed: '已失败',
        inactive: '未接取',
      }
      check(
        accepts(edge, statuses[edge.id] ?? 0),
        '前置 ' +
          (catalog.tasks[edge.id]?.name ?? edge.id) +
          ' · ' +
          (edge.conditions?.map((c) => names[c] ?? c).join(' 或 ') || '已完成'),
      )
    }
    const conflictsWith: Task[] = []
    let mutex = false
    for (const edge of t.failOnTasks ?? []) {
      const other = catalog.tasks[edge.id]
      if (other && !conflictsWith.includes(other)) conflictsWith.push(other)
      if (accepts(edge, statuses[edge.id] ?? 0)) {
        mutex = true
        check(false, '已被互斥任务锁定 · ' + (other?.name ?? edge.id))
      }
    }
    for (const r of t.otherRequirements ?? []) {
      if (r.type === 'dialogue')
        triggers.push('需对话 · ' + (r.traders?.map((x) => x.name).join('、') || t.trader.name))
      if (r.type === 'globalVariable') triggers.push('本档位第 ' + r.value + ' 波')
    }
    if (t.delayMin)
      triggers.push(
        '冷却 ' +
          round(t.delayMin / 3600) +
          (t.delayMax && t.delayMax > t.delayMin ? '–' + round(t.delayMax / 3600) : '') +
          ' 小时',
      )
    const blockers = checks.filter((c) => !c.ok).map((c) => c.text)
    let availability: TaskEval['availability'] = 'available'
    if (statuses[t.id] === 2) availability = 'done'
    else if (statuses[t.id] === 3) availability = 'failed'
    else if (statuses[t.id] === 1) availability = 'active'
    else if (mutex) availability = 'mutex-locked'
    else if (wrong) availability = 'wrong-faction'
    else if (blockers.length) availability = 'locked'
    else if (triggers.length) availability = 'needs-trigger'
    result[t.id] = {
      availability,
      checks,
      blockers,
      triggers,
      conflictsWith,
      mutexTargets: [...(targets.get(t.id) ?? [])],
    }
  }
  return result
}
export function actionable(e: TaskEval) {
  return ['available', 'needs-trigger', 'active'].includes(e.availability)
}
export function llRewards(task: Task, states: Traders) {
  return (task.standingRewards ?? []).filter((r) => r.standing > 0 && states[r.trader.id]?.currentLL < 4)
}
export function hasPvpKillObjective(task: Task) {
  const kill = /击杀.*PMC|消灭.*PMC|淘汰.*PMC|\b(?:eliminate|kill)\b.*\bPMC/i
  return task.objectives.some((o) => kill.test(o.description) || kill.test(o.english))
}
export function unlocksJaeger(task: Task) {
  return !!task.unlocksTraders?.some((t) => traderKey(t) === 'jaeger' || t.name === '猎人')
}
export function isStarterTask(task: Task) {
  return (['s0a', 's0b', 's0c', 's1'].includes(task.stage) && task.level <= 15) || unlocksJaeger(task)
}
export function recommendNext(
  tasks: Task[],
  evals: Record<string, TaskEval>,
  states: Traders,
  profile: PlayerProfile,
  priorityTaskIds?: Set<string>,
  prerequisiteIds?: Set<string>,
) {
  const counts = new Map<string, { map: Identity; count: number }>()
  const picks = tasks
    .filter((t) => t.stage !== 'track-fence-repair' && actionable(evals[t.id]))
    .map((task) => {
      for (const map of new Map(task.maps.map((m) => [m.id, m])).values()) {
        const entry = counts.get(map.id) ?? { map, count: 0 }
        entry.count++
        counts.set(map.id, entry)
      }
      const reasons: string[] = []
      let score = 0
      function add(points: number, label: string) {
        score += points
        reasons.push(label)
      }
      if (priorityTaskIds?.has(task.id)) add(45, '转生目标')
      else if (prerequisiteIds?.has(task.id)) add(25, '转生前置')
      if (task.unlocksTraders?.some((u) => states[u.id]?.lockedByTask)) add(100, '解锁商人')
      if (evals[task.id].availability === 'active') add(40, '进行中')
      if (profile.level < 15 && task.level <= 15) {
        if (task.experience >= 2500) add(22, '冲 15 级跳蚤')
        if (!hasPvpKillObjective(task)) add(10, '跑图/搜集友好')
      }
      if (task.kappa) add(30, 'Kappa 主干')
      if (task.stage === currentMainStage(profile.level))
        add(20, task.stage === 's0a' ? '开局起步' : '当前阶段')
      for (const r of llRewards(task, states)) {
        const next = states[r.trader.id].nextLevel
        if (next && next.repGap > 0)
          add(
            r.standing >= next.repGap ? 35 : 15,
            '冲' + r.trader.name + ' LL' + next.level + ' +' + r.standing.toFixed(2),
          )
      }
      if (!reasons.length) reasons.push(availabilityLabels[evals[task.id].availability])
      return { task, reasons, score }
    })
    .sort((a, b) => b.score - a.score || byOrder(a.task, b.task))
    .slice(0, 5)
  return { picks, maps: [...counts.values()].sort((a, b) => b.count - a.count).slice(0, 4) }
}

export const BEGINNER_STATIONS = [
  ['workbench', '工作台', 'Lv1 解锁武器改装与弹药制作'],
  ['medstation', '医疗站', 'Lv1 制作开荒任务医疗包（如 Salewa）'],
  ['lavatory', '卫生间', 'Lv1 制作前期任务物资（无须耗电）'],
  ['generator', '发电机', '基础供电，解锁多数制作设施'],
  ['nutrition unit', '营养部', '制作补给并满足前期任务与转生条件'],
  ['intelligence center', '情报中心', '降低 Scav 冷却并关联高阶转生'],
  ['rest space', '休息区', '加快状态恢复，转生必备设施'],
] as const

export function beginnerStationNote(station: Identity): string {
  const english = station.english?.toLowerCase().replace(/[\s_-]+/g, '')
  return (
    BEGINNER_STATIONS.find(
      ([en, zh]) => english === en.replaceAll(' ', '') || station.name.includes(zh),
    )?.[2] ?? ''
  )
}

export function nearStage(stage: string, level: number) {
  const current = Number(currentMainStage(level)[1])
  return stage.slice(0, 2) === 's' + current || stage.slice(0, 2) === 's' + (current + 1)
}

export function filterChecklist(
  rows: Requirement[],
  filter: string,
  level: number,
  items: Record<string, Item>,
  opts?: { nextHideoutOnly?: boolean; levels?: Record<string, number> },
) {
  if (!filter && !opts?.nextHideoutOnly) return rows
  return rows.flatMap((row) => {
    const sources = row.sources.filter((s) => {
      if (s.kind === 'hideout') return !opts?.nextHideoutOnly || s.level === (opts.levels?.[s.id] ?? 0) + 1
      if (!filter) return true
      const stage = s.stage ?? ''
      if (filter === 'track') return stage.startsWith('track-')
      const group = stage.slice(0, 2)
      return filter === 'near' ? nearStage(stage, level) : group === filter
    })
    if (!sources.length) return []
    const pending = sources.filter((s) => !s.done)
    const required = pending.reduce((sum, s) => sum + s.count, 0)
    const shortage = Math.max(0, required - row.owned)
    const price = items[row.id]?.flea
    return [
      {
        ...row,
        sources,
        required,
        shortage,
        fir: pending.some((s) => s.fir),
        estimate: price == null ? null : price * shortage,
      },
    ]
  })
}
