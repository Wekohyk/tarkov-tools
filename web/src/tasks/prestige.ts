import { playerProfile, type Catalog, type PrestigeTier, type Progress, type Task } from '../types.ts'
import { acceptsStatus, availabilityLabels, type Traders, type TaskEval } from './engine.ts'

const skills: Record<string, string> = {
  Strength: '力量',
  Endurance: '耐力',
  Charisma: '魅力',
  Health: '健康',
  Vitality: '活力',
  Metabolism: '新陈代谢',
  Perception: '感知',
  Intellect: '智力',
  Attention: '专注',
  'Stress Resistance': '抗压',
  Memory: '记忆',
  'Covert Movement': '隐蔽移动',
  Search: '搜索',
  'Hideout Management': '藏身处管理',
  Crafting: '制作',
}
export function prestigeTiers(catalog: Catalog) {
  return [...(catalog.prestiges ?? [])].sort((a, b) => a.level - b.level)
}
export function defaultTargetPrestige(tiers: PrestigeTier[], currentPrestige: number) {
  return tiers.find((t) => t.level > currentPrestige)?.level ?? tiers.at(-1)?.level ?? 6
}
export function taskPrestigeTargets(tiers: PrestigeTier[], taskId: string) {
  return tiers
    .filter((t) => t.conditions.some((c) => c.type === 'taskStatus' && c.taskId === taskId))
    .map((t) => t.level)
    .sort((a, b) => a - b)
}
export function formatPrestigeBadge(levels: number[]) {
  if (!levels.length) return ''
  const range = levels.length > 1 && levels.every((n, i) => n === levels[0] + i)
  return '转生 ' + (range ? levels[0] + '–' + levels.at(-1) : levels.join('、')) + ' 必备'
}
type Check = {
  kind: string
  status: 'done' | 'todo' | 'manual'
  label: string
  detail: string
  task?: Task
  taskId?: string
  stationId?: string
}
export function planPrestige(
  catalog: Catalog,
  progress: Progress,
  _states: Traders,
  evals: Record<string, TaskEval>,
  targetLevel: number,
  includeKappa = true,
) {
  const tier = prestigeTiers(catalog).find((t) => t.level === targetLevel)
  if (!tier?.conditions.length) return
  const profile = playerProfile(progress)
  const directTaskIds = new Set<string>(),
    prereqTaskIds = new Set<string>(),
    kappaTaskIds = new Set<string>()
  const checks = tier.conditions.map((c): Check => {
    const kind = c.type
    const manual: Check = { kind, status: 'manual', label: c.description, detail: '需游戏内确认' }
    if (kind === 'playerLevel' || kind === 'hideoutStation') {
      const pmc = kind === 'playerLevel'
      const req = pmc ? c.playerLevel : c.stationLevel
      if (!req || (!pmc && !c.stationId)) return manual
      const current = pmc ? profile.level : (progress.levels[c.stationId!] ?? 0)
      return {
        kind,
        stationId: c.stationId,
        status: current >= req ? 'done' : 'todo',
        label: (pmc ? 'PMC 等级 ≥' : c.stationName || c.stationId) + ' Lv' + req,
        detail: (current >= req ? '' : '差 ' + (req - current) + ' 级 · ') + '当前 Lv' + current,
      }
    }
    if (kind === 'taskStatus' && c.taskId) {
      const task = catalog.tasks[c.taskId]
      if (task) directTaskIds.add(c.taskId)
      const evaluation = evals[c.taskId]
      return {
        kind,
        taskId: c.taskId,
        task,
        status: acceptsStatus(c.taskStatus, progress.tasks[c.taskId] ?? 0) ? 'done' : 'todo',
        label: task?.name || c.description || c.taskId,
        detail: evaluation ? availabilityLabels[evaluation.availability] : '任务数据缺失',
      }
    }
    if (kind === 'skill') manual.label = (skills[c.skill!] || c.skill || c.description) + ' Lv' + c.skillLevel
    if (kind === 'haveItem')
      manual.label =
        (c.itemName || '物品') + ' × ' + (c.count ?? 0).toLocaleString('zh-CN') + (c.fir ? ' · FIR' : '')
    return manual
  })
  const matches = (t: Task) => !t.faction || t.faction === 'Any' || t.faction === profile.faction
  function visit(t: Task) {
    for (const { id } of t.prerequisites) {
      const other = catalog.tasks[id]
      if (!other || directTaskIds.has(id) || prereqTaskIds.has(id)) continue
      if (!matches(other) && ![1, 2].includes(progress.tasks[id])) continue
      prereqTaskIds.add(id)
      visit(other)
    }
  }
  const direct = [...directTaskIds].map((id) => catalog.tasks[id])
  direct.forEach(visit)
  const collector = direct.find(
    (t) =>
      t.id === '5c51aac186f77432ea65c552' ||
      t.english?.toLowerCase() === 'collector' ||
      (t.kappa && t.traderRequirements?.length >= 6),
  )
  if (collector)
    for (const t of Object.values(catalog.tasks)) {
      if (t.kappa && matches(t) && t.stage !== 'track-fence-repair') kappaTaskIds.add(t.id)
    }
  const collectorTraderChecks = collector
    ? (evals[collector.id]?.checks.filter((x) => x.traderRequirement) ?? [])
    : []
  const plannedTaskIds = new Set([...directTaskIds, ...prereqTaskIds, ...(includeKappa ? kappaTaskIds : [])])
  const manualCount = checks.filter((c) => c.status === 'manual').length
  return {
    tier,
    alreadyReached: profile.prestige >= targetLevel,
    missingPrevPrestige: targetLevel - 1 > profile.prestige ? targetLevel - 1 : 0,
    checks,
    autoDone: checks.filter((c) => c.status === 'done').length,
    autoTotal: checks.length - manualCount,
    manualCount,
    directTaskIds,
    prereqTaskIds,
    kappaTaskIds,
    plannedTaskIds,
    extraKappaCount: [...kappaTaskIds].filter((id) => !directTaskIds.has(id) && !prereqTaskIds.has(id)).length,
    requiresCollector: !!collector,
    collectorTraderChecks,
    doneTasks: [...plannedTaskIds].filter((id) => progress.tasks[id] === 2).length,
    totalTasks: plannedTaskIds.size,
    hasTaskRequirements: directTaskIds.size > 0,
  }
}
export type PrestigePlan = NonNullable<ReturnType<typeof planPrestige>>
