import catalog from '../../internal/assets/data/map-catalog.json' with { type: 'json' }
import floors from '../../internal/assets/data/map-layers.json' with { type: 'json' }
import satellites from '../../internal/assets/data/web-map-projections.json' with { type: 'json' }
import references from '../../internal/assets/data/map-3d.json' with { type: 'json' }
import type { Style } from '../../web/src/types.ts'

const byId = new Map<string, Map<Style, Set<string>>>()
for (const { id } of catalog.maps) byId.set(id, new Map([['2d', new Set(['surface'])]]))
for (const { id, layers } of floors.maps) for (const layer of layers) byId.get(id)!.get('2d')!.add(layer.id)
for (const { id, layers } of satellites.maps)
  byId.get(id)!.set('satellite', new Set(['surface', ...layers.map((layer) => layer.id)]))
// Reference maps have their own named views and no synthetic surface layer.
for (const { mapId, layers } of references.maps)
  byId.get(mapId)!.set('3d', new Set(layers.map((layer) => layer.id)))

// All styles currently support pins, as in mapdata.MapStyle.prepare.
export const atlas = {
  byId,
  hasLayer(id: string, style: Style, layer: string) {
    return byId.get(id)?.get(style)?.has(layer) ?? false
  },
}
