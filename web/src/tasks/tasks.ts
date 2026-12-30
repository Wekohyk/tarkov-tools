import type { Catalog, Dependency, Identity, MapSpec, Task } from '../types'
import { viewOptions } from '../maps/atlas.ts'

export const labels = ['未接取', '进行中', '已完成', '已失败']
export function condition(edge: Dependency) {
  const names: Record<string, string> = { complete: '完成', active: '进行中', failed: '失败' }
  return edge.conditions?.map((k) => names[k] ?? k).join(' / ') || '完成'
}
export function names(raw: Identity[]) {
  return [...new Map(raw.map((v) => [v.id, v])).values()].sort((a, b) =>
    a.name.localeCompare(b.name, 'zh-CN'),
  )
}
export const followUps = (tasks: Task[], id: string) =>
  tasks.filter((t) => t.prerequisites.some((p) => p.id === id))

export function mapLink(map: MapSpec | undefined, markers: Catalog['markers'], task: string) {
  if (!map) return ''
  const params = new URLSearchParams({ map: map.id })
  const base = map.styles['2d']
  const floor =
    base.supportsMarkers !== false &&
    viewOptions(base).find(({ id }) => markers[map.id + '/2d/' + id]?.some((m) => m.taskId === task))
  if (floor) {
    params.set('floor', floor.id)
    params.set('task', task)
  }
  return '#maps?' + params
}
