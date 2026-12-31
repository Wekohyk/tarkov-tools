import type { Catalog, Identity, Marker } from '../types.ts'
import type { Atlas } from './atlas.ts'
import { project, visibleLayers } from './projection.ts'
import { first, ref, translations, type Data, type Position } from './wire.ts'

const labels: Record<string, string> = {
  'customs|ex_customs_scav_gasstation': '老加油站',
  'ground-zero|Sniper_exit': 'Mira大道',
  'ground-zero|Unity_free_exit': 'Emercom检查点',
  'interchange|ex_interchange_pmc_auto': '发电站',
  'interchange|ex_interchange_pmc_emercom': 'Emercom检查点',
  'interchange|ex_interchange_scav_emercom': 'Emercom检查点',
  'lighthouse|Nothern_Checkpoint': '北部检查点',
  'reserve|Exit4': '检查点围墙',
  'shoreline|Smugglers_Trail_coop': '走私者的通道(合作)',
  'streets-of-tarkov|E9_sniper': 'Klimov大街(УлицаКлимова)',
  'streets-of-tarkov|E7_car': 'Primorsky大道出租车载具',
  'streets-of-tarkov|scav_e8': 'Klimov交易中心',
  'the-lab|lab_Hangar_Gate': '车库大门',
  'woods|wood_sniper_exit': '输电通道',
}
const locks: Record<string, string> = {
  door: '房门',
  container: '上锁容器',
  trunk: '后备箱',
  switch: '控制装置',
}
const kinds = { extracts: 'extract', transits: 'transit', locks: 'lock', switches: 'switch' } as const
export function buildMarkers(c: Catalog, d: Partial<Data>, atlas: Atlas, maps: Record<string, Identity>) {
  const seen = new Set<string>(),
    tr = translations(d, 'maps')
  function append(id: string, pos: Position, m: Omit<Marker, 'u' | 'v'>) {
    const spec = atlas.byId.get(id)
    if (!spec || pos?.x == null || pos.z == null || !m.label) return
    const { x, y, z } = pos
    const key = [
      id,
      m.type,
      m.label,
      m.detail,
      m.faction,
      m.taskId,
      x.toFixed(4),
      z.toFixed(4),
      y?.toFixed(4),
    ].join('|')
    if (seen.has(key)) return
    seen.add(key)
    const surface =
      id === 'customs' &&
      m.type === 'extract' &&
      (['ZB-013', 'ZB-1013', 'ZB-1011'].includes(m.label) || m.label.includes('ZB-1012'))
    for (const [style, base] of Object.entries(spec.styles)) {
      if (!base.supportsMarkers) continue
      const group = id + '/' + style,
        uv = project(atlas.projections.get(group)!, x, z)
      if (!uv) continue
      for (const layer of visibleLayers(base.layers, x, z, y, surface))
        (c.markers[group + '/' + layer] ??= []).push({ ...m, ...uv })
    }
  }
  for (const key of Object.keys(d.maps?.maps ?? {}).sort()) {
    const row = d.maps!.maps[key],
      id = maps[key].id
    for (const field of Object.keys(kinds) as (keyof typeof kinds)[])
      for (const p of row[field] ?? []) {
        const type = kinds[field]
        if (row.normalizedName && row.normalizedName !== id && !p.faction && type !== 'lock') continue
        let { name: label, english } = tr.names(first(p.name, p.description)),
          faction = p.faction || '',
          detail = ''
        if (type === 'extract' || type === 'switch') {
          const rule = atlas.rule(id, first(labels[id + '|' + p.name], label), faction)
          if (rule?.conditions) {
            detail = [rule.availability, rule.useLimit, rule.conditions].join(' · ')
            faction = first(rule.factionOverride, faction)
          } else
            detail =
              type === 'extract'
                ? '暂无独立条件资料，请以本局撤离列表为准。'
                : '开关 · ' + (p.switchType || '')
        } else if (type === 'transit') {
          const to = maps[ref(p.map)]
          if ((!label || (label === p.description && label.includes('_DESC'))) && to?.name)
            label = '前往' + to.name
          label = label.replace(/[?？]+$/, '')
          detail = '地图间转移，请核对目的地和通行条件。'
        } else {
          const k = ref(p.key)
          if (!k) continue
          label = c.items[k]?.name || k
          english = c.items[k]?.english
          detail = (locks[p.lockType] || '上锁点') + ' · 需要对应钥匙' + (p.needsPower ? ' · 需要供电' : '')
        }
        append(id, p.position, {
          type,
          label,
          detail,
          ...(english && { english }),
          ...(faction && { faction }),
        })
      }
  }
  for (const k of Object.keys(d.tasks?.tasks ?? {}).sort()) {
    const r = d.tasks!.tasks[k],
      t = c.tasks[first(r.id, k)]
    r.objectives?.forEach((o, i) => {
      for (const zone of o.zones ?? []) {
        const id =
          maps[ref(zone.map)]?.id ||
          maps[ref(r.map)]?.id ||
          (o.maps?.length === 1 ? maps[ref(o.maps[0])]?.id : '')
        append(id, zone.position, {
          type: 'task',
          label: t.name,
          english: t.english,
          detail: t.objectives[i].description,
          taskId: t.id,
        })
      }
    })
  }
}
