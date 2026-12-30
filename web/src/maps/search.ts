import { match } from '../format.ts'
import type { Catalog, Config, Landmark, MapSpec, Marker, Pin, Style } from '../types'
import { viewOptions } from './atlas.ts'
import { faction } from './categories.ts'

export type MapResult = { style: Style; layerId: string; layerName: string } & (
  { kind: 'landmark'; point: Landmark } | { kind: 'marker'; point: Marker }
)

export function mapMarkers(map: MapSpec, style: Style, pins: Pin[], catalog?: Catalog['markers']) {
  const base = map.styles[style]!
  const groups: Record<string, Marker[]> = {}
  for (const { id } of viewOptions(base, style)) {
    groups[id] = []
  }
  if (base.supportsPins !== false) {
    for (const pin of pins) {
      if (pin.mapId !== map.id || pin.mapStyle !== style) continue
      groups[pin.layerId]?.push({ type: 'pin', label: pin.label, detail: pin.note, pin, u: pin.u, v: pin.v })
    }
  }
  if (style !== '3d' && base.supportsMarkers !== false && catalog) {
    for (const id of Object.keys(groups)) {
      groups[id].push(...(catalog[map.id + '/' + style + '/' + id] ?? []))
    }
  }
  return groups
}

export function searchMap(
  query: string,
  map: MapSpec,
  style: Style,
  floor: string,
  markers: Record<string, Marker[]>,
  landmarks?: Config['landmarks'],
) {
  const results: MapResult[] = []
  if (!query.trim()) return results
  const localFirst = (id: Style) =>
    [...viewOptions(map.styles[id]!, id)].sort((a, b) => Number(b.id === floor) - Number(a.id === floor))

  // Reference images have no world projection. Name the destination in results
  // and use the corresponding 2D coordinates only after changing images.
  const target = style === '3d' ? '2d' : style
  if (landmarks && map.styles[target]?.supportsLandmarks !== false) {
    const seen = new Set<string>()
    for (const { id, name } of localFirst(target)) {
      for (const point of landmarks[map.id + '/' + target + '/' + id] ?? []) {
        if (seen.has(point.id) || !match(query, point.name, point.enName, ...(point.aliases ?? []))) continue
        seen.add(point.id)
        results.push({ kind: 'landmark', point, style: target, layerId: id, layerName: name })
      }
    }
  }
  for (const { id, name } of localFirst(style)) {
    for (const point of markers[id] ?? []) {
      if (match(query, point.label, point.english, point.detail, faction(point.faction))) {
        results.push({ kind: 'marker', point, style, layerId: id, layerName: name })
      }
    }
  }
  return results
}
