import { ArrowLeftRight, DoorOpen, KeyRound, MapPin, Target, Zap } from '@lucide/vue'
import type { Marker } from '../types'

export const categories = {
  extract: { label: '撤离点', icon: DoorOpen, color: '#95d8a0' },
  transit: { label: '转移点', icon: ArrowLeftRight, color: '#7cc7eb' },
  lock: { label: '钥匙与门锁', icon: KeyRound, color: '#f1bf67' },
  switch: { label: '开关', icon: Zap, color: '#dda3f8' },
  task: { label: '任务区域', icon: Target, color: '#ff956e' },
  pin: { label: '自定义标记', icon: MapPin, color: '#efca83' },
}
export type Category = Marker['type']
export const categoryKeys = Object.keys(categories) as Category[]
export const faction = (value?: string) => (value === 'shared' ? 'PMC / SCAV' : value?.toUpperCase())

export function markerSummary(items: Marker[]) {
  const first = items[0]
  const types = [...new Set(items.map((marker) => marker.type))]
  const names = types.map((type) => categories[type].label)
  const colors = types.map(
    (type, i) =>
      categories[type].color + ' ' + (i * 100) / types.length + '% ' + ((i + 1) * 100) / types.length + '%',
  )
  return {
    title:
      items.length === 1 ? first.label : items.length + ' 个点位 · ' + names.join('、') + ' · ' + first.label,
    color: first.pin?.color ?? categories[first.type].color,
    icon: categories[first.type].icon,
    mix: types.length > 1 ? 'conic-gradient(' + colors.join(',') + ')' : undefined,
  }
}
