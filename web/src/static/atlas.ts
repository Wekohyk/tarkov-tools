import type { Layer, BaseMap, Config, Landmark, MapSpec, Style } from '../types.ts'
import { project, visibleLayers, type Calibration, type Satellite } from './projection.ts'

type Rule = { availability: string; useLimit: string; conditions: string; factionOverride?: string }
const normalize = (s: string) =>
  s.replaceAll('撤离点', '').replace(/\s/g, '').replaceAll('（', '(').replaceAll('）', ')').toLowerCase()
export async function data(name: string) {
  const response = await fetch('/data/' + name + '.json')
  if (!response.ok) throw new Error('无法读取离线资料 ' + name)
  return response.json()
}
export type Atlas = Awaited<ReturnType<typeof loadAtlas>>
export async function loadAtlas(origin = location.origin) {
  const [catalog, floors, satellites, refs, bounds, points, exits] = await Promise.all(
    [
      'map-catalog',
      'map-layers',
      'web-map-projections',
      'map-3d',
      'map-layer-bounds',
      'map-landmarks',
      'extraction-requirements',
    ].map(data),
  )
  const maps: MapSpec[] = [],
    byId = new Map<string, MapSpec>(),
    projections = new Map<string, Calibration | Satellite>()
  const landmarks: Record<string, Landmark[]> = {},
    rules = new Map<string, Rule>()
  const valid = (ok: unknown) => {
    if (!ok) throw new Error('地图配置无效，请检查静态资源版本')
  }
  function prepare(kind: '2d' | 'satellite', image: string, row?: BaseMap): BaseMap {
    const seen = new Set<string>()
    const layers = (row?.layers ?? []).map(
      ({ id, name, image, extents }: Layer & { extents?: { height: number[]; bounds: number[][][] }[] }) => {
        const info = image && bounds.layers[image],
          b = info?.focusBounds
        valid(
          id &&
            id !== 'surface' &&
            !seen.has(id) &&
            extents?.length &&
            b &&
            b.minU >= 0 &&
            b.minU < b.maxU &&
            b.maxU <= 1 &&
            b.minV >= 0 &&
            b.minV < b.maxV &&
            b.maxV <= 1 &&
            info.coverage > 0 &&
            info.coverage <= 1,
        )
        seen.add(id)
        delete bounds.layers[image!]
        return {
          id,
          name,
          image,
          extents: extents?.map((e) => ({ Height: e.height, Bounds: e.bounds ?? null })),
          overlay: image,
          ...info,
        }
      },
    )
    return {
      kind,
      image,
      layers,
      surfaceName: row?.surfaceName || '地面',
      defaultLayerId: 'surface',
      supportsPins: true,
      supportsMarkers: true,
      supportsLandmarks: true,
    }
  }
  for (const row of catalog.maps) {
    const { id, name, subtitle, duration, players, note, image } = row
    valid(id && !byId.has(id))
    const map = {
      id,
      name,
      subtitle,
      duration,
      players,
      ...(note && { note }),
      styles: {
        '2d': prepare(
          '2d',
          image,
          floors.maps.find((f: { id: string }) => f.id === id),
        ),
      },
    }
    maps.push(map)
    byId.set(id, map)
    projections.set(id + '/2d', row)
  }
  valid(floors.maps.every((row: { id: string }) => byId.has(row.id)))
  for (const row of satellites.maps) {
    const map = byId.get(row.id)!
    valid(map && !map.styles.satellite)
    map.styles.satellite = prepare('satellite', row.image, row)
    projections.set(row.id + '/satellite', row)
  }
  for (const { mapId, ...base } of refs.maps) {
    const map = byId.get(mapId)!
    const layer = base.layers.find((l: Layer) => l.id === base.defaultLayerId)
    valid(map && !map.styles['3d'] && layer && ['3d', 'annotated', 'isometric'].includes(base.kind))
    const ids = new Set<string>()
    for (const l of base.layers) {
      valid(l.id && l.id !== 'surface' && !ids.has(l.id))
      ids.add(l.id)
    }
    map.styles['3d'] = {
      ...base,
      image: layer.image,
      surfaceName: layer.name,
      supportsPins: true,
      supportsMarkers: false,
      supportsLandmarks: false,
    }
  }
  valid(maps.every((m) => m.styles['3d']) && !Object.keys(bounds.layers).length)
  const seen = new Set<string>()
  for (const { id, mapId, name, enName, aliases, tier, x, y, z, bottom, top } of points.landmarks) {
    valid(
      byId.has(mapId) &&
        id &&
        !seen.has(id) &&
        name &&
        enName &&
        tier >= 1 &&
        tier <= 3 &&
        [x, y, z].every(Number.isFinite) &&
        (bottom == null || bottom <= y) &&
        (top == null || top >= y),
    )
    seen.add(id)
    for (const [style, base] of Object.entries(byId.get(mapId)!.styles)) {
      if (!base.supportsLandmarks) continue
      const group = mapId + '/' + style,
        uv = project(projections.get(group)!, x, z)
      if (!uv) throw new Error('地标超出地图范围 ' + id)
      for (const layer of visibleLayers(
        base.layers,
        x,
        z,
        y,
        tier === 1 || mapId === 'icebreaker',
        bottom,
        top,
      ))
        (landmarks[group + '/' + layer] ??= []).push({ id, name, enName, aliases, tier, ...uv })
    }
  }
  for (const rule of exits.rules) rules.set(normalize(rule.key), rule)
  for (const key of exits.standardExtractKeys)
    rules.set(normalize(key), {
      availability: '固定开放',
      useLimit: '可重复使用',
      conditions: '无额外物品或操作要求，仍须出现在本局撤离列表中。',
    })
  function rule(id: string, label: string, faction: string) {
    let name = normalize(label)
    if (id === 'customs' && name === 'zb-1013') name = 'zb-013'
    for (const f of [faction.toLowerCase(), '*', 'shared']) {
      const r = rules.get([id, name, f].join('|'))
      if (r) return r
    }
  }
  function hasLayer(id: string, style: Style, layer: string) {
    if (typeof style !== 'string' || typeof layer !== 'string') return false
    const base = byId.get(id)?.styles[style]
    return !!(
      base?.supportsPins &&
      layer &&
      (layer === base.defaultLayerId || base.layers.some((l) => l.id === layer))
    )
  }
  const config: Config = { maps, landmarks, protected: false, urls: [origin] }
  return { config, byId, projections, rule, hasLayer }
}
